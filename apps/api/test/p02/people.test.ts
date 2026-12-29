import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { etagOf, refApp } from '../support/ref.ts';
import type { Ref } from '../support/ref.ts';

afterAll(dropTestDbs);

const person = async (r: Ref, body: Record<string, unknown>, token = false) => {
  const response = await r.call('POST', '/people', { body, token });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data as { id: string; version: number };
};

describe('people', () => {
  it('P02-AC-02 [api] people: duplicate name is 409 duplicate with person.name_duplicate, a placeholder has no email, aliases, inactive people stay referenced, default order is peopleOrder then name; reorder takes a permutation; delete is in_use while a user links the person, soft delete leaves peopleOrder, restore returns the person', async () => {
    const r = await refApp({ label: 'people' });
    try {
      const avery = await person(r, { name: 'Avery', kind: 'team', aliases: ['AJ'] });
      const dup = await r.call('POST', '/people', { body: { name: 'avery', kind: 'team' } });
      expect(dup.status).toBe(409);
      expect(dup.body).toMatchObject({ code: 'duplicate' });
      expect(dup.body.errors[0]).toMatchObject({ code: 'person.name_duplicate' });
      // an alias is unique across names and aliases, case-insensitively
      expect((await r.call('POST', '/people', { body: { name: 'Blake', kind: 'team', aliases: ['aj'] } })).status).toBe(409);
      // a placeholder has no email
      const placeholder = await r.call('POST', '/people', { body: { name: 'New Hire', kind: 'placeholder', email: 'x@example.test' } });
      expect(placeholder.status).toBe(422);
      expect(placeholder.body.errors[0]).toMatchObject({ path: expect.stringContaining('/email') });
      const hire = await person(r, { name: 'New Hire', kind: 'placeholder' });

      // default order: peopleOrder first, then name (case-insensitive)
      await person(r, { name: 'devon', kind: 'team' });
      await person(r, { name: 'Casey', kind: 'team' });
      const names = async () => ((await r.call('GET', '/people')).body.data as { name: string }[]).map((row) => row.name);
      expect(await names()).toEqual(['Avery', 'Casey', 'devon', 'New Hire']);
      const byName = (await r.call('GET', '/people', { query: { sort: '-name' } })).body.data.map((row: { name: string }) => row.name);
      expect(byName).toEqual(['New Hire', 'devon', 'Casey', 'Avery']);

      // reorder: a permutation of the non-deleted people, nothing else
      const all = (await r.call('GET', '/people')).body.data.map((row: { id: string }) => row.id) as string[];
      for (const bad of [all.slice(1), [...all, all[0]], [...all.slice(1), 'per_01JD5K8Q2M7R4T9W3XAB6C0DEF'], [all[0], all[0], ...all.slice(2)]]) {
        const refused = await r.call('POST', '/people/reorder', { body: { personIds: bad } });
        expect(refused.status).toBe(422);
      }
      const reversed = [...all].reverse();
      const reordered = await r.call('POST', '/people/reorder', { body: { personIds: reversed } });
      expect(reordered.status).toBe(200);
      expect(reordered.body.data).toEqual({ peopleOrder: reversed });
      expect((await r.call('GET', '/settings')).body.data.peopleOrder).toEqual(reversed);
      expect((await r.call('GET', '/people')).body.data.map((row: { id: string }) => row.id)).toEqual(reversed);

      // inactive people stay referenced (listed, readable)
      const inactive = await r.call('PATCH', `/people/${avery.id}`, { ifMatch: avery.version, body: { active: false } });
      expect(inactive.status).toBe(200);
      expect((await r.call('GET', '/people', { query: { active: 'false' } })).body.data.map((row: { name: string }) => row.name)).toEqual(['Avery']);

      // delete is refused while a user links the person
      await r.db.collection('users').updateOne({ _id: 'usr_owner' as never }, { $set: { personId: hire.id } });
      const linked = await r.call('DELETE', `/people/${hire.id}`, { ifMatch: hire.version });
      expect(linked.status).toBe(409);
      expect(linked.body.code).toBe('in_use');
      await r.db.collection('users').updateOne({ _id: 'usr_owner' as never }, { $set: { personId: null } });

      // soft delete removes the id from peopleOrder; the person is hidden, restore brings it back (not into peopleOrder)
      const deleted = await r.call('DELETE', `/people/${hire.id}`, { ifMatch: hire.version });
      expect(deleted.status).toBe(200);
      expect(deleted.body.data).toEqual({ id: hire.id, deleted: true });
      expect((await r.call('GET', '/settings')).body.data.peopleOrder).not.toContain(hire.id);
      expect((await r.call('GET', `/people/${hire.id}`)).status).toBe(404);
      expect((await r.call('GET', `/people/${hire.id}`, { query: { includeDeleted: 'true' } })).status).toBe(200);
      expect((await r.call('GET', '/people')).body.data.map((row: { id: string }) => row.id)).not.toContain(hire.id);
      const restored = await r.call('POST', `/people/${hire.id}/restore`, { body: {} });
      expect(restored.status).toBe(200);
      expect(restored.body.data).toMatchObject({ id: hire.id, name: 'New Hire', deletedAt: null });
      expect((await r.call('GET', '/settings')).body.data.peopleOrder).not.toContain(hire.id);
      expect((await r.call('GET', '/people')).body.data.map((row: { id: string }) => row.id)).toContain(hire.id);
      // restoring a person who is not deleted, or who does not exist, is 404
      expect((await r.call('POST', `/people/${hire.id}/restore`, { body: {} })).status).toBe(404);
      // the delete and the restore are change sets with audit
      expect(await r.db.collection('auditLog').countDocuments({ entityType: 'people', entityId: hire.id, action: { $in: ['delete', 'restore'] } })).toBe(2);
    } finally {
      await r.close();
    }
  });

  it('P02-AC-16 [api] people.list include=counts returns capacityNow as a percentage (null when not set) and openAssignments 0', async () => {
    const r = await refApp({ label: 'people-counts' });
    try {
      await person(r, { name: 'Avery', kind: 'team', capacity: [{ percent: 80 }] });
      await person(r, { name: 'Casey', kind: 'team', capacity: [{ percent: 70 }, { from: '2027-01-01', percent: 90 }] });
      await person(r, { name: 'Devon', kind: 'team' });
      const plain = await r.call('GET', '/people');
      expect(plain.body.data[0]).not.toHaveProperty('capacityNow');
      const counted = await r.call('GET', '/people', { query: { include: 'counts' } });
      expect(counted.status).toBe(200);
      // "today" is 2026-12-04 under the fixed clock: Casey's later row has not started
      const by = Object.fromEntries(counted.body.data.map((row: { name: string; capacityNow: number | null; openAssignments: number }) => [row.name, [row.capacityNow, row.openAssignments]]));
      expect(by).toEqual({ Avery: [80, 0], Casey: [70, 0], Devon: [null, 0] });
      expect((await r.call('GET', '/people', { query: { include: 'nonsense' } })).status).toBe(422);
    } finally {
      await r.close();
    }
  });

  it('keeps people.email away from a token and away from the audit current body', async () => {
    const r = await refApp({ label: 'people-email' });
    try {
      const avery = await person(r, { name: 'Avery', kind: 'team', email: 'avery@example.test' });
      expect((await r.call('GET', `/people/${avery.id}`)).body.data.email).toBe('avery@example.test');
      const viaToken = await r.call('GET', `/people/${avery.id}`, { token: true });
      expect(viaToken.body.data).not.toHaveProperty('email');
      expect((await r.call('GET', '/people', { token: true })).body.data[0]).not.toHaveProperty('email');
      const written = await r.call('PATCH', `/people/${avery.id}`, { token: true, ifMatch: avery.version, body: { team: 'Core', reason: 'Team moved this quarter.' } });
      expect(written.status).toBe(200);
      expect(written.body.data).not.toHaveProperty('email');
      expect(etagOf(written.headers)).toBe(2);
      // a version conflict shows the current body without the email too
      const stale = await r.call('PATCH', `/people/${avery.id}`, { token: true, ifMatch: avery.version, body: { team: 'Other', reason: 'Another change attempt.' } });
      expect(stale.status).toBe(409);
      expect(JSON.stringify(stale.body)).not.toContain('avery@example.test');
    } finally {
      await r.close();
    }
  });
});
