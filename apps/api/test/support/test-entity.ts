// A test-only operation entity (canon gap 19): `testItems` exists only in test code, so the change-set core, audit,
// feed and idempotency can be proven before any plan entity exists. It is never registered in production code.
import { z } from 'zod';
import { AuditEntityType, makeAuditSchema } from '@pp/schema';
import type { Db } from 'mongodb';
import { idPattern } from '@pp/schema';
import { createEntityRegistry } from '../../src/services/changes/entity-def.ts';
import type { EntityDef, StoredDoc } from '../../src/services/changes/entity-def.ts';
import { applyValidators } from '../../src/db/setup.ts';
import { runMigrations } from '../../src/db/migrations.ts';

const createShape = {
  title: z.string().min(1).max(50),
  count: z.int().min(0).max(100).optional(),
  note: z.string().max(100).nullable().optional(),
  tags: z.array(z.string().max(20)).max(5).optional(),
  apiSecret: z.string().max(100).optional(),
  projectId: z.string().nullable().optional(),
};

export const testItemsDef: EntityDef = {
  entity: 'testItems',
  collection: 'testItems',
  idPrefix: 'gol',
  createSchema: z.strictObject(createShape),
  patchSchema: z.strictObject(createShape).partial(),
  stored: z.strictObject({
    _id: z.string(),
    version: z.int().min(1),
    createdAt: z.string(),
    createdBy: z.string(),
    updatedAt: z.string(),
    updatedBy: z.string(),
    ...createShape,
    nextChildNumber: z.int().min(1).optional(),
  }),
  projectIdOf: (doc: StoredDoc) => (typeof doc.projectId === 'string' ? doc.projectId : null),
  label: (doc: StoredDoc) => String(doc.title),
  secretPaths: ['/apiSecret'],
};

const childShape = { title: z.string().min(1).max(50), parentId: z.string().regex(idPattern('gol')) };

/** A child of `testItems`: creating or deleting one bumps its parent's version and counter (API-045). */
export const testChildrenDef: EntityDef = {
  entity: 'testChildren',
  collection: 'testChildren',
  idPrefix: 'mil',
  createSchema: z.strictObject(childShape),
  patchSchema: z.strictObject({ title: childShape.title }).partial(),
  stored: z.strictObject({ _id: z.string(), version: z.int().min(1), createdAt: z.string(), createdBy: z.string(), updatedAt: z.string(), updatedBy: z.string(), ...childShape }),
  projectIdOf: () => null,
  label: (doc: StoredDoc) => String(doc.title),
  touchParent: (doc, action) =>
    action === 'update' ? null : { entity: 'testItems', id: String(doc.parentId), field: 'parentId', patch: (parent) => ({ nextChildNumber: (typeof parent.nextChildNumber === 'number' ? parent.nextChildNumber : 1) + 1 }) },
};

export const testEntities = createEntityRegistry([testItemsDef, testChildrenDef]);

/** A migrated database whose audit validator also admits the test entity type (the production enum never names it). */
export async function migratedTestDb(db: Db): Promise<Db> {
  await runMigrations(db);
  await applyValidators(db, { auditLog: makeAuditSchema(['testItems', 'testChildren', ...AuditEntityType.options]) });
  await db.createCollection('testItems');
  await db.createCollection('testChildren');
  return db;
}
