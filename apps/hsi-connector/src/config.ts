import { z } from 'zod';

/**
 * The connector is the only process that knows external (HSI) field names.
 * Everything it needs to reach the core and HSI is validated here so a
 * misconfigured deployment fails on boot instead of silently polling nothing.
 */
const envSchema = z.object({
  API_BASE_URL: z.string().url().default('http://localhost:3000'),
  /** Shared secret for the core's /internal endpoints. */
  INTERNAL_TOKEN: z.string().min(32),
  /** How often to ask the core which efectores are enabled. */
  CONFIG_REFRESH_SECONDS: z.coerce.number().int().min(5).max(3600).default(30),
  /** HSI login path, relative to the efector baseUrl. */
  HSI_LOGIN_PATH: z.string().min(1).default('/api/auth/login'),
  /** HSI roster endpoints, relative to the efector baseUrl. */
  HSI_TURNOS_PATH: z.string().min(1).default('/api/turnos'),
  HSI_GUARDIA_PATH: z.string().min(1).default('/api/guardia'),
  HSI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(10_000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  RUN_ONCE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export type ConnectorConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ConnectorConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`invalid connector configuration: ${details}`);
  }
  return parsed.data;
}
