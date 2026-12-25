import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Integration files share the configured PostgreSQL database and Redis instance.
  test: { setupFiles: ['./test/setup.js'], fileParallelism: false, testTimeout: 10_000 },
});
