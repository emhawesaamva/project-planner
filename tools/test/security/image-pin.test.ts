// SEC-510, SEC-511 (OWN-D179): images are pinned by digest. The pin is kept once for the scripts (MONGO_IMAGE in deploy/scripts/lib.sh);
// verify-prod.sh, run here as it is, compares the database container of production with it. No server and no Docker: the address
// answers nothing and `docker` is a stand-in that writes down what it is asked.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';

const exec = promisify(execFile);
const root = new URL('../../../', import.meta.url).pathname;
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const PIN = /^MONGO_IMAGE='([^']+)'$/m.exec(read('deploy/scripts/lib.sh'))?.[1] ?? '';
const DIGEST = PIN.split('@')[1] ?? '';
const OTHER = `sha256:${'0'.repeat(64)}`;
const ID = `sha256:${'a'.repeat(64)}`;

const dirs: string[] = [];
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** Runs verify-prod.sh with a stand-in for docker: `digests` is what the image was published under, null an image that cannot be read; without `container` there is none. */
async function imageLine(docker: { container?: boolean; digests?: string[] | null } | null, ...options: string[]): Promise<{ line: string; failed: number; asked: string[] }> {
  const home = mkdtempSync(join(tmpdir(), 'pp-pin-'));
  dirs.push(home);
  const bin = join(home, 'bin');
  mkdirSync(bin);
  if (docker) {
    const { container = true, digests = [] } = docker;
    writeFileSync(join(home, 'digests'), (digests ?? []).map((digest) => `${digest}\n`).join(''));
    writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >>"${home}/asked"
case "$*" in
  'inspect --type container -f {{.Image}} pm-mongo') ${container ? `echo ${ID}` : 'exit 1'} ;;
  'image inspect -f {{range .RepoDigests}}{{println .}}{{end}} ${ID}') ${digests === null ? 'exit 1' : `cat "${home}/digests"; echo`} ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  }
  const env = { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: home, TMPDIR: home };
  const { stdout } = await exec('bash', [join(root, 'deploy/scripts/verify-prod.sh'), '--base-url', 'https://localhost:1', ...options], { env }).catch((error: { stdout: string }) => error);
  const lines = stdout.split('\n').filter((text) => / 7 database image: /.test(text));
  expect(lines, stdout).toHaveLength(1);
  const asked = existsSync(join(home, 'asked')) ? readFileSync(join(home, 'asked'), 'utf8').trim().split('\n') : [];
  return { line: lines[0] as string, failed: Number(/, (\d+) failed,/.exec(stdout)?.[1]), asked };
}

describe('SEC-510: images are pinned by digest', () => {
  it('P14-AC-06 [unit] SEC-510, OPS-690 (7): verify-prod.sh passes when the digest pinned in lib.sh is among the published digests of the image the database container was made from, and fails, saying what was found and what was expected, when the image is another one under any tag, has no published digest or cannot be read', async () => {
    expect(PIN).toMatch(/^mongo:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
    const good = await imageLine({ digests: [`mongo@${DIGEST}`] });
    expect(good.line).toBe(`PASS    7 database image: pm-mongo has the pinned image, ${PIN}`);
    expect((await imageLine({ digests: [`mirror.example.org/mongo@${OTHER}`, `mongo@${DIGEST}`] })).line).toBe(good.line);

    const other = await imageLine({ digests: [`mongo@${OTHER}`] });
    expect(other.line).toBe(`FAIL    7 database image: pm-mongo has another image than the pinned one: found mongo@${OTHER}, expected ${PIN}. If the database was upgraded on purpose, change MONGO_IMAGE in deploy/scripts/lib.sh and compose.dev.yaml`);
    const longer = await imageLine({ digests: [`mongo@${DIGEST}0`] });
    expect(longer.line).toMatch(/^FAIL {4}7 database image: pm-mongo has another image/); // the whole digest, not its beginning
    const unpublished = await imageLine({ digests: [] });
    expect(unpublished.line).toBe(`FAIL    7 database image: the image of pm-mongo has no published digest; expected ${PIN}`);
    const unreadable = await imageLine({ digests: null });
    expect(unreadable.line).toBe('FAIL    7 database image: the image of pm-mongo could not be read, so its digest is not known');
    // each is a failure of the run, counted beside those of the address that answers nothing
    for (const bad of [other, longer, unpublished, unreadable]) expect(bad.failed, bad.line).toBe(good.failed + 1);
  });

  it('OWN-D179-AC-01 [unit] the image line is "not run" without Docker, without the container and with --external-only, and Docker is asked for the image only, never for the whole container, whose description holds its environment', async () => {
    expect((await imageLine(null)).line).toMatch(/^NOT RUN 7 database image: not run \(docker is not usable by .+, or pm-mongo does not exist\)$/);
    expect((await imageLine({ container: false })).line).toMatch(/^NOT RUN 7 database image: not run \(docker is not usable/);
    const external = await imageLine({ digests: [`mongo@${DIGEST}`] }, '--external-only');
    expect([external.line, external.asked]).toEqual(['NOT RUN 7 database image: not run (--external-only)', []]);
    const { asked } = await imageLine({ digests: [`mongo@${DIGEST}`] });
    for (const call of asked.filter((entry) => /\binspect\b/.test(entry))) expect(call).toMatch(/ -f \{\{/);
    for (const call of asked) expect(call).toMatch(/^(?:image )?inspect |^port pm-mongo$/); // reads only
  });

  it('OWN-D179-AC-02 [unit] SEC-510, SEC-511: every image the repository names is the one pin, with tag and digest: the development databases, the restore drill and the check of production; there is no application image (OWN-D3), so there are no image layers that could hold an env file', () => {
    const composed = [...read('compose.dev.yaml').matchAll(/^\s*image:\s*(\S+)/gm)].map((match) => match[1]);
    expect(composed.length).toBeGreaterThan(0);
    for (const image of composed) expect(image).toBe(PIN);
    expect(read('deploy/backup/restore-drill.sh')).toMatch(/^DRILL_IMAGE="\$MONGO_IMAGE"$/m);

    const files = (readdirSync(join(root, 'deploy'), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && /\.(?:sh|mjs)$/.test(entry.name)).map((entry) => join(entry.parentPath, entry.name).slice(root.length));
    expect(files).toContain('deploy/scripts/lib.sh');
    const named = files.flatMap((file) => [...read(file).matchAll(/\bmongo:\d[^\s'"`]*/g)].map((match) => `${file} ${match[0]}`));
    expect(named).toEqual([`deploy/scripts/lib.sh ${PIN}`]);
    for (const file of files) expect(read(file), file).not.toMatch(/\bdocker\s+(?:build|buildx|commit|import|load)\b/);

    const skipped = new Set(['node_modules', '.git', 'dist', 'test-results']);
    const recipes: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) { if (!skipped.has(entry.name)) walk(join(dir, entry.name)); }
        else if (/^(?:Dockerfile|Containerfile)|\.dockerfile$/i.test(entry.name)) recipes.push(join(dir, entry.name));
      }
    };
    walk(root);
    expect(recipes).toEqual([]);
  });
});
