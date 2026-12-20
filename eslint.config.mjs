import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      'Bordje-Cloud/**',
      'dist/**',
      'builds/**',
      '.continue/skills/**',
      '.agents/skills/**',
      '.cursor/skills/**',
      'out/**',
      '.vscode-test/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: { process: 'readonly' } },
  },
];
