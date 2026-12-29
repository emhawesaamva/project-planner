// `pnpm audit:record` (SEC-502, OWN-D160): asks the npm registry for the advisories of the installed packages and records the answer in
// docs/dependency-audit.json. It sends package names and versions, nothing else. Fails, and records nothing, when the registry gives no
// complete answer; fails after recording when a high or critical advisory has no waiver in docs/audit-waivers.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { auditProblems, summarise } from './lib/audit.mjs';

const ask = (...options) => {
  // the exit code only says that there are advisories; the answer itself says which
  const { stdout } = spawnSync('pnpm', ['audit', '--json', ...options], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error('the registry gave no answer: nothing was recorded');
  }
  return summarise(report);
};

try {
  const today = new Date().toISOString().slice(0, 10);
  const lockfileSha256 = createHash('sha256').update(readFileSync('pnpm-lock.yaml')).digest('hex');
  const record = {
    note: 'SEC-502: the answer of the npm registry about the installed packages, written by `pnpm audit:record` and read by tools/test/security/dependency-audit.test.ts. Do not edit by hand. `lockfileSha256` is the lock file it is about: after a change of a dependency the test fails until the audit is recorded again.',
    checkedOn: today, lockfileSha256, production: ask('--prod'), all: ask(),
  };
  writeFileSync('docs/dependency-audit.json', `${JSON.stringify(record, null, 2)}\n`);
  for (const part of ['production', 'all']) process.stdout.write(`audit: ${part}: ${record[part].dependencies} packages, ${Object.entries(record[part].counts).map(([name, count]) => `${count} ${name}`).join(', ')}\n`);
  const problems = auditProblems(record, JSON.parse(readFileSync('docs/audit-waivers.json', 'utf8')).waivers, lockfileSha256, today);
  for (const problem of problems) process.stderr.write(`audit: ${problem}\n`);
  if (problems.length > 0) process.exitCode = 1;
} catch (error) {
  process.stderr.write(`audit: FAILED: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
