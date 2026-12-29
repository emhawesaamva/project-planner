// P6 (OWN-D77): the day a dependency was resolved is the day given, not the day it was entered. Over the REST surface: a day in the past, a correction
// afterwards, a reopen, and what a dependency created as resolved gets.
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';

afterAll(dropTestDbs);

describe('the resolved date of a dependency', () => {
  it('OWN-D77 [api] resolve takes a past day; a PATCH corrects it and other edits keep it; reopening clears it; created as resolved, it holds the day given, or none with a warning (never the day of entry)', async () => {
    const r = await refApp({ label: 'own77', clock: fixedClock(new Date('2026-12-21T12:00:00Z')) });
    try {
      const p = await makeProject(r, { type: 'work' });
      const add = async (body: Record<string, unknown>) => { const made = await r.call('POST', `/projects/${p.key}/dependencies`, { body: { type: 'decision', reason: 'Set up.', ...body } }); expect(made.status, JSON.stringify(made.body)).toBe(201); return made; };
      const made = (await add({ title: 'Budget approved' })).body.data as { id: string; version: number };
      const resolved = await r.call('POST', `/dependencies/${made.id}/resolve`, { ifMatch: made.version, body: { resolvedOn: '2025-11-20', reason: 'It was approved.' } });
      expect(resolved.body.data).toMatchObject({ status: 'resolved', resolvedOn: '2025-11-20' });
      const patch = async (body: Record<string, unknown>) => r.call('PATCH', `/dependencies/${made.id}`, { ifMatch: (await r.call('GET', `/dependencies/${made.id}`)).body.data.version, body: { reason: 'Corrected.', ...body } });
      expect((await patch({ resolvedOn: '2026-11-27' })).body.data).toMatchObject({ status: 'resolved', resolvedOn: '2026-11-27' });
      expect((await patch({ title: 'Budget approved by Finance' })).body.data).toMatchObject({ status: 'resolved', resolvedOn: '2026-11-27' });
      expect((await patch({ status: 'open' })).body.data).toMatchObject({ status: 'open', resolvedOn: null });

      expect((await add({ title: 'Dated', status: 'resolved', resolvedOn: '2026-10-01' })).body.data).toMatchObject({ status: 'resolved', resolvedOn: '2026-10-01' });
      const undated = await add({ title: 'Undated', status: 'resolved' });
      expect(undated.body.data).toMatchObject({ status: 'resolved', resolvedOn: null });
      expect(undated.body.warnings.map((warning: { code: string }) => warning.code)).toContain('dependency.resolved_without_date');
    } finally { await r.close(); }
  });
});
