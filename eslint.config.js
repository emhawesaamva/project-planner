import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import pp from './tools/eslint-rules/index.js';

const SEC_630 = [
  { selector: "Identifier[name='$where']", message: '$where is banned (SEC-630 c).' },
  { selector: "Literal[value='$where']", message: '$where is banned (SEC-630 c).' },
  { selector: "Identifier[name='$function']", message: '$function is banned (SEC-630 c).' },
  { selector: "Literal[value='$function']", message: '$function is banned (SEC-630 c).' },
  { selector: "Identifier[name='$accumulator']", message: '$accumulator is banned (SEC-301).' },
  { selector: "Literal[value='$accumulator']", message: '$accumulator is banned (SEC-301).' },
  { selector: "Literal[value='mapReduce']", message: 'mapReduce is banned (SEC-630 c).' },
  { selector: "Identifier[name='mapReduce']", message: 'mapReduce is banned (SEC-630 c).' },
];

const NODE_GLOBALS = Object.fromEntries(
  ['process', 'console', 'Buffer', 'URL', 'URLSearchParams', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'AbortController', 'fetch', 'structuredClone', 'TextEncoder', 'TextDecoder', 'globalThis'].map((name) => [name, 'readonly']),
);

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/test-results/**', '**/playwright-report/**', '**/.spikes/**', '.lanes/**', 'fixtures/wiki-snapshot/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { pp },
    languageOptions: { globals: NODE_GLOBALS, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      // CV-01: no `any` without a comment (a disable comment with a reason is the comment), no non-null assertions.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      'pp/no-new-date-plan-date': 'error',
      'pp/testid-pattern': 'error',
      'pp/no-banned-test-constructs': 'error',
      // SEC-630 (c), (d), (e), (b)
      'no-restricted-syntax': ['error', ...SEC_630, { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'dangerouslySetInnerHTML only inside <Markdown> (SEC-630 b).' }],
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  // Scripts may print (SEC-630 e: console.log outside scripts is banned).
  { files: ['tools/**', 'fixtures/**/*.ts', 'e2e/**', '**/scripts/**', '*.config.*'], rules: { 'no-console': 'off' } },
  // SEC-630 (f), GR-13 (OWN-D158): the application opens no connection but the database's; the packages it runs and its commands included.
  { files: ['apps/api/src/**/*.ts', 'apps/api/cli/**/*.ts', 'apps/api/migrations/**/*.ts', 'packages/schema/src/**/*.ts', 'packages/engine/src/**/*.ts'], rules: { 'pp/no-http-client': 'error' } },
  // QA-122: no `fetch` outside the generated client.
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/api/**'],
    rules: { 'no-restricted-globals': ['error', { name: 'fetch', message: 'Use the generated API client; no fetch outside apps/web/src/api (QA-122).' }] },
  },
  // The date primitives and the engine's date helpers are the one place plan dates are handled (CV-04).
  { files: ['packages/schema/src/primitives.ts', 'packages/engine/src/dates.ts'], rules: { 'pp/no-new-date-plan-date': 'off' } },
  // BR-GEN-1 / BR-API-2 (P05-AC-20): the engine does no I/O, reads no clock and uses no randomness.
  {
    files: ['packages/engine/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['node:*', 'fs', 'path', 'os', 'http', 'https', 'net', 'child_process', 'mongodb', 'fastify', '@pp/schema'], message: 'The engine is pure: no I/O (BR-GEN-1).' }] }],
      'no-restricted-globals': ['error', ...['process', 'fetch', 'performance', 'setTimeout', 'setInterval', 'Intl', 'Buffer', 'require'].map((name) => ({ name, message: 'The engine is pure: no I/O, clock or locale (BR-GEN-1).' }))],
      'no-restricted-syntax': [
        'error', ...SEC_630,
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: 'The engine never reads the clock; callers pass today (BR-GEN-1).' },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: 'The engine never reads the clock (BR-GEN-1).' },
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: 'The engine uses no randomness (BR-GEN-1).' },
      ],
    },
  },
);
