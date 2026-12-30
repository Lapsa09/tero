import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const base = {
  DATABASE_URL: 'postgres://turnera:turnera@localhost:5433/turnera',
  AUTH_SECRET: 'a'.repeat(40),
};

describe('environment configuration', () => {
  it('applies safe development defaults', () => {
    const config = loadConfig(base);
    expect(config.NODE_ENV).toBe('development');
    expect(config.PORT).toBe(3000);
    expect(config.NOTIFICATIONS_MODE).toBe('simulated');
    expect(config.WHATSAPP_ENABLED).toBe(false);
  });

  it('fails fast on invalid values', () => {
    expect(() => loadConfig({ ...base, AUTH_SECRET: 'too-short' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, DATABASE_URL: 'not-a-url' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, PORT: '70000' })).toThrow(ConfigError);
  });

  it('requires WhatsApp credentials only when messages really go out', () => {
    const enabled = { ...base, WHATSAPP_ENABLED: 'true' };
    expect(() => loadConfig(enabled)).not.toThrow();
    expect(() => loadConfig({ ...enabled, NOTIFICATIONS_MODE: 'live' })).toThrow(ConfigError);
  });

  it('refuses the checked-in development secret in production', () => {
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        AUTH_SECRET: 'dev-only-secret-change-me-0123456789abcdef',
      }),
    ).toThrow(/production requires an explicit AUTH_SECRET/);
  });
});
