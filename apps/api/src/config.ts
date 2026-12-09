import { z } from 'zod';

const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url().default('postgres://turnera:turnera@localhost:5433/turnera'),
  AUTH_SECRET: z
    .string()
    .min(32, 'AUTH_SECRET must be at least 32 characters')
    .default('dev-only-secret-change-me-0123456789abcdef'),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:5174'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:5174,http://localhost:5175')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  PATIENT_LINK_TTL_SECONDS: z.coerce.number().int().min(300).max(604_800).default(86_400),
  STAFF_TOKEN_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(43_200),
  NOTIFICATIONS_MODE: z.enum(['simulated', 'live']).default('simulated'),
  WHATSAPP_ENABLED: booleanFromString.default(false),
  SMS_PROVIDER: z.enum(['log', 'http']).default('log'),
  SMS_HTTP_URL: z.string().url().optional(),
  SMS_HTTP_TOKEN: z.string().optional(),
  JOBS_ENABLED: booleanFromString.default(true),
  CONNECTOR_ENABLED: booleanFromString.default(true),
  DATA_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(180),
});

export type AppConfig = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  constructor(issues: string) {
    super(`Invalid environment configuration:\n${issues}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(issues);
  }
  if (parsed.data.NODE_ENV === 'production') {
    if (parsed.data.AUTH_SECRET.startsWith('dev-only')) {
      throw new ConfigError(
        '  - AUTH_SECRET: production requires an explicit AUTH_SECRET of at least 32 characters',
      );
    }
  }
  return parsed.data;
}
