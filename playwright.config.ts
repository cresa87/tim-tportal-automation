import { defineConfig } from '@playwright/test';
import { settings } from './src/config/settings';

// Headless controllabile da variabile d'ambiente GUI_HEADLESS=true/false
const headless = process.env.GUI_HEADLESS !== undefined
  ? process.env.GUI_HEADLESS === 'true'
  : settings.headless;

export default defineConfig({
  testDir: './src/tests',
  timeout: settings.timeouts.test,
  expect: { timeout: settings.timeouts.expect },

  fullyParallel: false,
  workers: 1,
  retries: 0,

  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['list'],
    ['json', { outputFile: 'playwright-report/results.json' }],
  ],

  use: {
    baseURL: settings.baseUrl,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
    ignoreHTTPSErrors: true,
    actionTimeout: settings.timeouts.action,
    navigationTimeout: settings.timeouts.navigation,
  },

  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        headless,
        // viewport: null con --start-maximized causa --no-startup-window su Windows
        // Usiamo una viewport grande invece di null per evitare il crash
        viewport: headless ? null : { width: 1920, height: 1080 },
        launchOptions: {
          args: [
            '--disable-web-security',
            '--ignore-certificate-errors',
            '--disable-setuid-sandbox',
            // --no-sandbox rimosso: Playwright lo gestisce già internamente
            // --start-maximized rimosso: incompatibile con alcuni profili Windows
          ],
          // Massimizza la finestra tramite slowMo invece di args su Windows
          ...(headless ? {} : { slowMo: 0 }),
        },
      },
    },
  ],

  outputDir: 'test-results/',
});
