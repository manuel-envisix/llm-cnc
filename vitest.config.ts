import { defineConfig } from 'vitest/config';

// apps/agent (Agent-Native) has its own toolchain and test script.
export default defineConfig({
  test: {
    projects: ['packages/*', 'apps/server', 'apps/web'],
  },
});
