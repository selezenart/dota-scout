// End-to-end tests: the real built site (dist/) in a real Chromium, served with the
// vercel.json headers. Run with `npm run test:e2e` (builds first). External services are faked
// per test (see e2e/fixtures.mjs), so the tests never reach OpenDota, Supabase or the Steam CDN.
import {defineConfig, devices} from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.mjs',
  timeout: 30000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {baseURL: 'http://127.0.0.1:4400', trace: 'retain-on-failure'},
  projects: [
    {name: 'desktop', use: {...devices['Desktop Chrome']}},
    {name: 'phone', use: {...devices['Pixel 7']}},
  ],
  webServer: {command: 'node scripts/serve-dist.mjs 4400', url: 'http://127.0.0.1:4400', reuseExistingServer: !process.env.CI},
});
