import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { AS_OWNER, buildTestApp } from '../support/test-app.ts';
import { ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';

afterAll(dropTestDbs);

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const WRITE_ONLY = /^(insert|ensure|apply|create|complete|abandon|begin)/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []));
}

/** SEC-630 (a): every read method of a `*Repository` interface takes an `AccessContext` as its first parameter. */
export function repositoryReadsWithoutAccess(source: string): string[] {
  const file = ts.createSourceFile('repo.ts', source, ts.ScriptTarget.Latest, true);
  const offenders: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && node.name.text.endsWith('Repository')) {
      for (const member of node.members) {
        if (!ts.isMethodSignature(member) && !ts.isPropertySignature(member)) continue;
        const name = member.name.getText(file);
        if (WRITE_ONLY.test(name)) continue;
        const first = ts.isMethodSignature(member) ? member.parameters[0] : undefined;
        if (!first?.type?.getText(file).includes('AccessContext')) offenders.push(`${node.name.text}.${name}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return offenders;
}

describe('access context', () => {
  it('P01-AC-14 [api] every repository read method takes an AccessContext (static check); usr_system cannot be obtained over HTTP by header, cookie, token or body', async () => {
    // the production repositories pass the check
    const repositories = files(SRC).filter((file) => /repositor/i.test(file));
    expect(repositories.length).toBeGreaterThan(0);
    for (const file of repositories) expect(repositoryReadsWithoutAccess(readFileSync(file, 'utf8')), file).toEqual([]);
    // and the check is not vacuous
    expect(repositoryReadsWithoutAccess("interface XRepository { byId(id: string): Promise<unknown>; list(access: AccessContext): Promise<unknown>; insertMany(r: unknown[]): Promise<void> }")).toEqual(['XRepository.byId']);

    // usr_system is built only in system-context.ts, which no HTTP code imports
    const importers = files(SRC).filter((file) => /from '[^']*system-context/.test(readFileSync(file, 'utf8')) && !file.endsWith('system-context.ts'));
    expect(importers.map((file) => file.replace(`${SRC}/`, ''))).toEqual([]);
    const http = files(join(SRC, 'http')).concat(files(join(SRC, 'registry')));
    for (const file of http) expect(readFileSync(file, 'utf8'), file).not.toMatch(/systemPrincipal|from '[^']*system-context/);

    // over HTTP: header, cookie, token, body and a resolver that misbehaves all stay anonymous or refused
    const { app, close } = await buildTestApp({ operations: [...PRODUCTION_OPERATIONS, ...ITEM_TEST_OPERATIONS] });
    try {
      for (const headers of [{ 'x-test-principal': 'usr_system' }, { 'x-user-id': 'usr_system' }, { authorization: 'Bearer usr_system' }, { cookie: '__Host-pp_session=usr_system; x-actor=usr_system' }, { 'x-actor': 'usr_system', 'x-channel': 'system' }]) {
        const response = await app.inject({ method: 'GET', url: '/api/v1/version', headers });
        expect(response.statusCode, JSON.stringify(headers)).toBe(401);
      }
      const bodyAttempt = await app.inject({ method: 'POST', url: '/api/v1/test/items', headers: AS_OWNER, payload: { title: 'x', createdBy: 'usr_system', actor: { userId: 'usr_system' } } });
      expect(bodyAttempt.statusCode).toBe(422);
    } finally {
      await close();
    }
    // a resolver that returns the in-process context is refused (SEC-123)
    const { systemPrincipal } = await import('../../src/services/system-context.ts');
    const bad = await buildTestApp({ operations: PRODUCTION_OPERATIONS, resolvePrincipal: async () => systemPrincipal('system') });
    try {
      expect((await bad.app.inject({ method: 'GET', url: '/api/v1/version' })).statusCode).toBe(401);
    } finally {
      await bad.close();
    }
  });
});
