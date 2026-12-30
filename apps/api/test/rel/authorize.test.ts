import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrations.ts';
import { DomainError } from '../../src/problem/problem.ts';
import { PRODUCTION_OPERATIONS } from '../../src/registry/index.ts';
import { AUTHZ_GROUPS } from '../../src/registry/types.ts';
import { authorize } from '../../src/services/authorize.ts';
import { createServices } from '../../src/services/create-services.ts';
import { ownerPrincipal } from '../../src/services/context.ts';
import { systemPrincipal } from '../../src/services/system-context.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';
import { buildTestApp } from '../support/test-app.ts';
import { migratedTestDb, testEntities } from '../support/test-entity.ts';
import { BASE_TEST_OPERATIONS, ITEM_TEST_OPERATIONS } from '../support/test-registry.ts';
import { csrfOf, randomSecrets, signIn, writeHeaders } from '../support/access.ts';

afterAll(dropTestDbs);

const SERVICES = fileURLToPath(new URL('../../src/services', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []));
}

/**
 * REL-117, REL-AC-12: a service entry point is a method of an interface named `<Something>Service` (the aggregate
 * `Services` and the authentication layer `AccessControl` are not). Its implementation, an object-literal member of the
 * same name in the same file, must contain exactly one `authorize(` call. Returns one message per offender.
 */
export function entryPointProblems(source: string): { interfaces: string[]; problems: string[] } {
  const file = ts.createSourceFile('service.ts', source, ts.ScriptTarget.Latest, true);
  const declared = new Map<string, string[]>();
  const implemented = new Map<string, ts.Node[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && /[a-z]Service$/.test(node.name.text)) {
      declared.set(node.name.text, node.members.filter(ts.isMethodSignature).map((member) => member.name.getText(file)));
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const member of node.properties) {
        const callable = ts.isMethodDeclaration(member) || (ts.isPropertyAssignment(member) && (ts.isArrowFunction(member.initializer) || ts.isFunctionExpression(member.initializer)));
        if (callable && member.name) implemented.set(member.name.getText(file), [...(implemented.get(member.name.getText(file)) ?? []), member]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const countAuthorize = (node: ts.Node): number => {
    let count = 0;
    const walk = (child: ts.Node): void => {
      if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && child.expression.text === 'authorize') count += 1;
      ts.forEachChild(child, walk);
    };
    walk(node);
    return count;
  };
  const problems: string[] = [];
  for (const [name, methods] of declared) {
    for (const method of methods) {
      const bodies = implemented.get(method) ?? [];
      if (bodies.length === 0) problems.push(`${name}.${method}: no implementation found`);
      for (const body of bodies) {
        const calls = countAuthorize(body);
        if (calls !== 1) problems.push(`${name}.${method}: ${calls} authorize() calls`);
      }
    }
  }
  return { interfaces: [...declared.keys()], problems };
}

describe('authorize', () => {
  it('REL-AC-12 [unit] every operation declares role, scopes and group; every service entry point calls authorize once; authorize allows usr_owner and the in-process usr_system context and throws for any other actor; no HTTP request runs as usr_system', async () => {
    // registry metadata is recorded for every registered operation (REL-118)
    for (const operation of [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS, ...ITEM_TEST_OPERATIONS]) {
      expect(operation.authz.minRole, operation.name).toBeTruthy();
      expect(Array.isArray(operation.authz.scopes), operation.name).toBe(true);
      expect((AUTHZ_GROUPS as readonly string[]).includes(operation.authz.group), operation.name).toBe(true);
    }

    // the AST rule over the real services, and over fixtures so that it is not vacuous
    const found = files(SERVICES).map((file) => ({ file, ...entryPointProblems(readFileSync(file, 'utf8')) }));
    expect(found.flatMap((entry) => entry.problems)).toEqual([]);
    expect(found.flatMap((entry) => entry.interfaces).sort()).toEqual(['AssignmentsService', 'AttachmentsService', 'AuditReadService', 'AuthService', 'BackupStatusService', 'ChangeService', 'ChangesReadService', 'DependenciesService', 'EventsService', 'ExternalRefsService', 'GoalsService', 'GroupsService', 'LookupService', 'MilestonesService', 'PeopleService', 'PlanService', 'PreferencesService', 'ProjectsService', 'PublicChangesService', 'SearchService', 'SettingsService', 'SystemStatusService', 'TasksService', 'TrashService', 'UndoService', 'WaitsService']); // P2, P3, P4a, P4b, R1-UNDO, P10a, R1-BRIEF and OWN-D133 extend the pinned list with their services
    const fixture = (body: string) => `interface FooService { run(a: number): void; other(): void }\nfunction make(): FooService { return { ${body} }; }`;
    expect(entryPointProblems(fixture('run(a) { authorize(a, "x"); }, other() { authorize(1, "y"); }')).problems).toEqual([]);
    expect(entryPointProblems(fixture('run(a) { return a; }, other() { authorize(1, "y"); }')).problems).toEqual(['FooService.run: 0 authorize() calls']);
    expect(entryPointProblems(fixture('run(a) { authorize(a, "x"); authorize(a, "y"); }, other: async () => { authorize(1, "y"); }')).problems).toEqual(['FooService.run: 2 authorize() calls']);
    expect(entryPointProblems(fixture('run(a) { authorize(a, "x"); }')).problems).toEqual(['FooService.other: no implementation found']);

    // authorize: the owner and the in-process system context pass; any other actor id throws
    const owner = ownerPrincipal('ui', 'Owner');
    expect(() => authorize(owner.actor, 'projects.list')).not.toThrow();
    expect(() => authorize(systemPrincipal('system').actor, 'projects.list')).not.toThrow();
    for (const userId of ['anonymous', 'usr_01JD5K8Q2M7R4T9W3XAB6C0DEF', 'usr_other', '', 'USR_OWNER', 'usr_owner ']) {
      expect(() => authorize({ userId, name: 'x' }, 'projects.list'), JSON.stringify(userId)).toThrowError(DomainError);
    }

    // the in-process context runs the change-set core (the fixture loader's path); another actor is refused and writes nothing
    const db = await migratedTestDb(await createTestDb('authz'));
    const services = createServices({ db, entities: testEntities });
    const system = systemPrincipal('system');
    const context = (principal: typeof system) => ({ access: principal.access, actor: principal.actor, channel: 'system' as const, requestId: 'req_authorize_test' });
    const operations = [{ op: 'create', entity: 'testItems', data: { title: 'seeded' } }];
    expect((await services.changes.apply(context(system), { operations })).entities).toHaveLength(1);
    const stranger = { ...system, actor: { ...system.actor, userId: 'usr_other' } };
    await expect(services.changes.apply(context(stranger), { operations })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await db.collection('testItems').countDocuments()).toBe(1);

    // over HTTP: the token and the session act as usr_owner, headers that name usr_system change nothing, and no audit record names usr_system
    const { password, token } = randomSecrets();
    const app = await buildTestApp({ db, realAccess: true, entities: testEntities, operations: [...PRODUCTION_OPERATIONS, ...BASE_TEST_OPERATIONS], env: { PP_APP_PASSWORD: password, PP_API_TOKEN: token } });
    try {
      const { cookie } = await signIn(app.app, password);
      const csrf = await csrfOf(app.app, cookie);
      const body = { operations: [{ op: 'create', entity: 'testItems', data: { title: 'http' } }], reason: 'http write' };
      for (const headers of [
        { authorization: `Bearer ${token}`, 'x-actor': 'usr_system', 'x-channel': 'system' },
        { ...writeHeaders(cookie, csrf), 'x-actor': 'usr_system' },
      ]) expect((await app.app.inject({ method: 'POST', url: '/api/v1/test/changes', headers, payload: body })).statusCode).toBe(200);
      for (const headers of [{ authorization: 'Bearer usr_system' }, { cookie: 'pp_session=usr_system' }, {}]) {
        expect((await app.app.inject({ method: 'POST', url: '/api/v1/test/changes', headers, payload: body })).statusCode).toBe(401);
      }
      // default deny (SEC-060): an unknown path under /api is 401 for an anonymous caller and a plain 404 for the owner
      expect((await app.app.inject({ method: 'GET', url: '/api/v1/no-such-thing' })).statusCode).toBe(401);
      expect((await app.app.inject({ method: 'GET', url: '/api/v1/no-such-thing', headers: { cookie } })).statusCode).toBe(404);
      const http = await db.collection('auditLog').find({ entityType: 'testItems', 'actor.userId': { $ne: 'usr_system' } }).toArray();
      expect(http.map((record) => [record.actor.userId, record.channel]).sort()).toEqual([['usr_owner', 'api'], ['usr_owner', 'ui']]);
      expect(await db.collection('auditLog').countDocuments({ 'actor.userId': 'usr_system', channel: { $nin: ['system'] } })).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('REL-AC-13 [api] one identity: users.preferences act on usr_owner, no other users.*, tokens.* or auth.* operation is documented, and migration 0001 creates usr_owner and usr_system once', async () => {
    const { password } = randomSecrets();
    const db = await migratedTestDb(await createTestDb('identity'));
    const { app, close } = await buildTestApp({ db, realAccess: true, env: { PP_APP_PASSWORD: password } });
    try {
      const { cookie } = await signIn(app, password);
      const csrf = await csrfOf(app, cookie);
      const patched = await app.inject({ method: 'PATCH', url: '/api/v1/users/me/preferences', headers: writeHeaders(cookie, csrf), payload: { preferences: { startPage: 'roadmap' } } });
      expect(patched.statusCode).toBe(200);
      expect((await db.collection('users').findOne({ _id: 'usr_owner' as never }))?.preferences).toEqual({ startPage: 'roadmap' });
      expect((await db.collection('users').findOne({ _id: 'usr_system' as never }))?.preferences).toEqual({});

      // the document lists exactly the permitted users.* and auth.* operations and no tokens.*
      const document = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json', headers: { cookie } })).json() as { paths: Record<string, Record<string, { operationId: string }>> };
      const ids = Object.values(document.paths).flatMap((methods) => Object.values(methods).flatMap((operation) => (typeof operation?.operationId === 'string' ? [operation.operationId] : []))).sort();
      expect(ids.filter((id) => id.startsWith('users.'))).toEqual(['users.preferences.get', 'users.preferences.update']);
      expect(ids.filter((id) => id.startsWith('auth.'))).toEqual(['auth.login', 'auth.logout', 'auth.session']);
      expect(ids.filter((id) => id.startsWith('tokens.'))).toEqual([]);
      expect(Object.keys(document.paths).filter((path) => /^\/(users|tokens|auth)/.test(path)).sort()).toEqual(['/auth/login', '/auth/logout', '/auth/session', '/users/me/preferences']);
      for (const url of ['/api/v1/users', '/api/v1/tokens', '/api/v1/users/usr_owner', '/api/v1/auth/changePassword']) {
        expect((await app.inject({ method: 'GET', url, headers: { cookie } })).statusCode, url).toBe(404);
      }

      // migration 0001: both reserved users exist exactly once, a second run changes nothing
      const users = async () => (await db.collection('users').find({}).sort({ _id: 1 }).toArray()).map((user) => [user._id, user.name, user.email, user.role, user.passwordHash, user.totp]);
      expect(await users()).toEqual([
        ['usr_owner', 'Owner', null, 'owner', null, null],
        ['usr_system', 'System', 'system@pp.invalid', 'owner', null, null],
      ]);
      expect((await runMigrations(db)).applied).toEqual([]);
      expect(await db.collection('users').countDocuments()).toBe(2);
    } finally {
      await close();
    }
  });
});
