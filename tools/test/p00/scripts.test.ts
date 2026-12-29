import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url).pathname;
const scripts = (JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { scripts: Record<string, string> }).scripts;

// The three lists, kept apart so a script missing from one of them is still caught (ruling W8). `test:oracle` (the importer's parse oracle) is gone with the importer (OWN-D58).
const OPS_103 = [
  'dev', 'build', 'verify', 'seed', 'test', 'e2e', 'test:e2e', 'e2e:smoke', 'e2e:update-snapshots', 'test:mcp', 'lint',
  'typecheck', 'audit:prod', 'openapi:check', 'api:openapi', 'api:client', 'migrate', 'schema:validators', 'licences', 'secrets',
  'guard:wiki', 'perf', 'seed:scale', 'setup:env', 'start:local',
];
const PART_2_2_4 = [
  'dev', 'lint', 'typecheck', 'test', 'e2e', 'seed', 'build', 'verify', 'guard:wiki', 'perf', 'seed:scale',
  'test:mcp', 'e2e:smoke', 'e2e:update-snapshots', 'setup:env', 'start:local', 'audit:prod', 'openapi:check', 'api:openapi',
  'api:client', 'schema:validators', 'licences', 'secrets', 'migrate', 'test:e2e',
];
const P0_DELIVERABLES = [
  'dev', 'build', 'verify', 'seed', 'test', 'e2e', 'test:e2e', 'e2e:smoke', 'e2e:update-snapshots', 'test:mcp', 'lint', 'typecheck',
  'audit:prod', 'openapi:check', 'api:openapi', 'api:client', 'migrate', 'guard:wiki', 'perf', 'seed:scale',
  'setup:env', 'start:local', 'schema:validators', 'licences', 'secrets',
];

describe('package.json scripts', () => {
  it('P00-AC-20 [unit] every script named by OPS-103, Part 2 section 2.4 and the P0 deliverables resolves in package.json', () => {
    const union = [...new Set([...OPS_103, ...PART_2_2_4, ...P0_DELIVERABLES])].sort();
    expect(union.length).toBeGreaterThanOrEqual(25); // 28 until the requirements-tracking scripts were removed
    for (const name of union) expect(scripts[name], `script "${name}" is missing`).toBeTruthy();
    // `pnpm install --frozen-lockfile` is the package manager's own command; the compose helpers of OPS-101 exist too
    for (const name of ['db:up', 'db:down', 'db:reset']) expect(scripts[name], name).toBeTruthy();
    // the alias is an alias
    expect(scripts['test:e2e']).toBe(scripts.e2e);
    // every script that points at a file in tools/ points at one that exists
    for (const [name, command] of Object.entries(scripts)) {
      for (const file of command.match(/tools\/[\w./-]+/g) ?? []) {
        expect(() => readFileSync(`${root}${file}`), `${name} -> ${file}`).not.toThrow();
      }
    }
  });
});
