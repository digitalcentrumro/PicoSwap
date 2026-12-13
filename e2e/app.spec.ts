import { expect, test, type Page } from '@playwright/test';

// Read-only end-to-end checks: pages render, data loads, no app errors. Nothing is signed or sent.

/** Console errors from our own origin (third-party widgets and blocked trackers are ignored). */
function collectErrors(page: Page, origin: string) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const url = message.location()?.url || '';
    if (url && !url.startsWith(origin)) return;
    if (/Failed to load resource/.test(message.text()) && !/\/api\//.test(url)) return;
    errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function hideDevToolbar(page: Page) {
  // Astro's developer toolbar (local dev server only) sits over the bottom of the screen; it isn't part of the app.
  await page.addStyleTag({ content: 'astro-dev-toolbar { display: none !important; }' }).catch(() => undefined);
}

const PAGES: Array<[string, RegExp]> = [
  // The headline shows on wide screens; phones open straight on the form (Swap / Limit & DCA tabs).
  ['/', /Swap any token|Limit & DCA/i],
  ['/watchlist', /Watchlist/i],
  // Phones drop the page title (the tabs say where you are).
  ['/tracker', /Follow the wallets|Live feed|Tracker/i],
  ['/picosafety', /PicoSafety|safety/i],
  ['/activity', /My Activity/i],
  ['/about', /Swap from your own wallet/i],
];

for (const [path, marker] of PAGES) {
  test(`${path} renders without app errors`, async ({ page, baseURL }) => {
    const errors = collectErrors(page, baseURL!);
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await hideDevToolbar(page);
    await expect(page.getByText(marker).locator('visible=true').first()).toBeVisible({ timeout: 30_000 });
    expect(errors, errors.join('\n')).toEqual([]);
  });
}

test('/swap links open the swap at "/" with their query', async ({ request }) => {
  const response = await request.get('/swap?chain=8453', { maxRedirects: 0 });
  expect(response.status()).toBe(301);
  expect(response.headers().location).toBe('/?chain=8453');
});

test('removed pages are gone', async ({ request }) => {
  for (const path of ['/perps', '/terms-and-conditions', '/privacy-and-gdpr-policy', '/cookies-policy', '/contact', '/uptime']) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
  }
});

test('docs and SEO routes respond', async ({ request }) => {
  for (const path of ['/docs', '/docs/trading/swaps', '/docs/trading/fees', '/docs/trust-and-security/security', '/robots.txt', '/sitemap.xml', '/manifest.webmanifest']) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
  }
  expect((await request.get('/this-page-does-not-exist')).status()).toBe(404);
});

test('the health check answers', async ({ request }) => {
  const health = await (await request.get('/api/health')).json();
  // 'down' without a database (a first local run); 'ok' or 'degraded' once PostgreSQL answers.
  expect(health.status).toMatch(/ok|degraded|down/);
});
