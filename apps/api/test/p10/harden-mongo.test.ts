// R4-SECURITY (OWN-D158): deploy/scripts/harden-mongo.sh and harden-lib.mjs, the wait for /readyz, and the commit id deploy.sh writes.
// The script itself needs a docker daemon, pm2 and a container it may replace, so it is proved by hand on a throwaway container
// (PROGRESS.md); here its decisions are tested as functions, and the pieces of shell with stand-ins for `curl` and `git`.
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ALL_INDEXES } from '@pp/schema';
import { afterAll, describe, expect, it } from 'vitest';
import { readBuild } from '../../src/config/build.ts';

const exec = promisify(execFile);
const DEPLOY = fileURLToPath(new URL('../../../../deploy/', import.meta.url));
interface Plan { problems: string[]; args: string[]; env: string[]; added: string[] }
interface Lib {
  EXPIRING_COLLECTIONS: string[];
  planOf(inspect: unknown, image: unknown, options: Record<string, unknown>): Plan;
  hardeningOf(inspect: unknown): { hardened: boolean; missing: string[] };
  redact(inspect: unknown): unknown;
  restartPolicyOf(inspect: unknown): string;
  sameData(before: unknown, after: unknown): string[];
}
const lib = (await import(join(DEPLOY, 'scripts/harden-lib.mjs'))) as Lib;

const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-harden-'));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const image = { Config: { Env: ['PATH=/usr/bin'], Cmd: ['mongod'], Entrypoint: ['docker-entrypoint.sh'] } };
/** A container made by hand, as the deployment's was: a named volume, an anonymous one the image declares, a key file, one loopback port. */
const container = (host: Record<string, unknown> = {}, config: Record<string, unknown> = {}): Record<string, unknown> => ({
  Id: 'c'.repeat(64),
  Image: 'sha256:image',
  Config: { Env: ['PATH=/usr/bin', 'EXAMPLE_VALUE=not-shown'], Cmd: ['--replSet', 'rs0', '--keyFile', '/key'], Entrypoint: ['docker-entrypoint.sh'], Hostname: 'abc123def456', ...config },
  HostConfig: { NetworkMode: 'bridge', Binds: ['data:/data/db', '/srv/key:/key:ro'], PortBindings: { '27017/tcp': [{ HostIp: '127.0.0.1', HostPort: '27017' }] }, RestartPolicy: { Name: 'always' }, ...host },
  NetworkSettings: { Networks: { bridge: {} } },
  Mounts: [{ Type: 'volume', Name: 'data', Destination: '/data/db', RW: true }, { Type: 'volume', Name: 'anonymous', Destination: '/data/configdb', RW: true }],
});

describe('harden-mongo', () => {
  it('OWN-D158-AC-10 [unit] the container is made again from its own description with the same data, port, host name and command, plus the options of OPS-203 to OPS-207; no value of its environment is shown', () => {
    const plan = lib.planOf(container(), image, { name: 'pm-mongo', harden: true });
    expect(plan.problems).toEqual([]);
    const line = ` ${plan.args.join(' ')} `;
    for (const part of ['-v data:/data/db', '-v /srv/key:/key:ro', '--mount type=volume,src=anonymous,dst=/data/configdb', '-p 127.0.0.1:27017:27017/tcp', '--hostname abc123def456', 'sha256:image --replSet rs0 --keyFile /key',
      '--security-opt no-new-privileges', '--cap-drop ALL', '--read-only', '--tmpfs /tmp:', '--memory 2g --memory-swap 2g', '--pids-limit 1024', '--restart always']) expect(line, part).toContain(` ${part}`);
    expect(plan.args.filter((word, at) => plan.args[at - 1] === '--cap-add')).toEqual(['CHOWN', 'DAC_OVERRIDE', 'SETGID', 'SETUID']);
    expect(line).not.toContain('not-shown');
    expect(plan.env).toEqual(['EXAMPLE_VALUE=not-shown']);
    expect(JSON.stringify(lib.redact(container()))).not.toContain('not-shown');
    // without `harden` it is the container as it was: what a rollback makes when the kept one is gone
    const plain = lib.planOf(container(), image, { name: 'pm-mongo' });
    expect([plain.problems, plain.added]).toEqual([[], []]);
    expect(plain.args.join(' ')).not.toMatch(/--read-only|--cap-drop|--security-opt|--memory/);
  });

  it('OWN-D179-AC-30 [unit] with a new image (an upgrade) the container is made on that image by its id, and what the old one took from its own image (its version) is left to the new image; all else, the hardening included, is carried over', () => {
    const old = { Id: 'sha256:image', Config: { ...image.Config, Env: ['PATH=/usr/bin', 'MONGO_VERSION=7.0.48'] } };
    const next = { Id: 'sha256:next', Config: { ...image.Config, Env: ['PATH=/usr/bin', 'MONGO_VERSION=7.0.50'] } };
    const hardened = container({ SecurityOpt: ['no-new-privileges'], CapDrop: ['ALL'], CapAdd: ['CHOWN', 'DAC_OVERRIDE', 'SETGID', 'SETUID'], ReadonlyRootfs: true, Memory: 2147483648, MemorySwap: 2147483648, PidsLimit: 1024, Tmpfs: { '/tmp': 'rw,noexec,nosuid,nodev,size=64m' } },
      { Env: ['PATH=/usr/bin', 'MONGO_VERSION=7.0.48', 'EXAMPLE_VALUE=not-shown'] });
    const plan = lib.planOf(hardened, old, { name: 'pm-mongo', harden: true, image: next });
    expect(plan.problems).toEqual([]);
    expect(plan.added).toEqual([]);
    const line = ` ${plan.args.join(' ')} `;
    expect(line).toContain(' sha256:next --replSet rs0 --keyFile /key ');
    expect(line).not.toContain('sha256:image');
    for (const part of ['-v data:/data/db', '--hostname abc123def456', '--read-only', '--cap-drop ALL', '--pids-limit 1024', '--restart always']) expect(line, part).toContain(` ${part}`);
    expect(plan.env).toEqual(['EXAMPLE_VALUE=not-shown']);
    expect(lib.planOf(hardened, old, { name: 'pm-mongo', harden: true, image: { Config: {} } }).problems).toContain('the new image has no id: this is no `docker image inspect`');
  });

  it('OWN-D158-AC-11 [unit] nothing is made again as something less than it was or as something that cannot run: whatever is not carried over is a refusal, and so are a port beyond loopback and a cache too large for the memory limit', () => {
    const problems = (host: Record<string, unknown>, config: Record<string, unknown> = {}, options: Record<string, unknown> = {}): string => lib.planOf(container(host, config), image, { name: 'pm-mongo', harden: true, ...options }).problems.join('; ');
    for (const [host, word] of [[{ Privileged: true }, 'privileged'], [{ AutoRemove: true }, '--rm'], [{ CpusetCpus: '0' }, 'CPU set'], [{ Runtime: 'runsc' }, 'runtime'], [{ PidMode: 'host' }, 'PidMode'], [{ Devices: [{}] }, 'devices']] as const) expect(problems(host), word).toContain(word);
    expect(problems({ PortBindings: { '27017/tcp': [{ HostIp: '', HostPort: '27017' }] } })).toMatch(/not on loopback/);
    expect(problems({}, { Labels: { 'com.docker.compose.project': 'x' } })).toMatch(/docker compose/);
    const cache = { Cmd: ['--wiredTigerCacheSizeGB', '1'] };
    expect(problems({}, cache)).toBe('');
    expect(problems({}, cache, { memory: '1g' })).toMatch(/set PM_MONGO_MEMORY higher/);
    expect(problems({}, { Cmd: ['--wiredTigerCacheSizeGB=0.5'] }, { memory: '512m' })).toMatch(/PM_MONGO_MEMORY/);
  });

  it('OWN-D158-AC-12 [unit] the state of the options is read from HostConfig alone, each missing one is named, and the restart policy is given as docker takes it', () => {
    const full = { SecurityOpt: ['no-new-privileges'], CapDrop: ['ALL'], CapAdd: ['CAP_CHOWN', 'CAP_DAC_OVERRIDE', 'CAP_SETGID', 'CAP_SETUID'], ReadonlyRootfs: true, Memory: 2 ** 31, PidsLimit: 1024, RestartPolicy: { Name: 'unless-stopped' } };
    expect(lib.hardeningOf({ HostConfig: full })).toMatchObject({ hardened: true, missing: [] });
    for (const [member, value, word] of [['SecurityOpt', null, 'no-new-privileges'], ['CapDrop', [], 'cap-drop ALL'], ['ReadonlyRootfs', false, 'read-only'], ['Memory', 0, 'memory'], ['PidsLimit', null, 'pids'], ['RestartPolicy', { Name: 'no' }, 'restart'], ['CapAdd', ['SYS_ADMIN'], 'SYS_ADMIN'], ['Privileged', true, 'privileged']] as const) {
      const state = lib.hardeningOf({ HostConfig: { ...full, [member]: value } });
      expect([state.hardened, state.missing.join(' ')], member).toEqual([false, expect.stringContaining(word)]);
    }
    expect(lib.hardeningOf({}).hardened).toBe(false);
    const policy = (value: unknown): string => lib.restartPolicyOf({ HostConfig: { RestartPolicy: value } });
    expect([policy({ Name: 'always' }), policy({ Name: 'on-failure', MaximumRetryCount: 3 }), policy({ Name: '' }), policy(undefined)]).toEqual(['always', 'on-failure:3', 'no', 'no']);
  });

  it('OWN-D158-AC-13 [unit] the data is the same when every count is; only a collection that expires by itself may hold fewer, and those are exactly the TTL collections of the schema', () => {
    expect(lib.EXPIRING_COLLECTIONS).toEqual([...new Set(ALL_INDEXES.filter((index) => index.options?.expireAfterSeconds !== undefined).map((index) => index.collection))].sort());
    const at = (counts: Record<string, number>): Record<string, unknown> => ({ database: 'd', schemaVersion: 31, migrations: ['1'], latestAuditLogId: 'a', counts });
    const before = at({ projects: 5, sessions: 3 });
    expect(lib.sameData(before, at({ projects: 5, sessions: 3 }))).toEqual([]);
    expect(lib.sameData(before, at({ projects: 5, sessions: 1 }))).toEqual([]);
    expect(lib.sameData(before, at({ projects: 4, sessions: 3 }))).toEqual(['projects: 5 before, 4 after']);
    expect(lib.sameData(before, at({ projects: 5, sessions: 4 }))).toHaveLength(1);
    expect(lib.sameData(before, at({ projects: 5 }))).toHaveLength(1); // a collection that is gone is no expiry
    expect(lib.sameData(before, { ...at({ projects: 5, sessions: 3 }), latestAuditLogId: 'b' })).toHaveLength(1);
    expect(lib.sameData(at({}), at({}))).toEqual(['no counts were read']);
  });

  it('OWN-D158-AC-14 [unit] the wait for /readyz asks the public name until it answers 200 and gives up after its time; neither harden-mongo.sh nor release.sh asks 127.0.0.1, which production refuses', async () => {
    const dir = tmp();
    mkdirSync(join(dir, 'bin'));
    // answers 502 twice, then 200, and notes what it was asked
    writeFileSync(join(dir, 'bin/curl'), `#!/bin/sh\nfor last; do :; done\necho "$last" >> "${dir}/asked"\n[ "$(wc -l < "${dir}/asked")" -ge 3 ] && [ ! -e "${dir}/never" ] && printf 200 || printf 502\n`, { mode: 0o755 });
    const run = async (seconds: number): Promise<string> => (await exec('bash', ['-c', `. "${DEPLOY}scripts/lib.sh"; sleep() { :; }; validate_base_url https://pm.example.org; make_tmp; wait_ready ${seconds} && echo "ready $HTTP_CODE" || echo "not ready $HTTP_CODE"`], { env: { ...process.env, TMPDIR: dir, PATH: `${dir}/bin:${process.env.PATH}` } })).stdout.trim();
    expect(await run(20)).toBe('ready 200');
    expect([...new Set(readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n'))]).toEqual(['https://pm.example.org/readyz']);
    writeFileSync(join(dir, 'never'), '');
    expect(await run(1)).toBe('not ready 502');
    // the wait of a deploy is in release.sh (OWN-D167)
    for (const file of ['scripts/release.sh', 'scripts/harden-mongo.sh']) {
      const body = readFileSync(join(DEPLOY, file), 'utf8');
      expect(body, file).toMatch(/wait_ready (?:\d+|"\$\{PP_READY_SECONDS:-\d+\}")/);
      expect(body, file).not.toMatch(/https?:\/\/(?:127\.0\.0\.1|localhost)/);
    }
  });

  it('OWN-D158-AC-15 [unit] deploy.sh writes the short commit id into .build, marked -dirty when anything differs from it, in the form the System page believes; the rsync ships it and the checkout does not keep it', async () => {
    const script = readFileSync(join(DEPLOY, 'deploy.sh'), 'utf8');
    const from = script.indexOf('BUILD_FILE="$PWD/.build"');
    const to = script.indexOf('echo "deploy: rsync"');
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const block = script.slice(from, to);
    const excludes = [...script.slice(to).matchAll(/--exclude '?([^' \\]+)/g)].map((match) => match[1]);
    expect(excludes).toContain('.git');
    expect(excludes.filter((pattern) => pattern?.startsWith('.b') || pattern === '.*')).toEqual([]);
    const dir = tmp();
    const git = async (...args: string[]): Promise<string> => (await exec('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd: dir })).stdout.trim();
    const written = async (): Promise<string> => {
      const { stdout } = await exec('bash', ['-c', `set -euo pipefail\n${block}\ncp .build shipped 2>/dev/null || rm -f shipped`], { cwd: dir });
      expect(() => readFileSync(join(dir, '.build')), stdout).toThrow(); // removed at the end
      return readBuild(join(dir, 'shipped'));
    };
    expect(await written()).toBe('dev'); // no repository
    writeFileSync(join(dir, '.gitignore'), '/.build\nshipped\n');
    await git('init', '-q');
    await git('add', '.gitignore');
    await git('commit', '-q', '-m', 'one');
    const id = await git('rev-parse', '--short=7', 'HEAD');
    expect(await written()).toBe(id);
    writeFileSync(join(dir, 'new.txt'), 'x');
    expect(await written()).toBe(`${id}-dirty`);
    expect(readFileSync(join(DEPLOY, '../.gitignore'), 'utf8')).toMatch(/^\/\.build$/m);
  });
});
