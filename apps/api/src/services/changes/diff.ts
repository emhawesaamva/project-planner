// DM-850, DM-851: audit diffs and the redaction of secret paths. Pure functions over stored documents.
import { SECRET_PATHS, SECRET_PLACEHOLDER } from '@pp/schema';
import type { StoredDoc } from './entity-def.ts';

export interface DiffItem {
  path: string;
  before: unknown;
  after: unknown;
}

/** Fields never in a diff: the record carries `versionAfter`, `at` and `actor` instead (DM-850 (e)). */
const COMMON_ROOT = new Set(['_id', 'version', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy']);

export function pointer(segments: readonly string[]): string {
  return segments.map((segment) => `/${segment.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
}

/** A JSON value: Dates become ISO strings; nothing else changes (DM-850 (c)). */
export function toJson(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toJson);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, toJson(inner)]));
  return value;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, inner]) => [key, canonical(inner)]));
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function withoutCommon(doc: StoredDoc): Record<string, unknown> {
  return Object.fromEntries(Object.entries(doc).filter(([key]) => !COMMON_ROOT.has(key)));
}

/** Recursive leaf diff; arrays are compared and recorded whole (DM-850 (a), (b)). */
function walk(before: unknown, after: unknown, segments: string[], out: DiffItem[], ignored: ReadonlySet<string>): void {
  const here = pointer(segments);
  if (ignored.has(here)) return;
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of [...keys].sort()) walk(before[key], after[key], [...segments, key], out, ignored);
    return;
  }
  if (!equal(before, after)) out.push({ path: here, before: before === undefined ? null : before, after: after === undefined ? null : after });
}

export function diffUpdate(before: StoredDoc, after: StoredDoc, derivedPaths: readonly string[] = []): DiffItem[] {
  const out: DiffItem[] = [];
  const b = toJson(withoutCommon(before)) as Record<string, unknown>;
  const a = toJson(withoutCommon(after)) as Record<string, unknown>;
  walk(b, a, [], out, new Set(derivedPaths));
  return out;
}

export const diffCreate = (doc: StoredDoc): DiffItem[] => [{ path: '', before: null, after: toJson(withoutCommon(doc)) }];
export const diffDelete = (doc: StoredDoc): DiffItem[] => [{ path: '', before: toJson(withoutCommon(doc)), after: null }];

// ---- secrets ------------------------------------------------------------------------------------------------------

export function secretPathsFor(entity: string, own?: readonly string[]): readonly string[] {
  return own ?? SECRET_PATHS[entity] ?? [];
}

/** Replaces the value at each secret path inside a JSON value with the placeholder. */
export function redactDocument(value: unknown, secretPaths: readonly string[]): unknown {
  if (secretPaths.length === 0) return value;
  const clone = structuredClone(value);
  for (const path of secretPaths) {
    const segments = path.split('/').slice(1).map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));
    let node: unknown = clone;
    for (const segment of segments.slice(0, -1)) node = isPlainObject(node) ? node[segment] : undefined;
    const last = segments.at(-1);
    if (isPlainObject(node) && last !== undefined && last in node) node[last] = SECRET_PLACEHOLDER;
  }
  return clone;
}

/** Applies DM-851 to a diff: a path on or under a secret path hides both sides; a parent path hides what is nested. */
export function redactDiff(diff: readonly DiffItem[], secretPaths: readonly string[]): DiffItem[] {
  return diff.map((item) => {
    for (const secret of secretPaths) {
      if (item.path === secret || item.path.startsWith(`${secret}/`)) return { path: item.path, before: SECRET_PLACEHOLDER, after: SECRET_PLACEHOLDER };
    }
    const nested = secretPaths.filter((secret) => item.path === '' || secret.startsWith(`${item.path}/`)).map((secret) => secret.slice(item.path.length));
    if (nested.length === 0) return item;
    return { path: item.path, before: redactDocument(item.before, nested), after: redactDocument(item.after, nested) };
  });
}
