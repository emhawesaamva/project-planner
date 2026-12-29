// Every text a caller can store, read off the entity registry itself (the create and patch shapes of every operation entity),
// so a field joins the sweeps that use this list the day its schema has it: SEC-300..303 (`test/security/input-validation`)
// and SEC-330 (`e2e/p14-security/xss-corpus`). An id, an enumeration, a plan date and a month are no free text.
import { z } from 'zod';
import { PRODUCTION_ENTITIES } from '../../src/entities/index.ts';

type Json = Record<string, unknown>;

export interface StoredText {
  /** The entity (its collection name). */
  entity: string;
  /** The path inside the document: `name`, `closure.outcome`, `externalRefs[].note`. */
  path: string;
  /** Markdown keeps its line breaks and is drawn by `<Markdown>`; a line is one line of plain text. */
  kind: 'markdown' | 'line';
  /** The pattern the schema declares, when a text must have a shape (a key, a tag, an address). */
  pattern: string | null;
}

const ID = /^\^[a-z]{3}_/;
const DAY_OR_MONTH = /\\d\{4\}|20\\d\\d/;

/** The string leaves of a JSON Schema, with their paths. `null` members, ids, enumerations, days and months are left out. */
export function textLeaves(schema: Json, path = ''): { path: string; maxLength: number | null; pattern: string | null }[] {
  const out: { path: string; maxLength: number | null; pattern: string | null }[] = [];
  for (const branch of [...((schema.anyOf as Json[]) ?? []), ...((schema.oneOf as Json[]) ?? []), ...((schema.allOf as Json[]) ?? [])]) out.push(...textLeaves(branch, path));
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes('string') && schema.enum === undefined && schema.const === undefined) {
    const pattern = typeof schema.pattern === 'string' ? schema.pattern : null;
    if (pattern === null || !(ID.test(pattern) || DAY_OR_MONTH.test(pattern))) out.push({ path, maxLength: typeof schema.maxLength === 'number' ? schema.maxLength : null, pattern });
  }
  for (const [key, value] of Object.entries((schema.properties as Json) ?? {})) out.push(...textLeaves(value as Json, path === '' ? key : `${path}.${key}`));
  if (schema.items) out.push(...textLeaves(schema.items as Json, `${path}[]`));
  return out;
}

export const jsonSchemaOfInput = (schema: z.ZodType): Json => z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Json;

/** A member with no declared pattern or length still counts: what is not known to be an id or a day is text. */
export function storedTexts(): StoredText[] {
  const found = new Map<string, StoredText>();
  for (const entity of PRODUCTION_ENTITIES.names()) {
    const def = PRODUCTION_ENTITIES.get(entity);
    if (!def) continue;
    for (const schema of [def.createSchema, def.patchSchema]) {
      for (const leaf of textLeaves(jsonSchemaOfInput(schema))) {
        found.set(`${entity}.${leaf.path}`, { entity, path: leaf.path, kind: leaf.maxLength === 20_000 ? 'markdown' : 'line', pattern: leaf.pattern });
      }
    }
  }
  return [...found.values()].sort((a, b) => `${a.entity}.${a.path}`.localeCompare(`${b.entity}.${b.path}`));
}

/** What the item of an array, or a nested object, needs beside the text under test to be a valid one. */
const SIBLINGS: Readonly<Record<string, Json>> = {
  'capacity[]': { from: null, percent: 50 },
  'externalRefs[]': { system: 'jira', key: 'KEY-1', url: null, note: null },
  'horizonNotes[]': { month: '2027-01' },
  closure: { date: '2026-12-01' },
};

/** `{ closure: { outcome: value } }` for `closure.outcome`; an array member gets one item, with the siblings it needs. */
export function patchFor(path: string, value: unknown): Json {
  const [head, ...tail] = path.split('.') as [string, ...string[]];
  const array = head.endsWith('[]');
  if (tail.length > 0 && SIBLINGS[head] === undefined) throw new Error(`stored-text: say in SIBLINGS what ${head} needs beside ${tail.join('.')}`);
  const inner = tail.length > 0 ? { ...SIBLINGS[head], ...patchFor(tail.join('.'), value) } : value;
  return { [array ? head.slice(0, -2) : head]: array ? [inner] : inner };
}

/** The value at a path of a stored document (the first item of an array). */
export function valueAt(doc: Json, path: string): unknown {
  let at: unknown = doc;
  for (const part of path.split('.')) {
    const array = part.endsWith('[]');
    at = (at as Json | null | undefined)?.[array ? part.slice(0, -2) : part];
    if (array) at = (at as unknown[] | undefined)?.[0];
  }
  return at;
}

/** The operations that make one record of every operation entity, in one change set (`@` references, API-132). A new entity fails the sweeps until it is here. */
export function oneOfEach(suffix = ''): Json[] {
  return [
    { op: 'create', entity: 'goals', tempId: 'goals', data: { name: `Goal${suffix}`, color: '#2a78d6' } },
    { op: 'create', entity: 'groups', tempId: 'groups', data: { name: `Group${suffix}` } },
    { op: 'create', entity: 'people', tempId: 'people', data: { name: `Person${suffix}`, kind: 'team' } },
    { op: 'create', entity: 'events', tempId: 'events', data: { name: `Window${suffix}`, kind: 'other', start: '2027-01-11', finish: '2027-01-15', scope: 'all' } },
    { op: 'create', entity: 'projects', tempId: 'projects', data: { key: `one-of-each${suffix.toLowerCase()}`, title: `Project${suffix}`, lifecycle: 'active', startDate: '2026-11-02', sizeDays: 5 } },
    { op: 'create', entity: 'milestones', tempId: 'milestones', data: { projectId: '@projects', name: `Milestone${suffix}`, date: '2027-03-12' } },
    { op: 'create', entity: 'tasks', tempId: 'tasks', data: { projectId: '@projects', name: `Task${suffix}`, milestoneId: '@milestones' } },
    { op: 'create', entity: 'waits', tempId: 'waits', data: { projectId: '@projects', name: `Wait${suffix}`, startDate: '2026-11-04', days: 1 } },
    { op: 'create', entity: 'assignments', tempId: 'assignments', data: { projectId: '@projects', personId: '@people', allocationPercent: 40 } },
    { op: 'create', entity: 'dependencies', tempId: 'dependencies', data: { projectId: '@projects', type: 'vendor', title: `Dependency${suffix}` } },
    { op: 'create', entity: 'attachments', tempId: 'attachments', data: { projectId: '@projects', title: `Attachment${suffix}`, url: 'https://example.test/doc', kind: 'link' } },
  ];
}
