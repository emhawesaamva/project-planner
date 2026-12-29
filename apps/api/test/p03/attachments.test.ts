import { afterAll, describe, expect, it, vi } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf } from '../support/ref.ts';
import { fixtureApp } from '../support/projects.ts';

afterAll(dropTestDbs);

describe('attachments', () => {
  it('P03-AC-11 [api] attachments are http or https links (javascript:, file:, obsidian: are rejected), the URL is never fetched, and note is omitted under presentation', async () => {
    const r = await fixtureApp('p3att');
    const fetched = vi.spyOn(globalThis, 'fetch');
    try {
      const create = (body: Record<string, unknown>) => r.call('POST', '/projects/alpha-upgrade/attachments', { body });

      // only http and https; each refused scheme is 422 invalid_format (API-025) and writes nothing
      const before = await r.db.collection('attachments').countDocuments({});
      for (const url of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'file:///etc/passwd', 'obsidian://open?vault=notes', 'data:text/html,<script>1</script>', 'ftp://example.test/x', 'vbscript:x', '//example.test/x', 'example.test/x']) {
        const refused = await create({ title: 'Bad', url, kind: 'link' });
        expect(refused.status, url).toBe(422);
        expect(refused.body.errors[0].code, url).toBe('invalid_format');
      }
      expect(await r.db.collection('attachments').countDocuments({})).toBe(before);
      // the same rule on update and through changes.apply
      const listed = await r.call('GET', '/projects/alpha-upgrade/attachments');
      expect(listed.status).toBe(200);
      expect(listed.body.data).toHaveLength(3);
      const first = listed.body.data[0];
      expect((await r.call('PATCH', `/attachments/${first.id}`, { ifMatch: first.version, body: { url: 'javascript:alert(1)' } })).status).toBe(422);
      const viaChanges = await r.call('POST', '/changes', { body: { operations: [{ op: 'create', entity: 'attachments', data: { projectId: first.projectId, title: 'Bad', url: 'file:///x', kind: 'link' } }] } });
      expect(viaChanges.status).toBe(422);
      // a wiki attachment holds a path, not a URL; a link kind holds a URL, not a path
      expect((await create({ title: 'Wiki', url: 'Projects/Alpha.md', kind: 'wiki' })).status).toBe(201);
      expect((await create({ title: 'Wiki', url: 'https://example.test/page', kind: 'wiki' })).status).toBe(422);
      expect((await create({ title: 'Path', url: 'Projects/Alpha.md', kind: 'link' })).status).toBe(422);

      // http and https are accepted, with every kind; the URL is stored as given and never fetched (an unreachable address is fine)
      for (const [kind, url] of [['link', 'http://127.0.0.1:9/never-fetched'], ['jira', 'https://jira.example.test/browse/ALPHA-9'], ['sharepoint', 'https://example.test/sites/x/doc.docx'], ['link', 'https://example.test/a?b=c#d']] as const) {
        const created = await create({ title: `Link ${kind}`, url, kind, note: 'A note.' });
        expect(created.status, url).toBe(201);
        expect(created.body.data).toMatchObject({ url, kind, note: 'A note.', projectId: first.projectId });
        expect(created.headers.location).toBe(`/api/v1/attachments/${created.body.data.id}`);
        expect(etagOf(created.headers)).toBe(1);
      }
      expect(fetched).not.toHaveBeenCalled();

      // read, update, delete
      const one = await r.call('GET', `/attachments/${first.id}`);
      expect(one.body.data).toMatchObject({ id: first.id, title: first.title });
      const updated = await r.call('PATCH', `/attachments/${first.id}`, { ifMatch: etagOf(one.headers), body: { title: 'Renamed link' } });
      expect(updated.status).toBe(200);
      expect(updated.body.data).toMatchObject({ title: 'Renamed link', version: 2 });
      expect((await r.call('PATCH', `/attachments/${first.id}`, { ifMatch: 1, body: { title: 'Stale' } })).status).toBe(409);
      expect((await r.call('PATCH', `/attachments/${first.id}`, { body: { title: 'No version' } })).status).toBe(428);
      expect((await r.call('PATCH', `/attachments/${first.id}`, { ifMatch: 2, body: { projectId: 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF' } })).status).toBe(422);
      expect((await r.call('GET', '/projects/alpha-upgrade/attachments', { query: { kind: 'jira' } })).body.data.every((row: { kind: string }) => row.kind === 'jira')).toBe(true);
      const removed = await r.call('DELETE', `/attachments/${first.id}`, { ifMatch: 2 });
      expect(removed.status).toBe(200);
      expect(removed.body.data).toEqual({ id: first.id, deleted: true });
      expect((await r.call('GET', `/attachments/${first.id}`)).status).toBe(404);
      expect((await r.call('GET', '/attachments/att_01JD5K8Q2M7R4T9W3XAB6C0DEF')).status).toBe(404);
      expect((await r.call('GET', '/projects/no-such-project/attachments')).status).toBe(404);

      // note is omitted under presentation (list and read), and present for the owner
      const internal = await r.call('GET', '/projects/alpha-upgrade/attachments');
      expect(internal.body.data.some((row: { note: string | null }) => row.note !== null)).toBe(true);
      const presentation = await r.call('GET', '/projects/alpha-upgrade/attachments', { query: { audience: 'presentation' } });
      expect(presentation.status).toBe(200);
      for (const row of presentation.body.data) expect(row).not.toHaveProperty('note');
      const withNote = internal.body.data.find((row: { note: string | null }) => row.note !== null);
      expect((await r.call('GET', `/attachments/${withNote.id}`, { query: { audience: 'presentation' } })).body.data).not.toHaveProperty('note');
      expect(fetched).not.toHaveBeenCalled();
    } finally {
      fetched.mockRestore();
      await r.close();
    }
  }, 60_000);
});
