import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENV_VARS, EnvValidationError, TOOLING_ONLY_VARS, loadEnv } from '../../src/config/env.ts';

const root = new URL('../../../../', import.meta.url).pathname;
const names = ENV_VARS.map((v) => v.name);

function good(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: 'test',
    PP_PUBLIC_BASE_URL: 'http://127.0.0.1:3100',
    PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=rs0',
    PP_SESSION_SECRET: 'a'.repeat(48),
    ...extra,
  };
}

const production = (extra: Record<string, string | undefined> = {}) =>
  good({
    NODE_ENV: 'production',
    PP_PUBLIC_BASE_URL: 'https://plan.internal.test',
    PP_MONGODB_USERNAME: 'app_user',
    PP_MONGODB_PASSWORD: 'db-password-for-tests-only',
    PP_APP_PASSWORD: 'a-long-enough-password',
    PP_TRUSTED_PROXY: '10.0.0.2',
    ...extra,
  });

function problemsOf(source: Record<string, string | undefined>, reader?: (path: string) => string): { name: string; message: string }[] {
  try {
    loadEnv(source, reader);
  } catch (error) {
    if (error instanceof EnvValidationError) return [...error.problems];
    throw error;
  }
  return [];
}

describe('environment parity', () => {
  it('P00-AC-01 [unit] .env.example, env.ts and the OPS-004 table list identical variables, each with a fake value and a comment', () => {
    const example = readFileSync(`${root}.env.example`, 'utf8').split('\n');
    const exampleNames = example.map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1]).filter((n): n is string => Boolean(n));
    expect(exampleNames).toEqual(names);
    // every variable: a non-empty fake value and a one-line comment directly above it (OPS-005)
    ENV_VARS.forEach((spec) => {
      const index = example.findIndex((l) => l.startsWith(`${spec.name}=`));
      expect(example[index]).toBe(`${spec.name}=${spec.example}`);
      expect(spec.example.length, spec.name).toBeGreaterThan(0);
      expect(example[index - 1], `comment above ${spec.name}`).toMatch(/^# \S/);
      // a fake value must never look like a real token (SEC-651, SEC-200)
      expect(spec.example).not.toMatch(/pp_[A-Za-z0-9_-]{32,}/);
    });
    // no other PP_ variable is read anywhere in the api source (the two tooling variables are read by scripts only)
    const read = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(`${dir}/${entry.name}`);
        else if (entry.name.endsWith('.ts') && entry.name !== 'env.ts') {
          for (const m of readFileSync(`${dir}/${entry.name}`, 'utf8').matchAll(/\b(PP_[A-Z0-9_]+|NODE_ENV)\b/g)) if (m[1]) read.add(m[1]);
        }
      }
    };
    walk(`${root}apps/api/src`);
    for (const name of read) expect(names, `${name} is read outside env.ts but not listed`).toContain(name);
    expect(TOOLING_ONLY_VARS.every((n) => names.includes(n))).toBe(true);
    // Compose files read no variable of their own (OPS-005)
    expect(readFileSync(`${root}compose.dev.yaml`, 'utf8')).not.toMatch(/\$\{/);
  });
});

describe('startup validation', () => {
  it('P00-AC-02 [unit] a missing or invalid variable exits non-zero naming it; _FILE is read and trimmed; both set is an error; production constraints hold', () => {
    // missing and invalid variables are named, values never appear
    const secret = 'super-secret-value-never-in-messages';
    const missing = problemsOf({});
    expect(missing.map((p) => p.name).sort()).toEqual(['NODE_ENV', 'PP_MONGODB_URI', 'PP_PUBLIC_BASE_URL', 'PP_SESSION_SECRET']);
    expect(problemsOf(good({ NODE_ENV: 'staging' })).map((p) => p.name)).toEqual(['NODE_ENV']);
    expect(problemsOf(good({ PP_PORT: 'abc' })).map((p) => p.name)).toEqual(['PP_PORT']);
    expect(problemsOf(good({ PP_LOG_LEVEL: 'loud' })).map((p) => p.name)).toEqual(['PP_LOG_LEVEL']);
    expect(problemsOf(good({ PP_PUBLIC_BASE_URL: 'not a url' })).map((p) => p.name)).toEqual(['PP_PUBLIC_BASE_URL']);
    const leaked = problemsOf(good({ PP_PORT: secret }));
    expect(JSON.stringify(leaked)).not.toContain(secret);

    // <NAME>_FILE is read and trimmed (OPS-002)
    const files: Record<string, string> = { '/run/secrets/session': '  file-secret-with-more-than-thirty-two-bytes  \n' };
    const env = loadEnv(good({ PP_SESSION_SECRET: undefined, PP_SESSION_SECRET_FILE: '/run/secrets/session' }), (path) => files[path] ?? (() => { throw new Error('no file'); })());
    expect(env.sessionSecret).toBe('file-secret-with-more-than-thirty-two-bytes');
    // both set is an error naming the variable; an unreadable file names the _FILE variable
    expect(problemsOf(good({ PP_SESSION_SECRET_FILE: '/run/secrets/session' }), (p) => files[p] ?? '').map((p) => p.name)).toEqual(['PP_SESSION_SECRET']);
    expect(problemsOf(good({ PP_SESSION_SECRET: undefined, PP_SESSION_SECRET_FILE: '/nope' }), () => { throw new Error('missing'); }).map((p) => p.name)).toContain('PP_SESSION_SECRET_FILE');
    // a variable that is not a secret has no _FILE form
    expect(loadEnv(good({ PP_PORT_FILE: '/x' })).port).toBe(3000);

    // production constraints (OPS-005, REL-113)
    expect(problemsOf(production())).toEqual([]);
    const cases: [string, Record<string, string | undefined>][] = [
      ['PP_PUBLIC_BASE_URL', { PP_PUBLIC_BASE_URL: 'http://plan.internal.test' }],
      ['PP_SESSION_SECRET', { PP_SESSION_SECRET: 'too-short' }],
      ['PP_APP_PASSWORD', { PP_APP_PASSWORD: 'short-pw' }],
      ['PP_APP_PASSWORD', { PP_APP_PASSWORD: undefined }],
      ['PP_API_TOKEN', { PP_API_TOKEN: 'pp_tooshort' }],
      ['PP_API_TOKEN', { PP_API_TOKEN: 'change-me-fake-token' }],
      ['PP_MONGODB_USERNAME', { PP_MONGODB_USERNAME: undefined }],
      ['PP_MONGODB_PASSWORD', { PP_MONGODB_PASSWORD: 'change-me-fake-db-password' }],
      ['PP_TRUSTED_PROXY', { PP_TRUSTED_PROXY: undefined }],
      ['PP_DEV_PASSWORD_OWNER', { PP_DEV_PASSWORD_OWNER: 'anything-at-all-here' }],
    ];
    for (const [name, extra] of cases) expect(problemsOf(production(extra)).map((p) => p.name), JSON.stringify(Object.keys(extra))).toContain(name);
    // an unset or empty token is allowed in production: token access is then off
    expect(loadEnv(production({ PP_API_TOKEN: '' })).apiToken).toBeNull();
    // a well-formed token is accepted
    expect(loadEnv(production({ PP_API_TOKEN: `pp_${'x'.repeat(43)}` })).apiToken).toBe(`pp_${'x'.repeat(43)}`);
    // the same checks outside production warn and do not throw
    const dev = loadEnv(good({ NODE_ENV: 'development', PP_APP_PASSWORD: 'short', PP_API_TOKEN: 'bad', PP_SESSION_SECRET: 'short' }));
    expect(dev.warnings.map((w) => w.name).sort()).toEqual(['PP_API_TOKEN', 'PP_APP_PASSWORD', 'PP_SESSION_SECRET']);
    // PP_TEST_NOW is honoured only when NODE_ENV=test
    expect(loadEnv(good({ PP_TEST_NOW: '2026-12-04T09:00:00Z' })).testNow?.toISOString()).toBe('2026-12-04T09:00:00.000Z');
    expect(loadEnv(good({ NODE_ENV: 'development', PP_TEST_NOW: '2026-12-04T09:00:00Z' })).testNow).toBeNull();

    // the process itself: exits non-zero, names the variable, never prints the value
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'apps/api/src/server.ts'], {
      cwd: root,
      env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test', PP_PUBLIC_BASE_URL: 'http://127.0.0.1:1', PP_MONGODB_URI: 'mongodb://127.0.0.1:1', PP_SESSION_SECRET: secret, PP_PORT: 'not-a-port' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('PP_PORT');
    expect(run.stderr + run.stdout).not.toContain(secret);
  });
});
