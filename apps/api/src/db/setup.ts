// OPS-270, DM-003, DM-004: setup functions take an explicit `Db` handle and read no global database name.
import type { Db, IndexDescription } from 'mongodb';
import { ALL_INDEXES, buildValidator, VALIDATORS } from '@pp/schema';
import type { IndexDeclaration, Validators } from '@pp/schema';

function sameKeys(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(Object.entries(a)) === JSON.stringify(Object.entries(b));
}

/** Whether an existing index has the declared keys, uniqueness, collation and partial filter (shared with `pp verify`). */
export function indexMatchesDeclaration(found: IndexDescription, declaration: IndexDeclaration): boolean {
  return (
    sameKeys(found.key as Record<string, unknown>, declaration.keys) &&
    Boolean(found.unique) === Boolean(declaration.options.unique) &&
    JSON.stringify(found.collation ? { locale: (found.collation as { locale: string }).locale, strength: (found.collation as { strength: number }).strength } : null) === JSON.stringify(declaration.options.collation ?? null) &&
    JSON.stringify(found.partialFilterExpression ?? null) === JSON.stringify(declaration.options.partialFilterExpression ?? null)
  );
}

/**
 * Creates the declared indexes that are missing (DM-004). Idempotent. An existing index with the declared name but a
 * different definition fails loudly; an index is never dropped.
 */
export async function ensureIndexes(db: Db, declarations: readonly IndexDeclaration[] = ALL_INDEXES): Promise<void> {
  for (const declaration of declarations) {
    const exists = (await db.listCollections({ name: declaration.collection }).toArray()).length > 0;
    if (exists) {
      const current = (await db.collection(declaration.collection).indexes()) as IndexDescription[];
      const found = current.find((index) => index.name === declaration.name);
      if (found) {
        const same = indexMatchesDeclaration(found, declaration);
        if (!same) {
          throw new Error(`index ${declaration.collection}.${declaration.name} exists with a different definition; refusing to change it`);
        }
        continue;
      }
    }
    await db.collection(declaration.collection).createIndex(declaration.keys, { name: declaration.name, ...declaration.options });
  }
}

/**
 * Applies the generated `$jsonSchema` validators with `validationLevel: strict`, `validationAction: error`
 * (DM-003). Idempotent: `collMod` re-applies the same document.
 */
export async function applyValidators(
  db: Db,
  validators: Validators = VALIDATORS,
): Promise<void> {
  for (const [name, schema] of Object.entries(validators)) {
    const validator = buildValidator(schema);
    const exists = (await db.listCollections({ name }).toArray()).length > 0;
    if (exists) {
      await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' });
    } else {
      await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' });
    }
  }
}
