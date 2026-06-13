import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Run test files sequentially to avoid DB contention between integration tests.
    fileParallelism: false,
    testTimeout: 30000,
  },
});
