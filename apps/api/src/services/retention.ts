import { and, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { idempotencyKeys, notifications, retentionRuns, tickets } from '../db/schema.js';

export interface RetentionResult {
  ticketsAnonymized: number;
  notificationsDeleted: number;
  idempotencyKeysDeleted: number;
}

/**
 * Minimization, not just deletion: after the retention window we strip patient
 * identifiers from tickets (keeping anonymous operational history for metrics)
 * and delete notification bodies. Aggregates survive; people do not.
 */
export async function purgeExpired(
  db: Database,
  retentionDays: number,
  now = new Date(),
): Promise<RetentionResult> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

  const anonymized = await db
    .update(tickets)
    .set({
      patientName: null,
      patientDocument: null,
      patientAlias: null,
      contactPhone: null,
      companionPhone: null,
      updatedAt: now,
    })
    .where(
      and(
        lt(tickets.createdAt, cutoff),
        sql`(${tickets.patientName} is not null
          or ${tickets.patientDocument} is not null
          or ${tickets.contactPhone} is not null
          or ${tickets.companionPhone} is not null
          or ${tickets.patientAlias} is not null)`,
      ),
    )
    .returning({ id: tickets.id });

  const deleted = await db
    .delete(notifications)
    .where(and(lt(notifications.createdAt, cutoff), isNotNull(notifications.message)))
    .returning({ id: notifications.id });

  const staleKeys = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.createdAt, new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)))
    .returning({ key: idempotencyKeys.key });

  const result = {
    ticketsAnonymized: anonymized.length,
    notificationsDeleted: deleted.length,
    idempotencyKeysDeleted: staleKeys.length,
  };

  await db.insert(retentionRuns).values({
    ticketsAnonymized: result.ticketsAnonymized,
    notificationsDeleted: result.notificationsDeleted,
    ranAt: now,
  });

  return result;
}

export async function lastRetentionRuns(db: Database, limit = 20) {
  return db
    .select()
    .from(retentionRuns)
    .orderBy(sql`${retentionRuns.ranAt} desc`)
    .limit(limit);
}
