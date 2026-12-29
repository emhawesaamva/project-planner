import { afterAll, describe, expect, it, vi } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf } from '../support/ref.ts';
import { fixtureApp, fixtureId, makeProject } from '../support/projects.ts';
import { projectView } from '../../src/services/projects/projects.ts';
import type { StoredDoc } from '../../src/services/changes/entity-def.ts';
import { OWNER_PRINCIPAL } from '../support/test-app.ts';

afterAll(dropTestDbs);

const MARKER = 'INTERNAL-MARKER';

describe('presentation redaction', () => {
  it('P03-AC-10 [api] audience=presentation (and the viewer role) never return healthNote or the closure outcome, and keep the brief (one text, not internal since OWN-D11); no response carries INTERNAL-MARKER, nested objects included', async () => {
    const r = await fixtureApp('p3redact');
    try {
      // the owner's internal reads carry the markers: the test is not vacuous
      const internal = await r.call('GET', '/projects/alpha-upgrade');
      expect(internal.status).toBe(200);
      expect(JSON.stringify(internal.body)).toContain(`${MARKER}-healthNote`);
      expect(internal.body.data).toMatchObject({ healthNote: `${MARKER}-healthNote` });
      expect(internal.body.data).not.toHaveProperty('notes'); // OWN-D34: the project's own notes are removed from the product

      // every read of the presentation audience, nested expansions included
      const responses = [
        await r.call('GET', '/projects/alpha-upgrade', { query: { audience: 'presentation', expand: 'goals,group,attachments,counts' } }),
        await r.call('GET', '/projects/beta-migration', { query: { audience: 'presentation' } }),
        await r.call('GET', '/projects', { query: { audience: 'presentation', expand: 'goals,group,attachments,counts' } }),
        await r.call('GET', '/projects', { query: { audience: 'presentation', inPlan: 'false' } }),
        await r.call('GET', '/projects/alpha-upgrade/attachments', { query: { audience: 'presentation' } }),
        await r.call('GET', '/projects', { query: { audience: 'presentation', compact: 'true', limit: '200' } }),
      ];
      for (const response of responses) {
        expect(response.status).toBe(200);
        expect(JSON.stringify(response.body)).not.toContain(MARKER);
      }
      const alpha = responses[0]?.body.data;
      for (const key of ['notes', 'healthNote']) expect(alpha, key).not.toHaveProperty(key); // `notes` no longer exists at all (OWN-D34)
      expect(alpha.brief).toEqual(expect.any(String)); // the brief is not internal: it stays
      expect(responses[0]?.body.meta.redacted).toEqual(expect.arrayContaining(['/data/healthNote']));
      expect(responses[0]?.body.meta.redacted).not.toContain('/data/brief');
      // the attachments nested in a project are redacted too
      expect(alpha.attachments.length).toBe(3);
      for (const attachment of alpha.attachments) expect(attachment).not.toHaveProperty('note');
      // a closed project's closure outcome is internal as well
      const theta = (responses[3]?.body.data as { key: string; closure: Record<string, unknown> }[]).find((row) => row.key === 'theta-legacy-retire');
      expect(theta?.closure).toEqual({ date: '2026-10-30', kind: 'complete', previousRank: null });

      // a write's response is redacted the same way when the route says so (the audience of the write route)
      const created = await makeProject(r, { title: 'Marked', healthNote: `${MARKER}-created` });
      // OWN-D34: a client that still sends the removed `notes` is refused
      expect((await r.call('POST', '/projects', { body: { key: 'with-notes', title: 'With notes', notes: 'x' } })).status).toBe(422);
      expect((await r.call('PATCH', `/projects/${created.key}`, { ifMatch: created.version, body: { notes: 'x' } })).status).toBe(422);
      const noted = await r.call('GET', `/projects/${created.key}`, { query: { audience: 'presentation' } });
      expect(JSON.stringify(noted.body)).not.toContain(MARKER);

      // the viewer role is always redacted, with no audience parameter (DM-018): the view function with a viewer context
      const doc = (await r.db.collection('projects').findOne({ _id: fixtureId('alpha-upgrade') as never })) as unknown as StoredDoc;
      const viewer = projectView(doc, { audience: 'internal', access: { ...OWNER_PRINCIPAL.access, role: 'viewer', scopes: new Set(['read']) } });
      expect(JSON.stringify(viewer)).not.toContain(MARKER);
      const owner = projectView(doc, { audience: 'internal', access: OWNER_PRINCIPAL.access });
      expect(JSON.stringify(owner)).toContain(MARKER);
      // restrictedTo never reaches a token (it is an owner-session member)
      expect(projectView(doc, { audience: 'internal', access: { ...OWNER_PRINCIPAL.access, channel: 'api' } })).not.toHaveProperty('restrictedTo');
      expect(etagOf(internal.headers)).toBe(doc.version);
    } finally {
      await r.close();
    }
  }, 60_000);
});

void vi;
