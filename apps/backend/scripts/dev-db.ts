/**
 * Local development Postgres 16 without Docker (used when Docker Desktop is unavailable).
 * Data lives in apps/backend/.devdb. Listens on 127.0.0.1:5433 with user/password society / society_dev_only.
 * Run: pnpm --filter @society/backend dev:db   (leave the terminal open)
 */
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'fs';
import { join } from 'path';

const PORT = 5433;
const dataDir = join(__dirname, '..', '.devdb');

async function main() {
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'society',
    password: 'society_dev_only',
    port: PORT,
    persistent: true,
    // New clusters use UTF-8 (the default on Windows is WIN1252, which cannot store the rupee sign or Hindi names).
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
  });
  const fresh = !existsSync(join(dataDir, 'PG_VERSION'));
  if (fresh) await pg.initialise();
  await pg.start();
  for (const db of ['society', 'society_test']) {
    try {
      await pg.createDatabase(db);
    } catch {
      /* already exists */
    }
  }
  console.log(`Dev Postgres ready on 127.0.0.1:${PORT} (databases: society, society_test). Ctrl+C to stop.`);

  const stop = async () => {
    await pg.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  setInterval(() => undefined, 1 << 30); // keep alive
}

void main();
