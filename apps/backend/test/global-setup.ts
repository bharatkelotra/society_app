import { execSync } from 'child_process';
import { join } from 'path';
import { TEST_DATABASE_URL } from './test-env';

/** Runs migrations against the test database once before the suite. Needs Postgres reachable (see TEST_DATABASE_URL). */
export default async function globalSetup(): Promise<void> {
  execSync('pnpm exec prisma migrate deploy', {
    cwd: join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
