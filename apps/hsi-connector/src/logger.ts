export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Structured, payload-free logging: the connector must never log patient data,
 * so callers pass identifiers and counters only.
 */
export function createLogger(level: LogLevel = 'info') {
  const threshold = ORDER[level];
  const write = (entryLevel: LogLevel, event: string, fields: Record<string, unknown> = {}) => {
    if (ORDER[entryLevel] < threshold) return;
    if (process.env.NODE_ENV === 'test' && entryLevel !== 'error') return;
    const line = JSON.stringify({
      time: new Date().toISOString(),
      level: entryLevel,
      event,
      ...fields,
    });
    if (entryLevel === 'error' || entryLevel === 'warn') process.stderr.write(`${line}\n`);
    else process.stdout.write(`${line}\n`);
  };

  return {
    debug: (event: string, fields?: Record<string, unknown>) => write('debug', event, fields),
    info: (event: string, fields?: Record<string, unknown>) => write('info', event, fields),
    warn: (event: string, fields?: Record<string, unknown>) => write('warn', event, fields),
    error: (event: string, fields?: Record<string, unknown>) => write('error', event, fields),
  };
}

export type Logger = ReturnType<typeof createLogger>;
