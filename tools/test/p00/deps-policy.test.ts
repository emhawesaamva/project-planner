import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLicences, licenceAllowed } from '../../lib/licences.mjs';

const root = new URL('../../../', import.meta.url).pathname;
const manifests = ['package.json', ...['packages', 'apps'].flatMap((d) => readdirSync(`${root}${d}`).map((n) => `${d}/${n}/package.json`))];

/** Specs that are not exact versions: ranges, tags, URLs, git (SEC-500). `workspace:*` is the workspace protocol, not a range. */
function notExact(spec: string): boolean {
  if (spec.startsWith('workspace:')) return false;
  return !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(spec);
}

// The only packages whose install scripts may run (SEC-501): none at P0. Playwright's browser installer is an explicit
// command, not an install script; @node-rs/argon2 joins with R4-ACCOUNTS if it needs one.
const INSTALL_SCRIPT_ALLOW_LIST: string[] = [];

describe('dependency policy', () => {
  it('P00-AC-18 [unit] no ^/~ ranges, lockfile committed, licence allow-list, install-script allow-list', () => {
    // exact versions only, in every manifest
    for (const file of manifests) {
      const pkg = JSON.parse(readFileSync(`${root}${file}`, 'utf8')) as Record<string, Record<string, string> | undefined>;
      for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        for (const [name, spec] of Object.entries(pkg[section] ?? {})) expect(notExact(spec), `${file}: ${name}@${spec}`).toBe(false);
      }
    }
    expect(readFileSync(`${root}.npmrc`, 'utf8')).toMatch(/^save-exact=true$/m);
    // the pnpm version is pinned in packageManager and the lockfile is committed
    expect(JSON.parse(readFileSync(`${root}package.json`, 'utf8')).packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
    const tracked = execFileSync('git', ['ls-files', 'pnpm-lock.yaml'], { cwd: root, encoding: 'utf8' }).trim();
    expect(tracked, 'pnpm-lock.yaml must be committed').toBe('pnpm-lock.yaml');
    // minimum release age of at least 3 days (SEC-501), and every install script is on the allow-list
    const workspace = readFileSync(`${root}pnpm-workspace.yaml`, 'utf8');
    expect(Number(/^minimumReleaseAge:\s*(\d+)/m.exec(workspace)?.[1])).toBeGreaterThanOrEqual(4320);
    const allowed = [...workspace.matchAll(/^\s+['"]?([^:'"\s]+)['"]?:\s*true\s*$/gm)].map((m) => m[1]);
    for (const name of allowed) expect(INSTALL_SCRIPT_ALLOW_LIST, `${name} may not run install scripts`).toContain(name);
    // no tracked file lists a dependency by git or URL
    const lock = readFileSync(`${root}pnpm-lock.yaml`, 'utf8');
    expect(lock).not.toMatch(/resolution: \{.*(?:tarball|repo):/);

    // licence allow-list: the checker itself
    for (const ok of ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'CC0-1.0', '(MIT OR Apache-2.0)', '(BSD-3-Clause OR GPL-3.0)']) expect(licenceAllowed(ok), ok).toBe(true);
    for (const bad of ['GPL-3.0', 'AGPL-3.0', 'UNLICENSED', 'SSPL-1.0', '', 'MPL-2.0', '(MIT AND GPL-3.0)', 'BlueOak-1.0.0']) expect(licenceAllowed(bad), bad).toBe(false);
    const report = { MIT: [{ name: 'good', versions: ['1.0.0'] }], 'GPL-3.0': [{ name: 'bad', versions: ['2.0.0'] }], '': [{ name: 'missing', versions: ['3.0.0'] }] };
    expect(checkLicences(report).violations.map((v: { name: string }) => v.name)).toEqual(['bad', 'missing']);
    expect(checkLicences(report, [{ name: 'bad', licence: 'GPL-3.0', od: 'OD-X', reason: 'a fixture', reviewBy: '2027-01-31' }], '2027-01-01').violations.map((v: { name: string }) => v.name)).toEqual(['missing']);
    // and the installed tree: only the recorded waivers are outside the allow-list
    const installed = JSON.parse(execFileSync('pnpm', ['licenses', 'list', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
    const waivers = JSON.parse(readFileSync(`${root}docs/licence-waivers.json`, 'utf8')).waivers;
    // judged on the day of the last re-review: the calendar is `pnpm licences`' to enforce (OWN-D154-AC-18), not this suite's
    expect(checkLicences(installed, waivers, '2026-12-28').violations).toEqual([]);
    for (const waiver of waivers) expect(['OD-P0-1', 'OD-P1A-1', 'OD-R1S-1']).toContain(waiver.od); // each waiver names the open owner decision
  });
});
