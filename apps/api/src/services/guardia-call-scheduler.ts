import { logger } from '../logger.js';
import type { QueueService } from './queue-service.js';

const CHECK_INTERVAL_MS = 10_000;

/**
 * Drives the repeat and escalation of unanswered guardia calls. The timer holds
 * no state: what is due is decided from the tickets on every pass.
 */
export function startGuardiaCallScheduler(queue: QueueService): { stop: () => void } {
  let running = false;

  const tick = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      const result = await queue.sweepGuardiaCalls();
      if (result.repeated || result.escalated) logger.info('guardia_calls_advanced', result);
    } catch (error) {
      logger.error('guardia_sweep_failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, CHECK_INTERVAL_MS);
  timer.unref();

  return { stop: () => clearInterval(timer) };
}
