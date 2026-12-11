import { defineConfig } from 'vitest/config';
import unitConfig from './vitest.config.mts';

// End-to-end tests (test/**/*.e2e-spec.ts): the whole app over HTTP, against
// the same kind of Postgres container as the unit and integration tests.
// Spread rather than mergeConfig, which would add to `include` instead of
// replacing it.
export default defineConfig({
  ...unitConfig,
  test: {
    ...unitConfig.test,
    include: ['test/**/*.e2e-spec.ts'],
  },
});
