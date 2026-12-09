import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(here, '../../migrations');

export interface Migration {
  name: string;
  upFile: string;
  downFile: string;
}

export async function listMigrations(dir = MIGRATIONS_DIR): Promise<Migration[]> {
  const entries = await readdir(dir);
  const upFiles = entries.filter((entry) => entry.endsWith('.up.sql')).sort();
  return upFiles.map((upFile) => ({
    name: upFile.replace(/\.up\.sql$/, ''),
    upFile: path.join(dir, upFile),
    downFile: path.join(dir, upFile.replace(/\.up\.sql$/, '.down.sql')),
  }));
}

const TRACKING_TABLE = `
  CREATE TABLE IF NOT EXISTS _turnera_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )
`;

async function ensureTrackingTable(client: pg.Client): Promise<void> {
  await client.query(TRACKING_TABLE);
}

async function appliedMigrations(client: pg.Client): Promise<string[]> {
  const result = await client.query<{ name: string }>(
    'SELECT name FROM _turnera_migrations ORDER BY name ASC',
  );
  return result.rows.map((row) => row.name);
}

/**
 * Applies pending migrations in order. Running `up` twice is a no-op.
 * Returns the names that were applied in this run.
 */
export async function migrateUp(connectionString: string, dir = MIGRATIONS_DIR): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await ensureTrackingTable(client);
    const done = new Set(await appliedMigrations(client));
    const migrations = await listMigrations(dir);
    for (const migration of migrations) {
      if (done.has(migration.name)) continue;
      const sql = await readFile(migration.upFile, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO _turnera_migrations (name) VALUES ($1)', [migration.name]);
        await client.query('COMMIT');
        applied.push(migration.name);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return applied;
  } finally {
    await client.end();
  }
}

/**
 * Rolls back the most recently applied migration, or all of them when `all` is true.
 * Running `down` with nothing applied is a no-op.
 */
export async function migrateDown(
  connectionString: string,
  options: { all?: boolean; dir?: string } = {},
): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const rolledBack: string[] = [];
  try {
    await ensureTrackingTable(client);
    const done = await appliedMigrations(client);
    const migrations = await listMigrations(options.dir);
    const byName = new Map(migrations.map((migration) => [migration.name, migration]));
    const target = options.all ? [...done].reverse() : done.slice(-1);
    for (const name of target) {
      const migration = byName.get(name);
      if (!migration) {
        throw new Error(`Missing down migration for applied migration ${name}`);
      }
      const sql = await readFile(migration.downFile, 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('DELETE FROM _turnera_migrations WHERE name = $1', [name]);
        await client.query('COMMIT');
        rolledBack.push(name);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return rolledBack;
  } finally {
    await client.end();
  }
}

const isEntrypoint = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;

if (isEntrypoint) {
  const command = process.argv[2];
  const connectionString =
    process.env.DATABASE_URL ?? 'postgres://turnera:turnera@localhost:5433/turnera';
  if (command === 'up') {
    const applied = await migrateUp(connectionString);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Nothing to apply');
  } else if (command === 'down') {
    const all = process.argv.includes('--all');
    const rolled = await migrateDown(connectionString, { all });
    console.log(rolled.length ? `Rolled back: ${rolled.join(', ')}` : 'Nothing to roll back');
  } else {
    console.error('Usage: migrate.ts <up|down> [--all]');
    process.exitCode = 1;
  }
}
