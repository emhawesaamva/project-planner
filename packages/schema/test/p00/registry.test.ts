import { describe, expect, it } from 'vitest';
import { CHILD_COLLECTIONS, COLLECTION_NAMES, EMBEDDED_RECORDS, INDEXES, PLAN_COLLECTIONS, SYSTEM_COLLECTIONS, VALIDATORS } from '../../src/index.ts';

describe('collection registry', () => {
  it('P00-AC-10 [unit] equals the DM-001 list exactly; children are separate collections; only two record arrays are embedded', () => {
    const dm001 = [
      'settings', 'users', 'apiTokens', 'people', 'goals', 'groups', 'projects', 'milestones', 'tasks', 'assignments',
      'dependencies', 'waits', 'events', 'proposals', 'savedViews', 'auditLog', 'attachments',
      'sessions', 'changeSets', 'changeFeed', 'counters', 'idempotencyKeys', 'loginAttempts', 'userIdentities', 'migrations', 'systemEvents',
    ];
    expect([...COLLECTION_NAMES].sort()).toEqual([...dm001].sort());
    expect(COLLECTION_NAMES).toHaveLength(26);
    expect(PLAN_COLLECTIONS).toHaveLength(17);
    expect(SYSTEM_COLLECTIONS).toHaveLength(9);
    expect(new Set(COLLECTION_NAMES).size).toBe(26);
    // DM-901: children are collections of their own, never embedded
    expect([...CHILD_COLLECTIONS].sort()).toEqual(['assignments', 'attachments', 'dependencies', 'milestones', 'tasks', 'waits']);
    for (const child of CHILD_COLLECTIONS) expect(COLLECTION_NAMES).toContain(child);
    for (const record of EMBEDDED_RECORDS) expect(CHILD_COLLECTIONS as readonly string[]).not.toContain(record.path);
    // DM-902: exactly these two embedded record arrays
    expect(EMBEDDED_RECORDS.map((e) => `${e.collection}.${e.path}`).sort()).toEqual([
      'people.capacity', 'proposals.operations',
    ]);
    // declared indexes and validators only reference registered collections
    for (const index of INDEXES) expect(COLLECTION_NAMES).toContain(index.collection);
    for (const name of Object.keys(VALIDATORS)) expect(COLLECTION_NAMES).toContain(name);
  });
});
