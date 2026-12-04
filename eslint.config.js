import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      // Agent session worktrees and local settings, not part of this checkout.
      '.claude/**',
      // Design drafts (HTML generators for Paper), not application code.
      'docs/design/**',
      '**/coverage/**',
      'playwright-report/**',
      'test-results/**',
      // apps/agent is an Agent-Native template app with its own lint/format setup (oxfmt).
      // Only the Envisix integration code in apps/agent/server/envisix is linted here.
      'apps/agent/**',
      '!apps/agent/server/',
      '!apps/agent/server/envisix/',
      '!apps/agent/server/envisix/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['**/*.test.ts', 'e2e/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // Safety boundary (docs/safety.md): AI and MCP layers must never reach hardware code.
    files: ['packages/ai/**/*.ts', 'packages/mcp/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'serialport',
                '@serialport/*',
                'socket.io-client',
                '@envisix/cncjs-adapter',
                '@envisix/simulator',
              ],
              message: 'AI/MCP code must call application services, never adapters or transports.',
            },
          ],
        },
      ],
    },
  },
  prettier,
);
