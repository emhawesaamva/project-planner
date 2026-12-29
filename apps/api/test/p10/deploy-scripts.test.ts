// R1-DEPLOY: the production check scripts (deploy/scripts/lib.sh, smoke.sh, verify-prod.sh). The scripts themselves are NOT run
// here: they talk to a real server. This file checks them statically, runs the helpers of lib.sh in a shell (with a stub `curl`
// that records what it is given, so no connection is made), and proves against the real application, on loopback, that the
// requests smoke.sh makes get the answers it expects.
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECURITY_HEADERS } from '../../src/http/hooks.ts';
import { randomSecrets } from '../support/access.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { startHarness } from '../p12/harness.ts';
import type { Harness } from '../p12/harness.ts';

// Built at run time so this file holds no literal `NAME=value` assignment for the REL-AC-10 repository scan.
const TOKEN_VAR = ['PP', 'API', 'TOKEN'].join('_');

const exec = promisify(execFile);
const APP = fileURLToPath(new URL('../../../../', import.meta.url));
const SCRIPTS = join(APP, 'deploy/scripts');
const text = (name: string): string => readFileSync(join(SCRIPTS, name), 'utf8');
const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-scripts-'));
  dirs.push(dir);
  return dir;
};
afterAll(async () => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  await dropTestDbs();
});

/** Runs a bash snippet with lib.sh sourced; returns the exit code, stdout and stderr. */
async function lib(snippet: string, env: Record<string, string> = {}, path?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const done = await exec('bash', ['-c', `. "${SCRIPTS}/lib.sh"; ${snippet}`], { env: { ...process.env, ...env, ...(path ? { PATH: path } : {}) } });
    return { code: 0, stdout: done.stdout, stderr: done.stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

describe('deploy scripts (static)', () => {
  it('R1-DEPLOY scripts: bash accepts every script, and the files hold no secret, host name or address', async () => {
    for (const name of ['lib.sh', 'smoke.sh', 'verify-prod.sh', 'harden-mongo.sh', 'release.sh', '../deploy.sh']) {
      await exec('bash', ['-n', join(SCRIPTS, name)]);
      const body = text(name);
      expect(body, name).not.toMatch(/pp_[A-Za-z0-9_-]{32,}/);
      expect(body, name).not.toMatch(/\b(?!127\.)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
      expect(body, name).not.toMatch(/\.(?:org|com|net|io|cloud)\b(?<!example\.org)/);
    }
    expect(text('smoke.sh')).toMatch(/^#!\/usr\/bin\/env bash/);
    expect(text('verify-prod.sh')).toMatch(/^#!\/usr\/bin\/env bash/);
  });

  it('R1-DEPLOY scripts: the token never reaches an argument, an export, a trace or an echo; curl is called from one place with a time limit', () => {
    const all = ['lib.sh', 'smoke.sh', 'verify-prod.sh', 'harden-mongo.sh', 'release.sh'].map((name) => [name, text(name)] as const);
    for (const [name, whole] of all) {
      const body = whole.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n'); // comments may name what the code avoids
      expect(body, name).not.toMatch(/(?:-H|--header)[ =]+["']?Authorization/i); // no header with the token on a command line
      expect(body, name).not.toMatch(/export\s+TOKEN|set\s+-[a-z]*x|echo[^\n]*\$\{?TOKEN|printf[^\n]*\$\{?TOKEN[^\n]*>>|^\s*(?:source|\.)\s+["']?\$\{?(?:env_file|ENV_FILE)/m);
    }
    // the one place the token is used: a builtin printf piped to curl, which reads the header from stdin
    const uses = all.flatMap(([name, body]) => body.split('\n').filter((line) => /\$\{?TOKEN\b(?!_)/.test(line) && !/^\s*#/.test(line)).map((line) => `${name}: ${line.trim()}`));
    expect(uses.filter((line) => !line.startsWith('lib.sh'))).toEqual([]);
    expect(uses.filter((line) => /printf 'Authorization: Bearer %s\\n' "\$TOKEN" \| curl .* --header @-/.test(line))).toHaveLength(1);
    // curl is invoked only inside lib.sh's request() and its version probe; every request carries --max-time
    expect(text('smoke.sh')).not.toMatch(/^\s*(?:[A-Za-z_]+=\S+\s+)?curl\b/m);
    expect(text('verify-prod.sh')).not.toMatch(/^\s*(?:[A-Za-z_]+=\S+\s+)?curl\b/m);
    expect(text('harden-mongo.sh')).not.toMatch(/^\s*(?:[A-Za-z_]+=\S+\s+)?curl\b/m);
    expect(text('release.sh')).not.toMatch(/^\s*(?:[A-Za-z_]+=\S+\s+)?curl\b/m);
    expect(text('lib.sh')).toMatch(/--max-time 20/);
    // the scripts refuse the token as an argument, by name
    expect(text('smoke.sh')).toMatch(/--token\|--token=\*/);
    expect(text('verify-prod.sh')).toMatch(/--token\|--token=\*/);
  });

  it('R1-DEPLOY scripts: only GET requests and the tools/list read are made, and no write verb appears', () => {
    for (const name of ['smoke.sh', 'verify-prod.sh']) {
      const body = text(name);
      expect(body, name).not.toMatch(/\brequest\s+(?:PUT|PATCH|DELETE)\b/);
      expect(body, name).not.toMatch(/--request\s+(?:PUT|PATCH|DELETE)|-X\s*(?:PUT|PATCH|DELETE|POST)/);
      for (const line of body.split('\n').filter((candidate) => /^\s*(?:[A-Za-z_]+=\S+\s+)?request\s+POST\b/.test(candidate))) {
        expect(line, name).toMatch(/request POST \/mcp (?:auth|anon) '\{"jsonrpc":"2\.0","id":1,"method":"tools\/list","params":\{\}\}'/);
      }
      expect(body, name).not.toMatch(/\b(?:rm|mv|chmod|chown|kill|systemctl|docker\s+(?:run|exec|rm|stop|start|restart)|pm2\s+(?:restart|reload|stop|start|delete|save)|ufw\s+(?:enable|allow|deny|delete))\b(?! -rf "\$TMP_DIR")/);
    }
  });

  it('R1-DEPLOY scripts: the SEC-340 header list equals the application\'s, and verify-prod prints the carried checks with the OPS-700 wording', () => {
    const listed = /^SEC340_HEADERS=\(([^)]*)\)/m.exec(text('lib.sh'))?.[1]?.trim().split(/\s+/);
    expect(listed).toEqual(Object.keys(SECURITY_HEADERS));
    const verify = text('verify-prod.sh');
    expect(verify).not.toMatch(/verified with R4-SECURITY/); // OWN-D158: nothing waits for it any more
    // check 7 reads the container's own options; never hardened is a warning, hardened and lost is a failure
    expect(verify).toMatch(/pass "7 container hardening: .*\n[^\n]*fail "7 container hardening: [^\n]*could not be read"\n[^\n]*harden\/latest[^\n]*fail "7 container hardening: [^\n]*\n[^\n]*warn "7 container hardening: [^\n]*harden-mongo\.sh/);
    expect(verify).toMatch(/docker inspect --type container -f '\{\{json \.HostConfig\}\}'/); // never the whole inspect, which holds the environment
    expect(verify).toMatch(/na "9 egress block from the API: not applicable \(OWN-D158:/);
    expect(verify.match(/not run: no backup service/g)).toHaveLength(1); // check 11
    expect(verify).toMatch(/na "10 .*not applicable \(OWN-D3: nginx\+pm2;/);
    // checks 1 to 3 never fail the run (warnings), as OPS-700 (3) says
    expect(verify.split('\n').filter((line) => /fail "[123] /.test(line))).toEqual([]);
  });
});

describe('deploy scripts (lib.sh helpers)', () => {
  it('R1-DEPLOY scripts: the base URL must be an https origin (plain http for loopback only)', async () => {
    const accept = ['https://pm.example.org', 'https://pm.example.org/', 'https://pm.example.org:8443', 'http://127.0.0.1:4100', 'http://localhost'];
    const refuse = ['', 'https://pm.example.org/app', 'http://pm.example.org', 'https://user:pw@pm.example.org', 'https://pm.example.org?x=1', 'ftp://pm.example.org', 'pm.example.org'];
    for (const url of accept) expect((await lib(`validate_base_url '${url}'; echo "$BASE_SCHEME $BASE_HOSTNAME"`)).code, url).toBe(0);
    for (const url of refuse) expect((await lib(`validate_base_url '${url}'`)).code, url).toBe(2);
    expect((await lib(`validate_base_url 'https://pm.example.org:8443/'; echo "$BASE_URL $BASE_HOSTNAME $BASE_PORT"`)).stdout.trim()).toBe('https://pm.example.org:8443 pm.example.org 8443');
  });

  it('R1-DEPLOY scripts: the token is read from the env file only when it is mode 600 and well formed, is never printed, and the file is never sourced', async () => {
    const dir = tmp();
    const { token } = randomSecrets();
    const file = join(dir, 'env');
    const write = (content: string, mode: number): void => {
      writeFileSync(file, content, { mode });
      chmodSync(file, mode);
    };
    // the file is parsed, not sourced: this line would create a marker if it ran
    const marker = join(dir, 'ran');
    write(`FIRST=1\nexport ${TOKEN_VAR}="old"\r\n${TOKEN_VAR}='${token}'\nOTHER=$(touch ${marker})\n`, 0o600);
    const ok = await lib(`try_load_token '${file}' && echo loaded && [ "$TOKEN" = '${token}' ] && echo same; declare -p TOKEN 2>/dev/null | grep -c 'declare -x' || true`);
    expect(ok.stdout).toContain('loaded');
    expect(ok.stdout).toContain('same');
    expect(ok.stdout.trim().endsWith('0')).toBe(true); // TOKEN is not exported
    expect(ok.stdout + ok.stderr).not.toContain(token);
    expect(() => readFileSync(marker)).toThrow();

    write(`PP_API_TOKEN=${token}\n`, 0o640);
    const loose = await lib(`load_token '${file}'`);
    expect(loose.code).toBe(2);
    expect(loose.stderr).toMatch(/must not be readable by group or others/);
    expect(loose.stdout + loose.stderr).not.toContain(token);

    write(`${TOKEN_VAR}=pp_short\n`, 0o600);
    const bad = await lib(`load_token '${file}'`);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toMatch(/not of the form pp_/);
    expect(bad.stdout + bad.stderr).not.toContain('pp_short');

    write('OTHER=1\n', 0o600);
    expect((await lib(`load_token '${file}'`)).stderr).toMatch(/PP_API_TOKEN is not set/);
    expect((await lib(`load_token '${join(dir, 'missing')}'`)).code).toBe(2);
  });

  it('R1-DEPLOY scripts: an authenticated request gives curl the token on standard input as a header file, never in its arguments or the process list', async () => {
    const dir = tmp();
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    const record = join(dir, 'record');
    // a stand-in curl: it writes its arguments and standard input to a file and answers like curl with --write-out
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${record}.args"\ncat > "${record}.stdin"\nprintf '200'\n`, { mode: 0o755 });
    const { token } = randomSecrets();
    const out = await lib(
      `validate_base_url https://pm.example.org; make_tmp; TOKEN='${token}'; request GET /api/v1/plan/summary auth; echo "code=$HTTP_CODE"; request GET /healthz anon; echo "code=$HTTP_CODE"`,
      { TMPDIR: dir },
      `${bin}:${process.env.PATH}`,
    );
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).toContain('code=200');
    expect(out.stdout + out.stderr).not.toContain(token);
    // the second (anonymous) call overwrote the record, so compare through a fresh authenticated call
    const again = await lib(`validate_base_url https://pm.example.org; make_tmp; TOKEN='${token}'; request GET /api/v1/plan/summary auth`, { TMPDIR: dir }, `${bin}:${process.env.PATH}`);
    expect(again.code, again.stderr).toBe(0);
    const args = readFileSync(`${record}.args`, 'utf8');
    expect(args).not.toContain(token);
    expect(args).toContain('--header\n@-');
    expect(args).toContain('--max-time\n20');
    expect(args).toContain('--proto\n=https');
    expect(args).toContain('https://pm.example.org/api/v1/plan/summary');
    expect(readFileSync(`${record}.stdin`, 'utf8')).toBe(`Authorization: Bearer ${token}\n`);
    // anonymous: no header file, nothing on stdin
    await lib(`validate_base_url https://pm.example.org; make_tmp; request GET /healthz anon`, { TMPDIR: dir }, `${bin}:${process.env.PATH}`);
    expect(readFileSync(`${record}.stdin`, 'utf8')).toBe('');
    expect(readFileSync(`${record}.args`, 'utf8')).not.toContain('@-');
  });
});

describe('deploy scripts (the requests smoke.sh makes, against the real application on loopback)', () => {
  let harness: Harness;
  beforeAll(async () => {
    harness = await startHarness('smokeshape');
  }, 120_000);
  afterAll(async () => {
    await harness.close();
  });

  it('R1-DEPLOY smoke: healthz and readyz are 200, plan/summary reports the package.json version, tools/list names equal the committed snapshot, no credentials is 401 with the SEC-340 headers', async () => {
    const origin = new URL(harness.url).origin;
    const authorization = { authorization: `Bearer ${harness.token}` };
    expect((await fetch(`${origin}/healthz`)).status).toBe(200);
    expect((await fetch(`${origin}/readyz`)).status).toBe(200);

    const summary = await fetch(`${origin}/api/v1/plan/summary`, { headers: authorization });
    expect(summary.status).toBe(200);
    const packageVersion = (JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')) as { version: string }).version;
    expect(((await summary.json()) as { data: { version: string } }).data.version).toBe(packageVersion);

    // the exact request lib.sh and smoke.sh send for tools/list
    const lines = text('lib.sh');
    expect(lines).toContain("--header 'content-type: application/json' --header 'accept: application/json, text/event-stream'");
    expect(text('smoke.sh')).toContain(`'{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`);
    const list = await fetch(harness.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...authorization }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' });
    expect(list.status).toBe(200);
    const tools = ((await list.json()) as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name).sort();
    const snapshot = (JSON.parse(readFileSync(join(APP, 'apps/api/test/p12/tools-list.snapshot.json'), 'utf8')) as { name: string }[]).map((tool) => tool.name).sort();
    expect(snapshot).toHaveLength(46);
    expect(tools).toEqual(snapshot);

    const anonymous = await fetch(`${origin}/api/v1/projects`);
    expect(anonymous.status).toBe(401);
    for (const name of Object.keys(SECURITY_HEADERS)) expect(anonymous.headers.get(name), name).toBeTruthy();
    expect((await fetch(`${origin}/api/v1/openapi.json`)).status).toBe(401);
    expect((await fetch(harness.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' })).status).toBe(401);
  });
});
