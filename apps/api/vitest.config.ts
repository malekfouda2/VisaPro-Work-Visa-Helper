import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { target: 'es2022' },
  test: {
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
