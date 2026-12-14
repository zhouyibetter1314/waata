import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['tests/benchmark.ts'], testTimeout: 30 * 60_000 },
});
