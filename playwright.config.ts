import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'ui-tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalSetup: './ui-tests/coverage-setup.ts',
  globalTeardown: './ui-tests/coverage-teardown.ts',
  outputDir: '.test-results/playwright',
  use: { actionTimeout: 10_000 }
})
