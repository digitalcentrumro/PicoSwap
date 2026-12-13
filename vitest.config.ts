import { defineConfig } from 'vitest/config';

// Unit tests live in tests/; Playwright end-to-end specs in e2e/ run with `npm run test:e2e`.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 } });
