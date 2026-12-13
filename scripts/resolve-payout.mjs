/**
 * Settles a payout attempt the payout bot halted on (status 'unknown'). Never set the status by hand in SQL:
 * this records the payout ledger row too, which is what stops the bot paying the same person again.
 *
 *   node scripts/resolve-payout.mjs <attemptId> confirmed <txHash>
 *   node scripts/resolve-payout.mjs <attemptId> failed [--i-checked]
 *
 * Needs DATABASE_URL and the PUBLIC_RELAY_* payout addresses (Railway shell / `railway run`, or .env.local when run
 * locally). It never needs PAYOUT_BOT_MNEMONIC. Loads the TypeScript in src/server through Vite (installed with Astro).
 * Logic: src/server/payout-resolve.ts.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = `${root}.env.local`;
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);

const server = await createServer({
  root, configFile: false, envDir: false, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] },
});
let exitCode = 0;
try {
  const { resolvePayout } = await server.ssrLoadModule('/src/server/payout-resolve.ts');
  console.log(await resolvePayout(process.argv.slice(2)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
} finally {
  await server.close();
}
process.exit(exitCode);
