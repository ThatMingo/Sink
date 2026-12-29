// ESLint: finds likely bugs in Sink's code. `npm run lint` checks; GitHub runs it on every pull request.
// Settings chosen with the owner's OK (2026-12-08); see DECISIONS.md, "ESLint settings".
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', 'Sink-design/**', 'docs/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Plain JavaScript test scripts run in Node and send code into the browser page, so both sets of names exist.
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // Also sends code into the service worker.
    files: ['web/public/**/*.js', 'web/test/phone-push-browser.mjs'],
    languageOptions: { globals: { ...globals.serviceworker, ...globals.browser } },
  },
  {
    // Sink's own code (what runs on the server and the screen): rules that need the TypeScript types.
    files: [
      'shared/src/**/*.ts',
      'server/src/**/*.ts',
      'web/src/**/*.{ts,tsx}',
      'workspace/src/**/*.ts',
    ],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // A promise nobody waits for loses its error. Wait for it, handle its error, or mark it with `void`.
      '@typescript-eslint/no-floating-promises': 'error',
      // A button or switch can't wait for a job: handle the job's failure (it says so), or mark a job that handles its own with `void`.
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // Tests poke at loosely shaped data (harness messages, saved files), so `any` is allowed there.
    files: ['**/test/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // These files are one function, `async (page) => {…}`, that the Playwright command line runs as it is.
    files: [
      'web/test/layout-browser.js',
      'web/test/dsh-project-browser.js',
      'web/test/file-open-browser.js',
      'web/test/owner-feedback.browser.js',
      'web/test/terminal-browser.js',
    ],
    rules: { '@typescript-eslint/no-unused-expressions': 'off' },
  },
  {
    rules: {
      // `_name` marks a value left unused on purpose.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
);
