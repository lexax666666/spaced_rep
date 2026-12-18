import { defineConfig } from 'vitest/config';

// Tests that need no database: what ships with the app as files, such as the
// built-in step types. A spec that draws a step asks for a DOM itself, with
// `// @vitest-environment happy-dom` on its first line.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
  },
});
