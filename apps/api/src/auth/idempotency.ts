import { and, eq, lt } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import type { Database } from '../db/client.js';
import { idempotencyKeys } from '../db/schema.js';
import { logger } from '../logger.js';

/**
 * Replays are a first-class requirement: the console buffers calls while the
 * clinic's wifi drops and flushes them on reconnect. A stable idempotency key
 * per action makes that flush safe.
 */
export function idempotency(db: Database) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    const key = request.header('idempotency-key');
    const tenantId = request.staff?.tenantId;
    if (!key || !tenantId || key.length < 8 || key.length > 200) {
      next();
      return;
    }

    const [claim] = await db
      .insert(idempotencyKeys)
      .values({
        tenantId,
        key,
        route: `${request.method} ${request.path}`,
        status: 0,
      })
      .onConflictDoNothing()
      .returning({ key: idempotencyKeys.key });

    if (!claim) {
      const [existing] = await db
        .select()
        .from(idempotencyKeys)
        .where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)))
        .limit(1);
      // Another request is still running with this key: the client should retry.
      if (!existing || existing.status === 0) {
        response.status(409).json({ error: 'REQUEST_IN_FLIGHT' });
        return;
      }
      response.status(existing.status).json(existing.response);
      return;
    }

    const originalJson = response.json.bind(response);
    response.json = (body: unknown) => {
      const status = response.statusCode;
      if (status >= 500) {
        void db
          .delete(idempotencyKeys)
          .where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)))
          .catch((error: unknown) =>
            logger.warn('idempotency_release_failed', {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
      } else {
        void db
          .update(idempotencyKeys)
          .set({ status, response: body })
          .where(and(eq(idempotencyKeys.tenantId, tenantId), eq(idempotencyKeys.key, key)))
          .catch((error: unknown) =>
            logger.warn('idempotency_store_failed', {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
      }
      return originalJson(body);
    };

    next();
  };
}

/** Housekeeping: keys only matter while a client might still retry. */
export async function purgeOldIdempotencyKeys(db: Database, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const deleted = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.createdAt, cutoff))
    .returning({ key: idempotencyKeys.key });
  return deleted.length;
}
