// End-to-end tests. The browser is a Chromium build shipped inside an npm package,
// because the sandbox cannot download Playwright's own browser. On a normal machine,
// delete the executablePath line and run `npx playwright install chromium` instead.
import { defineConfig } from '@playwright/test';
import sparticuz from '@sparticuz/chromium';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Servers run from the project root, so paths like server/src/index.js resolve correctly.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const executablePath = await sparticuz.executablePath();

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5180',
    trace: 'retain-on-failure',
    screenshot: 'only-on',
    launchOptions: { executablePath, args: sparticuz.args, headless: true },
  },
  webServer: [
    {
      // API server. Development mode, so password reset links are written to the log for the test to read.
      command: process.env.E2E_API_MODE === 'worker'
        ? 'node worker/src/node-serve.js > e2e/.logs/server.log 2>&1'
        : 'node server/src/index.js > e2e/.logs/server.log 2>&1',
      url: 'http://127.0.0.1:4030/api/config',
      cwd: root,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: '4030',
        PGLITE_DIR: './data/e2e',
        AUTH_RATE_LIMIT: '1000',
        PUBLIC_URL: 'http://127.0.0.1:5180',
        API_URL: 'http://127.0.0.1:4030',
        DATABASE_URL: process.env.DATABASE_URL || '',
        APP_ORIGIN: 'http://127.0.0.1:5180',
      },
    },
    {
      command: process.env.E2E_API_MODE === 'worker'
        ? 'npx vite preview --config client/vite.config.js --host 127.0.0.1 --port 5180 --strictPort'
        : 'npx vite preview --config client/vite.config.js --host 127.0.0.1 --port 5180 --strictPort',
      url: 'http://127.0.0.1:5180',
      cwd: root,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        API_URL: process.env.E2E_API_MODE === 'worker' ? '' : 'http://127.0.0.1:4030',
        VITE_API_BASE_URL: process.env.E2E_API_MODE === 'worker' ? 'http://127.0.0.1:4030' : '',
      },
    },
  ],
});
