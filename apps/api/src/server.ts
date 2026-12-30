import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { createApp } from './app.js';
import { RealtimeHub } from './realtime/hub.js';
import { NotificationService } from './services/notifications.js';
import { QueueService } from './services/queue-service.js';
import { ConnectorService } from './services/connector-service.js';
import { startGuardiaCallScheduler } from './services/guardia-call-scheduler.js';
import { startRetentionScheduler } from './services/retention-scheduler.js';
import { logger } from './logger.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const { db, pool } = createDatabase(config.DATABASE_URL);
  const hub = new RealtimeHub();
  const notifications = new NotificationService({ db, hub, config });
  const queue = new QueueService(db, hub, notifications, config);
  const connectors = new ConnectorService(db, config);

  const app = createApp({ config, db, hub, queue, notifications, connectors });
  const server = app.listen(config.PORT, () => {
    logger.info('api_started', {
      port: config.PORT,
      env: config.NODE_ENV,
      notificationsMode: config.NOTIFICATIONS_MODE,
      jobsEnabled: config.JOBS_ENABLED,
    });
  });

  const retention = config.JOBS_ENABLED
    ? startRetentionScheduler(db, config.DATA_RETENTION_DAYS)
    : null;
  const guardiaCalls = config.JOBS_ENABLED ? startGuardiaCallScheduler(queue) : null;

  const shutdown = (signal: string): void => {
    logger.info('shutdown_started', { signal });
    retention?.stop();
    guardiaCalls?.stop();
    server.close(() => {
      void queue
        .drain()
        .then(() => pool.end())
        .then(() => {
          logger.info('shutdown_complete');
          process.exit(0);
        });
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled_rejection', {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });
}

void main();
