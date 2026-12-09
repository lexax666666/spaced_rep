import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Unit and integration tests (src/**/*.spec.ts). Vitest's default compiler
// drops decorator metadata, and Nest resolves constructor parameters from it,
// so SWC compiles the TypeScript instead.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    // One Postgres container, shared by every file: files clear the tables
    // before each test, so they must not run at the same time.
    fileParallelism: false,
    globalSetup: ['src/test/db-test-setup.ts'],
    setupFiles: [
      'src/test/test-database-url.ts',
      'src/test/close-db-after-each-file.ts',
    ],
  },
});
