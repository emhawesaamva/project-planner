// `pnpm secrets` (OPS-003, SEC-200): exit 1 and list file + pattern name (never the value) when a secret shape is found.
import { resolve } from 'node:path';
import { scanTree } from './lib/secret-scan.mjs';
import { checkRealDataPaths } from './lib/real-data-paths.mjs';

const root = resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? '.');
const findings = scanTree(root);
// MIG-026 rides on the same gate (the pre-commit hook and `verify`): real-data folders stay untracked, ignored and unstaged.
const pathProblems = checkRealDataPaths(root, { staged: process.argv.includes('--staged') || process.env.PP_PRE_COMMIT === '1' });
for (const problem of pathProblems) process.stderr.write(`secrets: MIG-026: ${problem}\n`);
if (pathProblems.length > 0) process.exit(1);
if (findings.length > 0) {
  for (const finding of findings) process.stderr.write(`secrets: ${finding.file}: ${finding.pattern}\n`);
  process.stderr.write(`secrets: ${findings.length} finding(s); commit blocked\n`);
  process.exit(1);
}
process.stdout.write('secrets: clean\n');
