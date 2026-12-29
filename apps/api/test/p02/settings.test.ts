import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { settingsLeg } from '../p12/mcp-legs.ts';
import { etagOf, refApp } from '../support/ref.ts';

afterAll(dropTestDbs);

const BANDS = [{ size: 'XS', maxDays: 5 }, { size: 'S', maxDays: 15 }, { size: 'M', maxDays: 30 }, { size: 'L', maxDays: 60 }, { size: 'XL', maxDays: null }];

describe('settings', () => {
  it('P02-AC-01 [api] settings.update validates size bands, load bands, timezone, fiscal start month and window with settings.invalid; every change is a change set with audit; a token needs a reason (the previewHash leg of Z13 is checked here since P3; the MCP dryRun leg is P12c)', async () => {
    await settingsLeg(); // the MCP leg carried by P12c (Part 12 section 5)
    const r = await refApp({ label: 'settings' });
    try {
      const read = await r.call('GET', '/settings');
      expect(read.status).toBe(200);
      const version = etagOf(read.headers);
      expect(read.body.data).toMatchObject({ id: 'settings', version, schemaVersion: 31 }); // OWN-D148: 0031

      // each invalid shape is a 422 whose first error is settings.invalid at the field
      const bad: [string, unknown, string][] = [
        ['sizeBands out of order', BANDS.map((band, index) => (index === 1 ? { ...band, maxDays: 3 } : band)), '/sizeBands'],
        ['sizeBands sizes out of order', [BANDS[1], BANDS[0], ...BANDS.slice(2)], '/sizeBands'],
        ['sizeBands XL closed', BANDS.map((band) => (band.size === 'XL' ? { ...band, maxDays: 200 } : band)), '/sizeBands'],
        ['sizeBands maxDays zero', BANDS.map((band, index) => (index === 0 ? { ...band, maxDays: 0 } : band)), '/sizeBands'],
        ['loadBands descending', [1.5, 1.3, 1.1, 0.9, 0.75], '/loadBands'],
        ['loadBands not strictly ascending', [0.75, 0.9, 0.9, 1.3, 1.5], '/loadBands'],
        ['timezone not IANA', 'Mars/Olympus', '/timezone'],
        ['fiscalStartMonth 13', 13, '/fiscalYearStartMonth'],
        ['fiscalStartMonth 0', 0, '/fiscalYearStartMonth'],
        ['windowMonths 37', 37, '/windowMonths'],
        ['windowMonths 0', 0, '/windowMonths'],
      ];
      for (const [label, value, path] of bad) {
        const key = path.slice(1) === 'fiscalYearStartMonth' ? 'fiscalYearStartMonth' : path.slice(1);
        const response = await r.call('PATCH', '/settings', { ifMatch: version, body: { [key]: value } });
        expect(response.status, label).toBe(422);
        expect(response.body.errors[0], label).toMatchObject({ code: 'settings.invalid' });
        expect(response.body.errors[0].path, label).toContain(path);
      }
      // a list of the wrong length is a structural 422
      for (const loadBands of [[0.75, 1, 1.25], [0.75, 1, 1.25, 1.5], [0.5, 0.75, 0.9, 1.1, 1.3, 1.5]]) expect((await r.call('PATCH', '/settings', { ifMatch: version, body: { loadBands } })).status, `${loadBands.length} thresholds`).toBe(422); // OWN-D72: exactly five
      // schemaVersion is server-managed
      expect((await r.call('PATCH', '/settings', { ifMatch: version, body: { schemaVersion: 13 } })).status).toBe(422);
      // nothing was written by any refusal
      expect(etagOf((await r.call('GET', '/settings')).headers)).toBe(version);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(0);

      // a valid update: one change set, one audit record, the version rises, the value is stored
      const ok = await r.call('PATCH', '/settings', { ifMatch: version, body: { windowMonths: 18, fiscalYearStartMonth: 7, timezone: 'America/Chicago', sizeBands: BANDS.map((band, index) => (index === 4 ? band : { ...band, maxDays: (band.maxDays ?? 0) + 1 })), loadBands: [0.8, 0.95, 1.05, 1.2, 1.4], reason: 'Planning window widened.' } });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ windowMonths: 18, fiscalYearStartMonth: 7, timezone: 'America/Chicago', loadBands: [0.8, 0.95, 1.05, 1.2, 1.4], version: version + 1 });
      expect(etagOf(ok.headers)).toBe(version + 1);
      expect(await r.db.collection('changeSets').countDocuments({})).toBe(1);
      const audit = await r.db.collection('auditLog').find({ entityType: 'settings' }).toArray();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: 'update', entityId: 'settings', reason: 'Planning window widened.', changeSetId: ok.body.changeSetId });

      // the version is the concurrency token
      expect((await r.call('PATCH', '/settings', { ifMatch: version, body: { windowMonths: 12 } })).status).toBe(409);
      expect((await r.call('PATCH', '/settings', { body: { windowMonths: 12 } })).status).toBe(428);

      // a token needs a reason of 5 to 500 characters and writes nothing without one
      const next = version + 1;
      const noReason = await r.call('PATCH', '/settings', { token: true, ifMatch: next, body: { installationName: 'Token title' } });
      expect(noReason.status).toBe(422);
      expect(noReason.body.code).toBe('reason_required');
      const short = await r.call('PATCH', '/settings', { token: true, ifMatch: next, body: { installationName: 'Token title', reason: 'no' } });
      expect(short.body.code).toBe('reason_required');

      // ... and the previewHash of a prior changes.preview of the same update (Z13, Z15, API-168): none is 428, a stale one 409
      const reason = 'Renamed by the hub.';
      const noHash = await r.call('PATCH', '/settings', { token: true, ifMatch: next, body: { installationName: 'Token title', reason } });
      expect(noHash.status).toBe(428);
      expect(noHash.body.code).toBe('precondition_required');
      const operation = { op: 'update', entity: 'settings', id: 'settings', expectedVersion: next, data: { installationName: 'Token title' } };
      const preview = await r.call('POST', '/changes/preview', { token: true, body: { operations: [operation], reason } });
      expect(preview.status).toBe(200);
      const previewHash = preview.body.data.previewHash as string;
      expect((await r.call('PATCH', '/settings', { token: true, ifMatch: next, body: { installationName: 'Token title', reason, previewHash: 'ph_0000000000000000' } })).body.code).toBe('preview_changed');
      expect(await r.db.collection('auditLog').countDocuments({ entityType: 'settings', reason })).toBe(0);
      const withHash = await r.call('PATCH', '/settings', { token: true, ifMatch: next, body: { installationName: 'Token title', reason, previewHash } });
      expect(withHash.status).toBe(200);
      expect(await r.db.collection('auditLog').findOne({ entityType: 'settings', reason })).toMatchObject({ channel: 'api' });
    } finally {
      await r.close();
    }
  });
});
