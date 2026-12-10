import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the real stack: Postgres (ephemeral container, see scripts/e2e.sh),
 * the API with AI disabled, and the production Next build. Nothing is mocked.
 */
const WEB = 'http://127.0.0.1:3419';
const API = 'http://127.0.0.1:4419';
const DB = process.env.E2E_DATABASE_URL ?? 'postgres://visapath_app:test_app_pw@127.0.0.1:55432/visapath_test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: WEB, trace: 'retain-on-failure', locale: 'en-US' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @visapath/api exec tsx src/main.ts',
      url: `${API}/healthz`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        PORT: '4419',
        HOST: '127.0.0.1',
        DATABASE_URL: DB,
        LOCAL_MASTER_KEYS: `e2e:${randomBytes(32).toString('base64')}`,
        ALLOWED_ORIGINS: WEB,
        COOKIE_SECURE: 'false',
        AI_PROVIDER: 'disabled',
        MALWARE_SCANNER: 'none',
      },
    },
    {
      // Built by scripts/e2e.sh with API_ORIGIN pointing at the API above.
      command: 'pnpm exec next start -p 3419 -H 127.0.0.1',
      url: `${WEB}/en`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { NEXT_TELEMETRY_DISABLED: '1' },
    },
  ],
});
