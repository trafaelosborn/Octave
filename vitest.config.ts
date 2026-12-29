import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Next/Electron's packaged runtime can contain traced source/tests. The
  // workstation suite must only collect the repository's actual test sources.
  test: { include: ['tests/**/*.test.ts'] },
});
