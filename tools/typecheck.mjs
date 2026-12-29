// `pnpm typecheck`: TypeScript strict over every workspace package, then over the root (tools, e2e, fixtures, configs).
import { spawnSync } from 'node:child_process';

function run(label, command, args) {
  process.stdout.write(`typecheck: ${label}\n`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('workspace packages', 'pnpm', ['-r', '--if-present', 'typecheck']);
run('root (tools, e2e, fixtures, configs)', 'pnpm', ['exec', 'tsc', '-p', 'tsconfig.json']);
