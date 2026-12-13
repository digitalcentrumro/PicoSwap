import { defineConfig } from '@playwright/test';

/**
 * End-to-end checks against a running PicoSwap. Defaults to the local dev server; point it at a deployment with
 * E2E_BASE_URL=https://your-instance.example npm run test:e2e (read-only: nothing is signed or sent).
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  retries: 1,
  workers: 2,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:4321',
    userAgent: 'Mozilla/5.0 (PicoSwap e2e) Chrome/156',
    viewport: { width: 1280, height: 860 },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
