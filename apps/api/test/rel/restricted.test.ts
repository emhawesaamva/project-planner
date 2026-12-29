import { afterAll, describe, expect, it } from 'vitest';
import { createServices } from '../../src/services/create-services.ts';
import { systemPrincipal } from '../../src/services/system-context.ts';
import { dropTestDbs } from '../support/testdb.ts';
import { restrictedLeg } from '../p12/mcp-legs.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';

afterAll(dropTestDbs);

describe('restriction flags', () => {
  it('REL-AC-20 [api] visibility and restrictedTo sent with the token are 403 session_required on projects.create, projects.update and changes.apply, and write nothing; the migration channel stores them', async () => {
    await restrictedLeg(); // the MCP leg carried by P12c (Part 12 section 5)
    const r = await refApp({ label: 'rel20' });
    try {
      const existing = await makeProject(r, { key: 'flags-existing', title: 'Flags existing' });
      const writes = async () => ({ projects: await r.db.collection('projects').countDocuments({}), changeSets: await r.db.collection('changeSets').countDocuments({}), audit: await r.db.collection('auditLog').countDocuments({}) });
      const before = await writes();
      const reason = 'Trying the restriction flags.';

      const refusals = [
        await r.call('POST', '/projects', { token: true, body: { key: 'flags-new', title: 'Flags new', visibility: 'restricted', reason } }),
        await r.call('POST', '/projects', { token: true, body: { key: 'flags-new', title: 'Flags new', restrictedTo: ['usr_01JD5K8Q2M7R4T9W3XAB6C0DEF'], reason } }),
        await r.call('PATCH', `/projects/${existing.id}`, { token: true, ifMatch: existing.version, body: { visibility: 'restricted', reason } }),
        await r.call('PATCH', `/projects/${existing.id}`, { token: true, ifMatch: existing.version, body: { restrictedTo: ['usr_01JD5K8Q2M7R4T9W3XAB6C0DEF'], reason } }),
        await r.call('POST', '/changes', { token: true, body: { reason, operations: [{ op: 'create', entity: 'projects', data: { key: 'flags-new', title: 'Flags new', visibility: 'restricted' } }] } }),
        await r.call('POST', '/changes', { token: true, body: { reason, operations: [{ op: 'update', entity: 'projects', id: existing.id, expectedVersion: existing.version, data: { restrictedTo: ['usr_01JD5K8Q2M7R4T9W3XAB6C0DEF'] } }] } }),
        // the flags ride along with other changes in a set: the whole set is refused
        await r.call('POST', '/changes', { token: true, body: { reason, operations: [{ op: 'update', entity: 'projects', id: existing.id, expectedVersion: existing.version, data: { title: 'Renamed' } }, { op: 'update', entity: 'projects', id: existing.id, data: { visibility: 'normal' } }] } }),
      ];
      for (const [index, refusal] of refusals.entries()) {
        expect(refusal.status, `case ${index}: ${JSON.stringify(refusal.body)}`).toBe(403);
        expect(refusal.body.code, `case ${index}`).toBe('session_required');
      }
      expect(await writes()).toEqual(before);
      expect(await r.db.collection('projects').findOne({ key: 'flags-existing' })).toMatchObject({ visibility: 'normal', restrictedTo: [], version: existing.version });

      // the token still writes everything else, and a token delete is not a flag write
      const ok = await r.call('PATCH', `/projects/${existing.id}`, { token: true, ifMatch: existing.version, body: { title: 'Renamed by token', reason } });
      expect(ok.status).toBe(200);

      // the owner's session may set them (the control itself arrives with a later release)
      const session = await r.call('PATCH', `/projects/${existing.id}`, { ifMatch: ok.body.data.version, body: { visibility: 'restricted' } });
      expect(session.status).toBe(200);
      expect(session.body.data.visibility).toBe('restricted');

      // the migration channel, in-process, stores the same data (REL-122)
      const services = createServices({ db: r.db });
      const migration = systemPrincipal('migration');
      const stored = await services.changes.apply(
        { access: migration.access, actor: migration.actor, channel: 'migration', requestId: 'req_rel20_migration' },
        { operations: [{ op: 'create', entity: 'projects', data: { key: 'flags-migrated', title: 'Flags migrated', visibility: 'restricted', restrictedTo: [] } }] },
      );
      expect(stored.entities).toHaveLength(1);
      expect(await r.db.collection('projects').findOne({ key: 'flags-migrated' })).toMatchObject({ visibility: 'restricted', restrictedTo: [] });
    } finally {
      await r.close();
    }
  }, 60_000);
});
