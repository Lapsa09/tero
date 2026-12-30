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
  WHATSAPP_API_URL: z.string().url().default('https://graph.facebook.com/v26.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_TEMPLATE_PREFIX: z.string().default('turnera_'),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().default('es_AR'),
  WHATSAPP_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5_000),
  JOBS_ENABLED: booleanFromString.default(true),
  GUARDIA_REPEAT_SECONDS: z.coerce.number().int().min(15).max(3600).default(90),
  GUARDIA_MAX_REPEATS: z.coerce.number().int().min(0).max(10).default(2),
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
  const { NOTIFICATIONS_MODE, WHATSAPP_ENABLED } = parsed.data;
  if (NOTIFICATIONS_MODE === 'live' && WHATSAPP_ENABLED) {
    if (!parsed.data.WHATSAPP_PHONE_NUMBER_ID || !parsed.data.WHATSAPP_ACCESS_TOKEN) {
      throw new ConfigError(
        '  - WHATSAPP_ENABLED: live mode requires WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN',
      );
    }
  }
  return parsed.data;
}
