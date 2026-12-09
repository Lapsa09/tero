import { loadConfig } from './config.js';
import { createCoreClient } from './core-client.js';
import { ConnectorRuntime } from './connector.js';
import { createLogger } from './logger.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.LOG_LEVEL);
  const core = createCoreClient({ baseUrl: config.API_BASE_URL, token: config.INTERNAL_TOKEN });
  const runtime = new ConnectorRuntime(config, core, logger);

  runtime.start();
  logger.info('connector_started', {
    api: config.API_BASE_URL,
    runOnce: config.RUN_ONCE,
  });

  const shutdown = (signal: string) => {
    logger.info('connector_stopping', { signal });
    runtime.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${JSON.stringify({
      time: new Date().toISOString(),
      level: 'error',
      event: 'connector_boot_failed',
      error: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exit(1);
});
