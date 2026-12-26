import path from 'path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // Next preserves JSX for its compiler; Vitest must transform it for execution.
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    globals: true,
    environment: 'node',
    // Mirrors the per-environment wrangler var; lib/platform-org.js has no default.
    env: { PLATFORM_ORG_ID: '00000000-0000-0000-0000-000000000001' },
    exclude: [...configDefaults.exclude, '**/.wrangler/**', '**/.next*/**', '**/.open-next/**', '**/scripts/__tests__/**'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './'),
    },
  },
});
