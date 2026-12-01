import { defineConfig } from '@playwright/test';
import preview from './playwright-preview.config.mjs';

// Each viewport is a self-contained game fixture. Shard this expensive spec
// separately so the other files cannot put all of its cases on the same runner.
export default defineConfig({
  ...preview,
  testMatch: ['live-game-text-audit.spec.mjs'],
  testIgnore: [],
  fullyParallel: true,
  workers: 1,
  outputDir: './live-audit-results',
});
