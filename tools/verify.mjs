// `pnpm verify` (QA-122): the single gate. Order: database up, lint, typecheck, test, build, e2e, audit:prod, licences,
// secrets, openapi:check, client drift. `guard:wiki` is deliberately not here: it needs PP_LIVE_WIKI_ROOT and
// refuses without it (P00-AC-19), so it is a gate the owner runs.
import { spawnSync } from 'node:child_process';

const STEPS = [
  ['db:up', 'database up'],
  ['lint', 'ESLint (incl. SEC-630, CV-04, UI-062, QA-003 rules)'],
  ['typecheck', 'TypeScript strict'],
  ['test', 'Vitest, all projects'],
  ['build', 'build'],
  ['e2e', 'Playwright'],
  ['audit:prod', 'pnpm audit --prod (SEC-502)'],
  ['licences', 'licence allow-list (SEC-504)'],
  ['secrets', 'secret scan (SEC-200)'],
  ['openapi:check', 'OpenAPI drift (QA-113)'],
  ['api:client:check', 'generated-client drift (QA-113)'],
];

const results = [];
for (const [script, label] of STEPS) {
  process.stdout.write(`\n=== verify: ${script} (${label})\n`);
  const started = Date.now();
  const result = spawnSync('pnpm', ['run', script], { stdio: 'inherit' });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  results.push([script, result.status === 0, seconds]);
  if (result.status !== 0) break;
}
process.stdout.write('\n=== verify summary\n');
for (const [script, ok, seconds] of results) process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${script.padEnd(14)} ${seconds}s\n`);
const failed = results.find(([, ok]) => !ok);
if (failed || results.length < STEPS.length) {
  process.stdout.write(`verify: FAILED at ${failed?.[0] ?? 'start'}\n`);
  process.exit(1);
}
process.stdout.write(`verify: PASSED (${results.length} gates)\n`);
