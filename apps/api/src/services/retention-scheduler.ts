import type { Database } from '../db/client.js';
import { lastRetentionRuns, purgeExpired } from './retention.js';
import { logger } from '../logger.js';

const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const MIN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Daily retention pass. In-process on purpose for the pilot: one API instance,
 * no extra worker to operate. Move to pg-boss when there is more than one job.
 */
export function startRetentionScheduler(
  db: Database,
  retentionDays: number,
): { stop: () => void; runNow: () => Promise<void> } {
  let running = false;

  const runNow = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const result = await purgeExpired(db, retentionDays);
      logger.info('retention_run', { ...result });
    } catch (error) {
      logger.error('retention_failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      running = false;
    }
  };

  const tick = async (): Promise<void> => {
    const [last] = await lastRetentionRuns(db, 1);
    if (last && Date.now() - last.ranAt.getTime() < MIN_AGE_MS) return;
    await runNow();
  };

  const timer = setInterval(() => {
    void tick();
  }, CHECK_INTERVAL_MS);
  timer.unref();

  return {
    stop: () => clearInterval(timer),
    runNow,
  };
}
