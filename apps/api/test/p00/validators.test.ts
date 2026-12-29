import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { INDEXES, PlanDate, Timestamp, buildValidator, n, text, toMongoJsonSchema } from '@pp/schema';
import type { IndexDeclaration } from '@pp/schema';
import { applyValidators, ensureIndexes } from '../../src/db/setup.ts';
import { createTestDb, dropTestDbs } from '../support/testdb.ts';

let db: Db;
beforeAll(async () => {
  db = await createTestDb('val');
});
afterAll(async () => {
  await dropTestDbs();
});

// A sample stored shape with the constructs DM-003 names: enum, nullable, nested array, date regex, union, code-point text.
const Sample = z.strictObject({
  _id: z.string(),
  kind: z.enum(['alpha', 'beta']),
  note: z.string().nullable(),
  startDate: PlanDate,
  when: Timestamp,
  title: text(5),
  amount: n(2),
  count: z.int().min(1).max(9).nullable(),
  items: z.array(z.strictObject({ id: z.string(), tags: z.array(z.string()).max(2) })).max(3),
  choice: z.union([z.strictObject({ t: z.literal('x'), v: z.int() }), z.strictObject({ t: z.literal('y'), w: z.string() })]),
});

const valid = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  _id: 'doc1', kind: 'alpha', note: null, startDate: '2027-02-28', when: new Date('2026-12-04T15:04:05.123Z'), title: 'abc', amount: 1.25,
  count: null, items: [{ id: 'i1', tags: ['a'] }], choice: { t: 'x', v: 3 }, ...extra,
});

describe('$jsonSchema generation', () => {
  it('P00-AC-06 [unit] turns a sample Zod schema (enum, nullable, nested array, date regex) into $jsonSchema; MongoDB accepts a valid and rejects an invalid document', async () => {
    const schema = toMongoJsonSchema(Sample);
    const asText = JSON.stringify(schema);
    // Mongo's dialect: bsonType, no $schema / format / const
    expect(asText).not.toMatch(/"\$schema"|"format"|"const"/);
    expect(schema.bsonType).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(asText).toContain('"bsonType":"date"');

    await db.createCollection('sample', { validator: buildValidator(Sample), validationLevel: 'strict', validationAction: 'error' });
    const sample = db.collection('sample');
    await sample.insertOne(valid()); // accepted
    await sample.insertOne(valid({ _id: 'doc2', note: 'n', count: 5, choice: { t: 'y', w: 'w' }, title: '😀😀😀😀😀' })); // nullables, other union branch, 5 code points

    const rejected: [string, Record<string, unknown>][] = [
      ['enum value', valid({ _id: 'r1', kind: 'gamma' })],
      ['null in a non-nullable field', valid({ _id: 'r2', title: null })],
      ['date regex', valid({ _id: 'r3', startDate: '2027-2-8' })],
      ['wrong type for a date field', valid({ _id: 'r4', when: '2026-12-04T15:04:05.123Z' })],
      ['nested array item missing a field', valid({ _id: 'r5', items: [{ id: 'i1' }] })],
      ['nested array too long', valid({ _id: 'r6', items: [{ id: 'a', tags: ['1', '2', '3'] }] })],
      ['nested array of nested array bound', valid({ _id: 'r7', items: [1, 2, 3, 4].map((i) => ({ id: String(i), tags: [] })) })],
      ['union with neither branch', valid({ _id: 'r8', choice: { t: 'z' } })],
      ['union branch with the wrong field', valid({ _id: 'r9', choice: { t: 'x', w: 'no' } })],
      ['integer range', valid({ _id: 'r10', count: 10 })],
      ['unknown field (additionalProperties: false)', valid({ _id: 'r11', extra: 1 })],
      ['over-long text counted in code points', valid({ _id: 'r12', title: '😀😀😀😀😀😀' })],
      ['missing required field', (() => { const d = valid({ _id: 'r13' }); delete d.kind; return d; })()],
      ['non-numeric amount', valid({ _id: 'r14', amount: 'x' })],
    ];
    for (const [label, doc] of rejected) {
      const error = await sample.insertOne(doc).catch((e: { code?: number }) => e);
      expect((error as { code?: number }).code, label).toBe(121); // DocumentValidationFailure
    }
    expect(await sample.countDocuments()).toBe(2);
  });
});

describe('setup functions', () => {
  it('P00-AC-11 [unit] ensureIndexes(db) and applyValidators(db) accept any database handle and are idempotent on an empty collection set', async () => {
    const empty = await createTestDb('setup');
    await ensureIndexes(empty);
    await ensureIndexes(empty); // second run: no error, no change
    await applyValidators(empty);
    await applyValidators(empty);
    // OWN-D24: the rank is not unique, so no declaration creates `projects_rank_unique` (the empty set no longer creates the projects collection at all)
    expect(INDEXES.filter((i) => i.name === 'projects_rank_unique')).toHaveLength(0);
    expect((await empty.listCollections({ name: 'projects' }).toArray()).length === 0 || !(await empty.collection('projects').indexes()).some((i) => i.name === 'projects_rank_unique')).toBe(true);

    // injected declarations and validators, applied twice
    const goalsName: IndexDeclaration = { collection: 'goals', name: 'goals_name', keys: { name: 1 }, options: { unique: true } };
    const declarations: IndexDeclaration[] = [goalsName];
    await ensureIndexes(empty, declarations);
    await ensureIndexes(empty, declarations);
    await applyValidators(empty, { goals: z.strictObject({ _id: z.string(), name: z.string() }) });
    await applyValidators(empty, { goals: z.strictObject({ _id: z.string(), name: z.string() }) });
    const bad = await empty.collection('goals').insertOne({ _id: 'g', name: 5 } as never).catch((e: { code?: number }) => e);
    expect((bad as { code?: number }).code).toBe(121);
    // a changed definition under an existing name fails loudly and nothing is dropped
    await expect(ensureIndexes(empty, [{ ...goalsName, keys: { name: -1 } }])).rejects.toThrow(/different definition/);
    expect((await empty.collection('goals').indexes()).some((i) => i.name === 'goals_name')).toBe(true);
  });
});
