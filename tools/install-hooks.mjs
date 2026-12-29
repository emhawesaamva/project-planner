// Installs the tracked pre-commit hook (OPS-003): `.githooks/pre-commit` runs the secret scan.
// Runs from `prepare`; does nothing outside a git work tree (for example inside a Docker build).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('.git')) {
  process.stdout.write('install-hooks: no .git directory, hook not installed\n');
  process.exit(0);
}
execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
process.stdout.write('install-hooks: core.hooksPath = .githooks\n');
