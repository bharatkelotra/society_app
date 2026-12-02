export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://society:society_dev_only@127.0.0.1:5433/society_test?schema=public';

/** Sets the env vars the app needs; must run before the Nest app is created. */
export function applyTestEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789abcdef0123';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789abcdef012';
  process.env.ACCESS_TOKEN_TTL_SECONDS = '900';
  process.env.UPLOADS_DIR = require('path').join(require('os').tmpdir(), 'society-test-uploads');
  process.env.LOGIN_MAX_FAILURES = '3';
  process.env.LOGIN_LOCK_MINUTES = '15';
}
