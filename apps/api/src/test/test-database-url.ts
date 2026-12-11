import { inject } from 'vitest';

// Global setup runs apart from the test files, so the container's URL arrives
// through Vitest's provide/inject rather than the environment. Tests and the
// app read it from TEST_DATABASE_URL as before.
process.env.TEST_DATABASE_URL = inject('testDatabaseUrl');
