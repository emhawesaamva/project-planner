import { readFileSync } from 'node:fs';
import type { InjectOptions } from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { n, text } from '@pp/schema';
import { PROBLEM_CATALOGUE } from '../../src/problem/catalogue.ts';
import type { ProblemCode } from '../../src/problem/catalogue.ts';
import { DomainError, toProblem, zodIssuesToErrors } from '../../src/problem/problem.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { BASE_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);
/** The expected catalogue: code, status, title. */
function specCatalogue(): Record<string, { status: number; title: string }> {
  return (JSON.parse(readFileSync(new URL('./problem-catalogue.expected.json', import.meta.url), 'utf8')) as { catalogue: Record<string, { status: number; title: string }> }).catalogue;
}

const json = { 'content-type': 'application/json' };

describe('problem documents', () => {
  it('P01-AC-05 [api] each code of the API-061 catalogue is produced by a test or unit case; no stack trace; an unknown query parameter is 422 validation; Zod issue codes match the recorded spellings', async () => {
    // the committed catalogue is the specification's table
    expect(PROBLEM_CATALOGUE).toEqual(specCatalogue());

    const { app, close } = await buildTestApp({ operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS] });
    try {
      const produced = new Set<string>();
      const probe = async (code: ProblemCode, request: InjectOptions, extra?: (body: Record<string, unknown>, headers: Record<string, unknown>) => void) => {
        const response = await app.inject(request);
        const body = response.json() as Record<string, unknown>;
        expect(response.headers['content-type'], code).toContain('application/problem+json');
        expect(body, code).toMatchObject({ code, status: PROBLEM_CATALOGUE[code].status, title: PROBLEM_CATALOGUE[code].title, type: code === 'internal' ? 'about:blank' : `urn:pp:problem:${code}` });
        expect(response.statusCode).toBe(PROBLEM_CATALOGUE[code].status);
        expect(body.requestId).toBe(response.headers['x-request-id']);
        expect(typeof body.instance).toBe('string');
        expect(JSON.stringify(body)).not.toMatch(/\bstack\b|node_modules|\.ts:\d+|at async /);
        extra?.(body, response.headers);
        produced.add(code);
      };

      // produced over HTTP
      await probe('bad_request', { method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, ...json }, payload: '{"message":' });
      await probe('bad_request', { method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, ...json }, payload: '' });
      await probe('unauthenticated', { method: 'GET', url: '/api/v1/version' });
      await probe('forbidden', { method: 'GET', url: '/api/v1/version', headers: { ...AS_OWNER, host: 'evil.example' } }, (body) => {
        expect((body.errors as { code: string }[])[0]?.code).toBe('host_not_allowed');
      });
      await probe('not_found', { method: 'GET', url: '/api/v1/no/such/path', headers: AS_OWNER });
      await probe('method_not_allowed', { method: 'DELETE', url: '/api/v1/version', headers: AS_OWNER }, (_body, headers) => {
        expect(headers.allow).toBe('GET');
      });
      await probe('not_acceptable', { method: 'GET', url: '/api/v1/version', headers: { ...AS_OWNER, accept: 'text/html' } });
      await probe('unsupported_media_type', { method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, 'content-type': 'text/plain' }, payload: 'x' });
      await probe('payload_too_large', { method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, ...json }, payload: JSON.stringify({ message: 'a'.repeat(1_100_000) }) });
      await probe('uri_too_long', { method: 'GET', url: `/api/v1/version?x=${'a'.repeat(9000)}`, headers: AS_OWNER });
      await probe('validation', { method: 'POST', url: '/api/v1/test/echo', headers: { ...AS_OWNER, ...json }, payload: JSON.stringify({ message: 'x', extra: 1, count: 1.5 }) }, (body) => {
        const errors = body.errors as { source: string; path: string; code: string }[];
        expect(errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ source: 'body', path: '/message', code: 'too_small' }),
            expect.objectContaining({ source: 'body', path: '/count', code: 'invalid_type' }),
            expect.objectContaining({ source: 'body', path: '/extra', code: 'unrecognized_keys' }),
          ]),
        );
      });
      // an unknown query parameter is 422 validation, source query, code unknown_parameter, naming it (API-063)
      await probe('validation', { method: 'GET', url: '/api/v1/version?colour=blue', headers: AS_OWNER }, (body) => {
        expect(body.errors).toEqual([expect.objectContaining({ source: 'query', path: 'colour', code: 'unknown_parameter' })]);
      });
      // a 5xx reveals nothing beyond the request id (SEC-304)
      await probe('internal', { method: 'GET', url: '/api/v1/test/fail', headers: AS_OWNER }, (body) => {
        expect(body.type).toBe('about:blank');
        expect(body.detail).toBe('An internal error occurred.');
        expect(JSON.stringify(body)).not.toMatch(/boom|etc|mongodb|auditLog|secret/);
      });

      // every other code is covered by a unit case: the DomainError of that code renders the catalogue's status, title
      // and type, carries code-specific members and headers, and never a stack
      const unitOnly = (Object.keys(PROBLEM_CATALOGUE) as ProblemCode[]).filter((code) => !produced.has(code));
      expect(unitOnly.length).toBeGreaterThan(20);
      for (const code of unitOnly) {
        const error = new DomainError(code, { detail: 'Detail.', extra: { hint: 1 }, headers: { 'retry-after': '1' } });
        const problem = toProblem(error, '/api/v1/x?y=1', 'req_abcdefgh');
        expect(problem, code).toMatchObject({ code, status: PROBLEM_CATALOGUE[code].status, title: PROBLEM_CATALOGUE[code].title, instance: '/api/v1/x?y=1', requestId: 'req_abcdefgh', hint: 1 });
        expect(problem.type).toBe(code === 'internal' ? 'about:blank' : `urn:pp:problem:${code}`);
        expect(JSON.stringify(problem)).not.toMatch(/stack/);
        produced.add(code);
      }
      expect([...produced].sort()).toEqual(Object.keys(PROBLEM_CATALOGUE).sort());
    } finally {
      await close();
    }

    // Zod 4.6.7 issue codes as observed in the P1a spike and recorded in PROGRESS.md (spike 3); API-060 spellings
    const Shape = z.strictObject({
      s: z.string().min(3).max(5), e: z.enum(['a', 'b']), i: z.int(), u: z.union([z.string(), z.number()]), d: z.string().regex(/^x$/),
      mail: z.email(), c: z.string().refine(() => false, { params: { code: 'domain.x' } }),
    });
    const codes = (input: unknown, source: 'body' | 'query' = 'body') => zodIssuesToErrors(Shape.safeParse(input).error?.issues ?? [], source).map((error) => `${error.path}:${error.code}`);
    expect(codes({ s: 'ab', e: 'z', i: 1.5, u: true, d: 'y', mail: 'bad', c: 'q', extra: 1 })).toEqual([
      '/s:too_small', '/e:invalid_value', '/i:invalid_type', '/u:invalid_union', '/d:invalid_format', '/mail:invalid_format', '/c:custom', '/extra:unrecognized_keys',
    ]);
    expect(codes({ s: 'abcdefg' })[0]).toBe('/s:too_big');
    expect(codes({ s: 'abcd', e: 'a', i: 1, u: 1, d: 'x', mail: 'a@b.test', c: 'q', extra: 1 }, 'query')).toEqual(['c:custom', 'extra:unknown_parameter']);
    // a whole body of the wrong type
    expect(zodIssuesToErrors(z.strictObject({ a: z.string() }).safeParse(5).error?.issues ?? [], 'body')).toEqual([expect.objectContaining({ path: '', code: 'invalid_type' })]);

    // the codes P0's primitives and Part 4 attach through params.code (ruling Q19): Part 4 codes pass through, the rest
    // become the Zod spelling API-028 and API-025 name
    const Tagged = z.strictObject({ short: text(3), url: z.url().pipe(text(100)), dec: n(2), password: z.string().min(12) });
    const tagged = zodIssuesToErrors(Tagged.safeParse({ short: 'abcd', url: 'https://x.test', dec: 1.234, password: 'short' }).error?.issues ?? [], 'body');
    expect(tagged.map((error) => `${error.path}:${error.code}`)).toEqual(['/short:too_big', '/dec:value.precision_exceeded', '/password:too_small']);
    // a message about a field named password is generic: no value, no limit is echoed (SEC-300)
    expect(tagged.find((error) => error.path === '/password')?.message).toBe('Invalid value.');
    expect(zodIssuesToErrors(z.strictObject({ link: text(200).refine(() => false, { params: { code: 'value.invalid_url' } }) }).safeParse({ link: 'nope' }).error?.issues ?? [], 'body')[0]?.code).toBe('invalid_format');
  });
});
