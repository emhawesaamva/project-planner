import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { EnvValidationError, loadEnv } from '../../src/config/env.ts';
import { scanText } from '@pp/schema';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { BASE_TEST_OPERATIONS, ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';
import { ORIGIN, csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';
import { randomBytes } from 'node:crypto';

afterAll(dropTestDbs);

const ROOT = new URL('../../../../', import.meta.url).pathname;

const productionBase = {
  NODE_ENV: 'production',
  PP_PUBLIC_BASE_URL: 'https://plan.internal.test',
  PP_MONGODB_URI: 'mongodb://127.0.0.1:27017/?replicaSet=rs0',
  PP_MONGODB_USERNAME: 'app_user',
  PP_MONGODB_PASSWORD: 'db-password-for-tests-only',
  PP_SESSION_SECRET: 'a'.repeat(48),
  PP_TRUSTED_PROXY: '10.0.0.2',
};

function problems(source: Record<string, string | undefined>, reader?: (path: string) => string): { name: string; message: string }[] {
  try {
    loadEnv(source, reader);
  } catch (error) {
    if (error instanceof EnvValidationError) return [...error.problems];
    throw error;
  }
  return [];
}

describe('startup checks', () => {
  it('REL-AC-09 [unit] production start is refused with the variable named and its value never printed: password unset or 11 characters, token of 31 or 40 characters without the prefix; valid values start; the _FILE form is read and trimmed', () => {
    const goodToken = `pp_${'T'.repeat(32)}`;
    const refused: [string, Record<string, string | undefined>, string][] = [
      ['password unset', { ...productionBase }, 'PP_APP_PASSWORD'],
      ['password of 11 characters', { ...productionBase, PP_APP_PASSWORD: 'p'.repeat(11) }, 'PP_APP_PASSWORD'],
      ['token with 31 characters after pp_', { ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_API_TOKEN: `pp_${'T'.repeat(31)}` }, 'PP_API_TOKEN'],
      ['40 characters without the prefix', { ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_API_TOKEN: 'T'.repeat(40) }, 'PP_API_TOKEN'],
      ['token with a character outside the set', { ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_API_TOKEN: `pp_${'T'.repeat(31)}+` }, 'PP_API_TOKEN'],
    ];
    for (const [label, source, name] of refused) {
      const found = problems(source);
      expect(found.map((p) => p.name), label).toContain(name);
      const printed = JSON.stringify(found);
      for (const value of [source.PP_APP_PASSWORD, source.PP_API_TOKEN]) if (value) expect(printed, label).not.toContain(value);
    }
    // a 12-character password and pp_ plus 32 characters start; an unset or empty token starts with token access off
    const ok = loadEnv({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_API_TOKEN: goodToken });
    expect([ok.appPassword, ok.apiToken]).toEqual(['p'.repeat(12), goodToken]);
    expect(loadEnv({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12) }).apiToken).toBeNull();
    expect(loadEnv({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_API_TOKEN: '' }).apiToken).toBeNull();
    // _FILE is read and trimmed; both forms at once is an error
    const files: Record<string, string> = { '/run/pw': `${'q'.repeat(12)}\n`, '/run/tok': `  ${goodToken}\n` };
    const fromFiles = loadEnv({ ...productionBase, PP_APP_PASSWORD_FILE: '/run/pw', PP_API_TOKEN_FILE: '/run/tok' }, (path) => files[path] ?? '');
    expect([fromFiles.appPassword, fromFiles.apiToken]).toEqual(['q'.repeat(12), goodToken]);
    expect(problems({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_APP_PASSWORD_FILE: '/run/pw' }, (path) => files[path] ?? '').map((p) => p.name)).toContain('PP_APP_PASSWORD');
    // outside production the same checks only warn (the development values come from .env.development)
    const development = loadEnv({ ...productionBase, NODE_ENV: 'development', PP_PUBLIC_BASE_URL: 'http://127.0.0.1:5173', PP_APP_PASSWORD: 'short', PP_API_TOKEN: 'pp_short' });
    expect(development.warnings.map((w) => w.name).sort()).toEqual(['PP_API_TOKEN', 'PP_APP_PASSWORD']);
    // the global limit is an integer from 60 to 6000 (REL-116)
    for (const bad of ['59', '6001', '3.5', 'many']) expect(problems({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_RATE_GLOBAL_PER_MIN: bad }).map((p) => p.name)).toContain('PP_RATE_GLOBAL_PER_MIN');
    expect(loadEnv({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12), PP_RATE_GLOBAL_PER_MIN: '300' }).rateGlobalPerMin).toBe(300);
    expect(loadEnv({ ...productionBase, PP_APP_PASSWORD: 'p'.repeat(12) }).rateGlobalPerMin).toBe(300);

    // the process itself exits non-zero, names the variable and prints no value
    const secret = 'z'.repeat(11);
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'apps/api/src/server.ts'], { cwd: ROOT, env: { PATH: process.env.PATH ?? '', ...productionBase, PP_APP_PASSWORD: secret }, encoding: 'utf8', timeout: 30_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('PP_APP_PASSWORD');
    expect(`${run.stderr}${run.stdout}`).not.toContain(secret);
  });

  it('REL-AC-10 [unit] no secret in the repository: the secret scan passes, .env.example placeholders fail the production check, neither value appears in logs, problem bodies, the OpenAPI document or /api/docs, and a token-shaped text or reason is refused', async () => {
    const { password, token } = randomSecrets();

    // pnpm secrets passes on the tree; a token-shaped value in a tracked file is found
    expect(spawnSync(process.execPath, ['tools/secrets.mjs'], { cwd: ROOT, encoding: 'utf8' }).status).toBe(0);
    const lib = (await import(/* @vite-ignore */ `${ROOT}tools/lib/secret-scan.mjs`)) as { scanText(text: string): string[] };
    expect(lib.scanText(`planted = ${token}`)).toContain('simple-mode-token');
    // no tracked file other than .env.example sets either variable to a literal value
    const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\0').filter(Boolean);
    const assignment = new RegExp(`PP_(?:APP_PASSWORD|API_TOKEN)=(?!\\$\\{|change-me|<|$)\\S`, 'm');
    const offenders = tracked.filter((file) => file !== '.env.example' && file !== 'apps/api/test/rel/startup.test.ts' && !/\.(png|ico|woff2?)$/.test(file) && assignment.test(readFileSync(`${ROOT}${file}`, 'utf8')));
    expect(offenders).toEqual([]);

    // the placeholders of .env.example fail the production check of REL-AC-09
    const example = Object.fromEntries(readFileSync(`${ROOT}.env.example`, 'utf8').split('\n').flatMap((line) => (/^[A-Z][A-Z0-9_]*=/.test(line) ? [[line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]] : []))) as Record<string, string>;
    const exampleProblems = problems({ ...example, NODE_ENV: 'production' });
    expect(exampleProblems.map((p) => p.name)).toEqual(expect.arrayContaining(['PP_APP_PASSWORD', 'PP_API_TOKEN']));

    // the canary: neither value in captured logs, any problem body, the OpenAPI document or the reference page
    const lines: string[] = [];
    const logStream = { write: (chunk: string) => void lines.push(chunk) } as unknown as NodeJS.WritableStream;
    const db = await migratedTestDb(await createTestDb('canary'));
    const { app, close } = await buildTestApp({ db, realAccess: true, logStream, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, ...ITEM_TEST_OPERATIONS], entities: testEntities, env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token, PP_LOG_LEVEL: 'trace' } });
    const bodies: string[] = [];
    const seen = async (promise: PromiseLike<LightMyRequestResponse>) => {
      const response = await promise;
      bodies.push(response.body, JSON.stringify(response.headers).replace(/set-cookie[^,]*/i, ''));
      return response;
    };
    try {
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie);
      await seen(app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: `${password}x` } }));
      await seen(app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password, surplus: 1 } }));
      await seen(app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { origin: ORIGIN }, payload: { password: 7 } }));
      await seen(app.inject({ method: 'GET', url: '/api/v1/version', headers: { authorization: `Bearer ${token}` } }));
      await seen(app.inject({ method: 'GET', url: '/api/v1/version', headers: { authorization: `Bearer ${token}x` } }));
      await seen(app.inject({ method: 'GET', url: `/api/v1/version?token=${token}` }));
      await seen(app.inject({ method: 'GET', url: '/api/v1/version' }));
      await seen(app.inject({ method: 'GET', url: '/api/v1/system/fail', headers: { authorization: `Bearer ${token}` } }));
      await seen(app.inject({ method: 'POST', url: '/api/v1/test/changes', headers: { authorization: `Bearer ${token}` }, payload: { operations: [{ op: 'create', entity: 'testItems', data: { title: 'x' } }] } }));
      const openapi = await seen(app.inject({ method: 'GET', url: '/api/v1/openapi.json', headers: { cookie } }));
      const docs = await seen(app.inject({ method: 'GET', url: '/api/docs/', headers: { cookie, accept: 'text/html' } }));
      expect(openapi.statusCode).toBe(200);
      expect(docs.statusCode).toBe(200);

      // a token-shaped text field or reason is refused by the content guard, naming the field and never the value
      const shaped = `note ${token}`;
      const inReason = await seen(app.inject({ method: 'POST', url: '/api/v1/test/changes', headers: { authorization: `Bearer ${token}` }, payload: { reason: shaped, operations: [{ op: 'create', entity: 'testItems', data: { title: 'x' } }] } }));
      expect([inReason.statusCode, inReason.json().code, inReason.json().errors[0].path]).toEqual([422, 'sensitive_content', '/reason']);
      const inField = await seen(app.inject({ method: 'POST', url: '/api/v1/test/items', headers: writeHeaders(cookie, csrf), payload: { title: 'x', note: shaped } }));
      expect([inField.statusCode, inField.json().code]).toEqual([422, 'sensitive_content']);
      expect(await db.collection('testItems').countDocuments()).toBe(0);
      expect(await db.collection('changeSets').countDocuments()).toBe(0);
    } finally {
      await close();
    }
    const everything = `${lines.join('')}\n${bodies.join('\n')}`;
    expect(lines.length).toBeGreaterThan(10); // the capture is real: trace level logs every request
    expect(everything).not.toContain(password);
    expect(everything).not.toContain(token);

    // the guard itself: NFKC and zero-width normalisation, and database names are not tokens
    const shapedValue = `pp_${randomBytes(32).toString('base64url')}`;
    const isToken = (text: string): boolean => scanText(text).some((finding) => finding.rule === 'pp_token' && finding.severity === 'reject');
    expect(isToken(shapedValue)).toBe(true);
    expect(isToken(`${shapedValue.slice(0, 20)}${String.fromCharCode(0x200b)}${shapedValue.slice(20)}`)).toBe(true);
    expect(isToken(shapedValue.replace('pp', 'ｐｐ'))).toBe(true);
    expect(isToken('pp_test_abc123_0 and pp_dev')).toBe(false);
    expect(isToken(`pp_${'a'.repeat(31)}`)).toBe(false);
    // the shared scanText (SEC-423) finds the token and its span removes the whole value and nothing else
    const sentence = `see ${shapedValue} for access`;
    const [finding] = scanText(sentence);
    expect([finding?.rule, finding?.severity]).toEqual(['pp_token', 'reject']);
    expect(sentence.slice(0, finding?.originalStart) + sentence.slice(finding?.originalEnd)).toBe('see  for access');
  });
});
