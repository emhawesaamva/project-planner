// R1-DEPLOY (OWN-D167): deploy.sh and release.sh from end to end, with a folder standing in for the server's home and small programs standing in
// for ssh, pnpm, node, pm2 and curl (rsync, tar and mv are the real ones). Each step is made to fail in turn. What must hold after every one,
// and while the packages are installed and the migrations run: app/ is one whole release, and it is the one pm2 runs.
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

const DEPLOY = fileURLToPath(new URL('../../../../deploy', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'pp-release-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const HOME = join(root, 'home');
const BASE = join(HOME, 'apps/pm');
const SOURCE = join(root, 'source');
const BIN = join(root, 'bin');
const LOG = join(root, 'log');

/** The whole of a release: what app/ (or the folder kept beside it) holds. */
const release = (folder: string): string[] => {
  const dir = join(BASE, folder);
  if (!existsSync(dir)) return [];
  const read = (name: string): string => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').trim() : 'none');
  return [read('RELEASE'), read('node_modules/installed'), ...readdirSync(dir).filter((name) => name.startsWith('only-'))];
};
const whole = (name: string): string[] => [name, name, `only-${name}`];
const running = (): string => readFileSync(join(root, 'running'), 'utf8').trim();

/** Writes the tree the next deploy ships. (The names differ in length: rsync compares size and time, and these files are of one second.) */
function source(name: string, migrations: string[]): void {
  rmSync(SOURCE, { recursive: true, force: true });
  mkdirSync(join(SOURCE, 'apps/api/migrations'), { recursive: true });
  mkdirSync(join(SOURCE, 'tools'));
  cpSync(DEPLOY, join(SOURCE, 'deploy'), { recursive: true });
  for (const [file, text] of [['package.json', '{}'], ['RELEASE', name], [`only-${name}`, ''], ['tools/migrate.ts', ''], ...migrations.map((id) => [`apps/api/migrations/${id}.ts`, ''])] as Array<[string, string]>) writeFileSync(join(SOURCE, file), text);
}

const run = (command: string, args: string[], env: Record<string, string>): Promise<{ code: number; out: string }> =>
  new Promise((resolve) => {
    execFile(command, args, { env: { PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: root, PP_READY_SECONDS: '0', ...env } }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, out: stdout + stderr }));
  });
const deploy = (fail = ''): Promise<{ code: number; out: string }> => {
  writeFileSync(LOG, '');
  return run('/bin/bash', [join(SOURCE, 'deploy/deploy.sh')], { HOME: root, DEPLOY_HOST: 'server.invalid', DEPLOY_USER: 'deployer', FAIL: fail });
};
const back = (...args: string[]): Promise<{ code: number; out: string }> => run('/bin/bash', [join(BASE, 'app/deploy/scripts/release.sh'), 'back', ...args], { HOME });
const log = (): string[] => readFileSync(LOG, 'utf8').trim().split('\n');

beforeEach(async () => {
  for (const dir of [HOME, BIN]) rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(HOME, '.nvm'), { recursive: true });
  mkdirSync(BASE, { recursive: true });
  mkdirSync(BIN);
  writeFileSync(join(HOME, '.nvm/nvm.sh'), 'nvm() { :; }\n');
  writeFileSync(join(BASE, '.env'), 'PP_PUBLIC_BASE_URL=https://pm.example.org\n');
  writeFileSync(join(BASE, 'ecosystem.config.cjs'), '');
  writeFileSync(join(root, 'running'), 'none');
  writeFileSync(join(root, 'broken'), '');
  const program = (name: string, body: string): void => writeFileSync(join(BIN, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  const see = `echo "$(basename "$0") $* | app $(cat "${BASE}/app/RELEASE" 2>/dev/null) $(cat "${BASE}/app/node_modules/installed" 2>/dev/null) $(cd "${BASE}/app" 2>/dev/null && ls | grep only- | tr '\\n' ' ')| runs $(cat "${root}/running")" >>"${LOG}"`;
  program('ssh', `shift; [ "$FAIL" = "ssh-$4" ] && exit 255; HOME="${HOME}" exec "$@"`);
  program('rsync', `last="\${!#}"; PATH=/usr/bin:/bin /usr/bin/rsync "\${@:1:$#-1}" "${HOME}/\${last#*:}" || exit 1; [ "$FAIL" != rsync ] || exit 23`);
  program('pnpm', `[ "$FAIL" != "$1" ] || { mkdir -p node_modules; exit 1; }\n[ "$1" = install ] || exit 0\n${see}\nmkdir -p node_modules && cp RELEASE node_modules/installed`);
  program('node', `${see}\n[ "$FAIL" != migrate ] || exit 1`);
  program('pm2', `[ "$1" != save ] || exit 0\nname="$(cat app/RELEASE)"\n[ "$FAIL" != reload ] || [ "$name" = one ] || exit 1\necho "$name" >"${root}/running"`);
  program('curl', `[ "$1" != --version ] || { echo "curl 8.0.0"; exit 0; }\n[ "$FAIL" = silent ] || [ "$(cat "${root}/broken" 2>/dev/null)" = "$(cat "${root}/running")" ] || { [ "$FAIL" = ready ] && [ "$(cat "${root}/running")" != one ]; } && printf 502 || printf 200`);
  program('mv', `[ "$FAIL" != "mv $1 $2" ] || exit 1\nexec /bin/mv "$@"`);
  source('one', ['0001-first']);
  const first = await deploy();
  expect(first.code, first.out).toBe(0);
  expect([release('app'), running()]).toEqual([whole('one'), 'one']);
});

describe('a deploy', () => {
  it('OWN-D167-AC-14 [unit] the new release is made ready beside the one that runs, which is untouched until the packages are installed and the migrations done; the one before is kept whole; a file that only the server has stays', async () => {
    writeFileSync(join(BASE, 'app/.env.server-only'), 'kept');
    source('twice', ['0001-first', '0002-second']);
    const done = await deploy();
    expect(done.code, done.out).toBe(0);
    expect([release('app'), release('app.previous'), running()]).toEqual([whole('twice'), whole('one'), 'twice']);
    expect(readFileSync(join(BASE, 'app/.env.server-only'), 'utf8')).toBe('kept');
    expect(readdirSync(BASE).filter((name) => name.startsWith('app')).sort()).toEqual(['app', 'app.previous']);
    // what the install and the migration saw while they ran
    expect(log().map((line) => line.split(' | ').slice(1).join(' | '))).toEqual(['app one one only-one | runs one', 'app one one only-one | runs one']);
    source('fourth', ['0001-first', '0002-second']);
    expect((await deploy()).code).toBe(0);
    expect([release('app'), release('app.previous'), running()]).toEqual([whole('fourth'), whole('twice'), 'fourth']);
  });

  for (const fail of ['build', 'ssh-prepare', 'rsync', 'ssh-activate', 'install', 'migrate', 'mv app app.previous', 'mv app.next app', 'reload', 'ready']) {
    it(`OWN-D167-AC-15 [unit] a failure at "${fail}" leaves the old release whole and running, also after a restart, says so with a status that is not 0, and the next deploy works`, async () => {
      source('twice', ['0001-first']);
      const failed = await deploy(fail);
      expect(failed.code, failed.out).not.toBe(0);
      expect(failed.out).not.toContain('deploy: done');
      expect([release('app'), running()], failed.out).toEqual([whole('one'), 'one']);
      if (fail === 'reload' || fail === 'ready') expect([failed.code, release('app.failed')], failed.out).toEqual([1, whole('twice')]);
      const again = await deploy();
      expect(again.code, again.out).toBe(0);
      expect([release('app'), release('app.previous'), running(), existsSync(join(BASE, 'app.failed'))]).toEqual([whole('twice'), whole('one'), 'twice', false]);
    });
  }

  it('OWN-D167-AC-16 [unit] when the new release brought a migration and does not come up, the old one is not put back by itself, and the output says what to do; nor when the old one did not answer either', async () => {
    source('twice', ['0001-first', '0002-second']);
    const failed = await deploy('ready');
    expect([failed.code, release('app'), release('app.previous'), running()], failed.out).toEqual([3, whole('twice'), whole('one'), 'twice']);
    expect(failed.out).toMatch(/brought a migration .* NOTHING was put back/);
    // the way back is refused until the database is the one the old release knows
    const refused = await back();
    expect([refused.code, release('app')], refused.out).toEqual([2, whole('twice')]);
    expect(refused.out).toMatch(/Restore the backup/);
    const restored = await back('--database-restored');
    expect([restored.code, release('app'), release('app.previous'), running()], restored.out).toEqual([0, whole('one'), whole('twice'), 'one']);
    expect(restored.out).toMatch(/To go forward again: deploy it/); // OWN-D172: `back` would refuse
    source('fourth', ['0001-first']);
    const silent = await deploy('silent');
    expect([silent.code, release('app'), release('app.previous')], silent.out).toEqual([3, whole('fourth'), whole('one')]);
    expect(silent.out).toMatch(/neither did the one before it/);
  });

  it('OWN-D167-AC-21 [unit] a release that did not come up is never the one to go back to: the deploy of a correction keeps the last good one, whatever step fails', async () => {
    writeFileSync(join(root, 'broken'), 'twice');
    source('twice', ['0001-first', '0002-second']);
    expect((await deploy()).code).toBe(3);
    source('fourth', ['0001-first', '0002-second']);
    for (const fail of ['install', 'mv app app.failed', 'mv app.next app']) {
      const failed = await deploy(fail);
      expect([failed.code, release('app'), release('app.previous')], failed.out).toEqual([1, whole('twice'), whole('one')]);
    }
    const corrected = await deploy();
    expect([corrected.code, release('app'), release('app.previous'), release('app.failed'), running()], corrected.out).toEqual([0, whole('fourth'), whole('one'), whole('twice'), 'fourth']);
    // the packages are made with the usual rights, not with those of the checks' temporary files
    expect(statSync(join(BASE, 'app/node_modules')).mode & 0o777).toBe(0o755);
  });

  it('OWN-D172-AC-03 [unit] after the first deploy with release.sh the release put back has none: `back` names the command that goes forward again, and that command works; so does the next one it names', async () => {
    rmSync(join(BASE, 'app/deploy/scripts/release.sh')); // the release from before release.sh; its lib.sh is the same
    source('twice', ['0001-first']);
    expect((await deploy()).code).toBe(0);
    /** The command in the output, as a person would paste it on the server. */
    const again = (out: string): Promise<{ code: number; out: string }> => run('/bin/bash', ['-c', /bash ~\/\S+\/release\.sh back.*$/m.exec(out)?.[0] ?? 'echo "no command is named"; exit 99'], { HOME });
    const first = await back();
    expect([first.code, release('app'), running()], first.out).toEqual([0, whole('one'), 'one']);
    expect(first.out).toContain('bash ~/apps/pm/app.previous/deploy/scripts/release.sh back');
    const forward = await again(first.out);
    expect([forward.code, release('app'), release('app.previous'), running()], forward.out).toEqual([0, whole('twice'), whole('one'), 'twice']);
    expect(forward.out).toContain('bash ~/apps/pm/app/deploy/scripts/release.sh back');
    const third = await again(forward.out);
    expect([third.code, release('app'), running()], third.out).toEqual([0, whole('one'), 'one']);
    // and when the release put back does not answer, the way out is named too
    writeFileSync(join(root, 'broken'), 'twice');
    const silent = await again(third.out);
    expect([silent.code, running()], silent.out).toEqual([3, 'twice']);
    expect((await again(silent.out)).code).toBe(0);
    expect(running()).toBe('one');
    expect(readFileSync(join(DEPLOY, 'README.md'), 'utf8')).toContain('bash ~/apps/pm/app.previous/deploy/scripts/release.sh back');
  });

  it('OWN-D167-AC-17 [unit] the quick way back exchanges the two releases, and again; a switch that was cut off between its two renames is repaired by the next deploy', async () => {
    source('twice', ['0001-first']);
    expect((await deploy()).code).toBe(0);
    expect((await back()).code).toBe(0);
    expect([release('app'), release('app.previous'), running()]).toEqual([whole('one'), whole('twice'), 'one']);
    expect((await back()).code).toBe(0);
    expect([release('app'), running()]).toEqual([whole('twice'), 'twice']);
    rmSync(join(BASE, 'app.previous'), { recursive: true });
    renameSync(join(BASE, 'app'), join(BASE, 'app.previous'));
    source('fourth', ['0001-first']);
    const failed = await deploy('rsync');
    expect([failed.code === 0, release('app')], failed.out).toEqual([false, whole('twice')]);
    expect((await deploy()).code).toBe(0);
    expect([release('app'), release('app.previous'), running()]).toEqual([whole('fourth'), whole('twice'), 'fourth']);
  });
});
