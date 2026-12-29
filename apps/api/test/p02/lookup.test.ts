import { afterAll, describe, expect, it } from 'vitest';
import { ENUM_CATALOGUE } from '@pp/schema';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';

afterAll(dropTestDbs);

describe('lookup.reference', () => {
  it('P02-AC-09 [api] lookup.reference returns goals, groups, events (default today to +12 months), size and load bands, settings with its version and every key except schemaVersion, and the enums; never users or tokens', async () => {
    const r = await refApp({ label: 'lookup' });
    try {
      await r.call('POST', '/goals', { body: { name: 'Reliability', color: '#2a6f97' } });
      await r.call('POST', '/groups', { body: { name: 'Platform' } });
      // "today" is 2026-12-04 under the fixed clock
      for (const [name, start, finish] of [['Past', '2026-01-05', '2026-01-09'], ['Overlaps today', '2026-11-30', '2026-12-10'], ['Next summer', '2027-07-01', '2027-07-05'], ['Last day', '2027-12-04', '2027-12-04'], ['Too far', '2027-12-06', '2027-12-10']]) {
        expect((await r.call('POST', '/events', { body: { name, kind: 'holiday', scope: 'all', start, finish } })).status).toBe(201);
      }
      const all = await r.call('GET', '/lookup/reference');
      expect(all.status).toBe(200);
      const data = all.body.data;
      expect(Object.keys(data).sort()).toEqual(['enums', 'events', 'goals', 'groups', 'loadBands', 'settings', 'sizeBands']);
      expect(data.goals.map((g: { name: string }) => g.name)).toEqual(['Reliability']);
      expect(data.groups.map((g: { name: string }) => g.name)).toEqual(['Platform']);
      expect(data.events.map((e: { name: string }) => e.name)).toEqual(['Overlaps today', 'Next summer', 'Last day']);
      expect(data.sizeBands).toHaveLength(5);
      expect(data.loadBands).toEqual([0.75, 0.9, 1.1, 1.3, 1.5]); // OWN-D72
      expect(Object.keys(data.settings).sort()).toEqual(['dependencySoonDays', 'fiscalYearStartMonth', 'horizonNotes', 'hoursPerDay', 'installationName', 'jiraBaseUrl', 'peopleOrder', 'staleDaysDefault', 'timezone', 'unitDisplay', 'version', 'windowMonths']);
      expect(data.settings).not.toHaveProperty('schemaVersion');
      expect(data.settings.version).toBe((await r.call('GET', '/settings')).body.data.version);
      expect(Object.keys(data.enums).sort()).toEqual(Object.keys(ENUM_CATALOGUE).sort());
      expect(data.enums['person.kind']).toEqual(['team', 'stakeholder', 'consultant', 'placeholder', 'project-manager']);

      // kinds select; kind settings alone also returns both band lists
      const settingsOnly = (await r.call('GET', '/lookup/reference', { query: { kinds: 'settings' } })).body.data;
      expect(Object.keys(settingsOnly).sort()).toEqual(['loadBands', 'settings', 'sizeBands']);
      expect(Object.keys((await r.call('GET', '/lookup/reference', { query: { kinds: 'bands' } })).body.data).sort()).toEqual(['loadBands', 'sizeBands']);
      expect(Object.keys((await r.call('GET', '/lookup/reference', { query: { kinds: 'goals,groups' } })).body.data).sort()).toEqual(['goals', 'groups']);
      expect((await r.call('GET', '/lookup/reference', { query: { kinds: 'users' } })).status).toBe(422);
      // an explicit window
      const window = (await r.call('GET', '/lookup/reference', { query: { kinds: 'events', eventsFrom: '2026-01-01', eventsTo: '2026-02-01' } })).body.data;
      expect(window.events.map((e: { name: string }) => e.name)).toEqual(['Past']);
      // never users or tokens, whatever the kinds
      expect(JSON.stringify(all.body).match(/passwordHash|tokenHash|recoveryCodes/)).toBeNull();
      for (const kind of ['users', 'tokens']) expect(await r.call('GET', '/lookup/reference', { query: { kinds: kind } }).then((response) => response.status)).toBe(422);
    } finally {
      await r.close();
    }
  });
});
