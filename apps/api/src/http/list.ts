// API-051..058: the list grammar. The adapter parses `limit`, `cursor`, `sort`, filters, `q`, `fields`, `expand`, `compact`
// and `count` once, from the operation's `ListSpec`; handlers receive the parsed form (`OperationInput.list`) and the
// adapter shapes the response (`fields`, `compact`). A pure module: no database, no HTTP objects.
import { createHash } from 'node:crypto';
import { isRealPlanDate } from '@pp/schema';
import { DomainError, validationError } from '../problem/problem.ts';
import type { ProblemError } from '../problem/problem.ts';

/** `plandate` is a `YYYY-MM-DD` string compared as text (DM-012); `date` is a timestamp or day converted to a `Date`. */
export type FilterType = 'string' | 'number' | 'boolean' | 'date' | 'plandate';

export interface ListFilterSpec {
  type: FilterType;
  /** Enum values when the filter is an enum (validated; an unknown value is a 422). */
  values?: readonly string[];
  /** `.null=true|false` is accepted. */
  nullable?: boolean;
}

export interface ListSpec {
  /** Fields the caller may sort by; each must be present on every document (nullable sort keys are not supported yet). */
  sortable: readonly string[];
  /** Default `sort` value, e.g. `name`. The implicit final key `id` ascending is always added (API-052). */
  defaultSort: string;
  /** Sortable fields that hold timestamps or plan dates, so cursor values convert back to Dates. */
  dateFields?: readonly string[];
  filters: Readonly<Record<string, ListFilterSpec>>;
  /** Fields searched by the `q` parameter (case- and diacritic-insensitive substring). Omit when `q` is not offered. */
  textFields?: readonly string[];
  /** Names accepted by `expand`. */
  expandable?: readonly string[];
  /** Members of the item that hold Markdown, truncated by `compact` (API-058 (3)). */
  mdFields?: readonly string[];
}

export type FilterOp = 'in' | 'gte' | 'lte' | 'gt' | 'lt' | 'null';

export interface ParsedFilter {
  field: string;
  op: FilterOp;
  values: (string | number | boolean | Date)[];
}

export interface ParsedList {
  limit: number;
  /** The decoded cursor: sort values of the last row followed by its id, or null on the first page. */
  after: unknown[] | null;
  sort: { field: string; direction: 1 | -1 }[];
  filters: ParsedFilter[];
  q: string | null;
  fields: string[] | null;
  expand: string[];
  compact: boolean;
  count: boolean;
  /** The operation name and the normalised sort, for the cursor the handler's page ends with. */
  operation: string;
  sortKey: string;
  /** Canonical filter string used in the cursor hash. */
  filterKey: string;
}

export const GRAMMAR_KEYS = ['limit', 'cursor', 'sort', 'fields', 'expand', 'compact', 'count', 'q'] as const;
const FILTER_SUFFIXES = ['gte', 'lte', 'gt', 'lt', 'null'] as const;
const MAX_FILTER_VALUES = 50;
const DEFAULT_LIMIT = 50;

// ---- cursor (API-051) ---------------------------------------------------------------------------------------------

const filterHash = (filterKey: string): string => createHash('sha256').update(filterKey).digest('hex').slice(0, 6);

/** `base64url` of `{"after":[...],"f":...,"k":"list","o":...,"s":...,"v":1}`, keys in that order, no whitespace. */
export function encodeCursor(input: { operation: string; sortKey: string; filterKey: string; after: unknown[] }): string {
  const payload = `{"after":${JSON.stringify(input.after)},"f":${JSON.stringify(filterHash(input.filterKey))},"k":"list","o":${JSON.stringify(input.operation)},"s":${JSON.stringify(input.sortKey)},"v":1}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

function invalidCursor(detail: string): DomainError {
  return new DomainError('invalid_cursor', { detail, errors: [{ source: 'query', path: 'cursor', code: 'invalid_cursor', message: 'The cursor is not valid for this request.' }] });
}

/** Decodes and checks a cursor against this request: wrong kind, operation, sort or filters, or malformed, is `invalid_cursor`. */
export function decodeCursor(cursor: string, expected: { operation: string; sortKey: string; filterKey: string }): unknown[] {
  let parsed: unknown;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error('alphabet');
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor('The cursor is malformed.');
  }
  const record = parsed as { after?: unknown; f?: unknown; k?: unknown; o?: unknown; s?: unknown; v?: unknown } | null;
  if (!record || typeof record !== 'object' || record.k !== 'list' || record.v !== 1 || !Array.isArray(record.after) || record.after.length < 2) {
    throw invalidCursor('The cursor is not a list cursor.');
  }
  if (record.o !== expected.operation || record.s !== expected.sortKey || record.f !== filterHash(expected.filterKey)) {
    throw invalidCursor('The cursor belongs to a different operation, sort or filter.');
  }
  // SEC-301 (OWN-D160): the cursor comes back from the client, so its values are input. One value for every sort key, each a plain value and
  // the id a text: an object here would reach the query as an operator.
  const after = record.after as unknown[];
  const plain = after.every((value) => value === null || ['string', 'number', 'boolean'].includes(typeof value));
  if (!plain || after.length !== expected.sortKey.split(',').length || typeof after.at(-1) !== 'string') throw invalidCursor('The cursor is malformed.');
  return record.after;
}

// ---- parsing ------------------------------------------------------------------------------------------------------

const error = (path: string, code: string, message: string, params?: Record<string, unknown>): ProblemError => ({
  source: 'query',
  path,
  code,
  message,
  ...(params ? { params } : {}),
});

const split = (value: string): string[] => value.split(',').map((part) => part.trim()).filter((part) => part !== '');

function coerce(spec: ListFilterSpec, raw: string): { ok: true; value: string | number | boolean | Date } | { ok: false; code: string; message: string } {
  switch (spec.type) {
    case 'number': {
      const value = Number(raw);
      return raw.trim() !== '' && Number.isFinite(value) ? { ok: true, value } : { ok: false, code: 'invalid_type', message: 'Expected a number.' };
    }
    case 'boolean':
      return raw === 'true' || raw === 'false' ? { ok: true, value: raw === 'true' } : { ok: false, code: 'invalid_value', message: 'Expected true or false.' };
    case 'date': {
      const value = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/.test(raw) && isRealPlanDate(raw.slice(0, 10)) ? new Date(raw) : new Date(Number.NaN); // SEC-303: 02-30 is no day, and `Date` would read it as 03-02
      return Number.isNaN(value.getTime()) ? { ok: false, code: 'invalid_format', message: 'Expected a date (YYYY-MM-DD) or timestamp.' } : { ok: true, value };
    }
    case 'plandate':
      return isRealPlanDate(raw) ? { ok: true, value: raw } : { ok: false, code: 'invalid_format', message: 'Expected a plan date (YYYY-MM-DD).' };
    default:
      if (spec.values && !spec.values.includes(raw)) return { ok: false, code: 'invalid_value', message: 'Not one of the allowed values.' };
      return { ok: true, value: raw };
  }
}

export interface ParseListOptions {
  operation: string;
  spec: ListSpec;
  /** Query keys the operation's own `input.query` schema handles; they are not filters and not errors. */
  extraKeys: readonly string[];
  /** The `fields` the item can carry, to reject an unknown name (API-055). */
  itemFields: readonly string[];
}

export interface ListSplit {
  list: ParsedList;
  /** The query keys left for the operation's own `input.query` schema. */
  rest: Record<string, string>;
}

/** Parses the grammar out of a raw query. Collects every error and throws one 422 (API-063). */
export function parseList(raw: Readonly<Record<string, string>>, options: ParseListOptions): ListSplit {
  const { spec, operation } = options;
  const errors: ProblemError[] = [];
  const rest: Record<string, string> = {};

  // limit (API-051): 1-200, default 50; 1-50 when expand is used
  let limit = DEFAULT_LIMIT;
  const expand = raw.expand === undefined ? [] : split(raw.expand);
  if (raw.limit !== undefined) {
    const value = Number(raw.limit);
    if (!/^-?\d+$/.test(raw.limit)) errors.push(error('limit', 'invalid_type', 'limit must be an integer.', { expected: 'int' }));
    else if (value < 1) errors.push(error('limit', 'too_small', 'limit must be at least 1.', { minimum: 1, origin: 'number' }));
    else if (value > 200) errors.push(error('limit', 'too_big', 'limit must be at most 200.', { maximum: 200, origin: 'number' }));
    else if (expand.length > 0 && value > 50) errors.push(error('limit', 'too_big', 'limit must be at most 50 when expand is used.', { maximum: 50, origin: 'number' }));
    else limit = value;
  }
  if (expand.length > 0 && limit > 50) limit = 50;

  const allowedExpand = spec.expandable ?? [];
  for (const name of expand) {
    if (!allowedExpand.includes(name)) errors.push(error('expand', 'invalid_value', `Unknown expansion "${name}".`, { values: [...allowedExpand].join(',') }));
  }

  // sort (API-052)
  const sortText = raw.sort !== undefined && raw.sort !== '' ? raw.sort : spec.defaultSort;
  const sort: { field: string; direction: 1 | -1 }[] = [];
  for (const part of split(sortText)) {
    const direction = part.startsWith('-') ? -1 : 1;
    const field = part.replace(/^[-+]/, '');
    if (!spec.sortable.includes(field)) errors.push(error('sort', 'unknown_sort_field', `"${field}" is not a sortable field.`));
    else if (!sort.some((entry) => entry.field === field)) sort.push({ field, direction });
  }
  sort.push({ field: 'id', direction: 1 }); // the implicit final key
  const sortKey = sort.map((entry) => `${entry.direction === -1 ? '-' : ''}${entry.field}`).join(',');

  // fields (API-055)
  let fields: string[] | null = null;
  if (raw.fields !== undefined) {
    fields = split(raw.fields);
    for (const name of fields) {
      if (!options.itemFields.includes(name.split('.')[0] ?? '')) errors.push(error('fields', 'unknown_field', `"${name}" is not a field of this resource.`));
    }
  }

  const bool = (key: 'compact' | 'count'): boolean => {
    const value = raw[key];
    if (value === undefined) return false;
    if (value !== 'true' && value !== 'false') errors.push(error(key, 'invalid_value', `${key} must be true or false.`));
    return value === 'true';
  };
  const compact = bool('compact');
  const count = bool('count');

  // q (API-053)
  let q: string | null = null;
  if (raw.q !== undefined) {
    if (!spec.textFields || spec.textFields.length === 0) errors.push(error('q', 'unknown_filter', 'This list has no text search.'));
    else if (raw.q.length > 200) errors.push(error('q', 'too_big', 'q is limited to 200 characters.', { maximum: 200, origin: 'string' }));
    else q = raw.q;
  }

  // filters (API-053): `a=x,y`, `a.gte`, `a.null`; anything else that is not the operation's own parameter is unknown
  const filters: ParsedFilter[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if ((GRAMMAR_KEYS as readonly string[]).includes(key)) continue;
    if (options.extraKeys.includes(key)) {
      rest[key] = value;
      continue;
    }
    const dot = key.lastIndexOf('.');
    const base = dot === -1 ? key : key.slice(0, dot);
    const suffix = dot === -1 ? null : key.slice(dot + 1);
    const filter = spec.filters[base];
    if (!filter || (suffix !== null && !(FILTER_SUFFIXES as readonly string[]).includes(suffix))) {
      errors.push(error(key, 'unknown_filter', `"${key}" is not a filter of this list.`));
      continue;
    }
    if (suffix === null) {
      const parts = split(value);
      if (parts.length > MAX_FILTER_VALUES) {
        errors.push(error(key, 'too_big', `At most ${MAX_FILTER_VALUES} values are allowed.`, { maximum: MAX_FILTER_VALUES, origin: 'array' }));
        continue;
      }
      const values: ParsedFilter['values'] = [];
      for (const part of parts) {
        const result = coerce(filter, part);
        if (result.ok) values.push(result.value);
        else errors.push(error(key, result.code, result.message));
      }
      if (parts.length > 0) filters.push({ field: base, op: 'in', values });
    } else if (suffix === 'null') {
      if (!filter.nullable) errors.push(error(key, 'unknown_filter', `"${base}" cannot be null.`));
      else if (value !== 'true' && value !== 'false') errors.push(error(key, 'invalid_value', 'Expected true or false.'));
      else filters.push({ field: base, op: 'null', values: [value === 'true'] });
    } else if (filter.type !== 'number' && filter.type !== 'date' && filter.type !== 'plandate') {
      errors.push(error(key, 'unknown_filter', `"${base}" has no range filters.`));
    } else {
      const result = coerce(filter, value);
      if (result.ok) filters.push({ field: base, op: suffix as FilterOp, values: [result.value] });
      else errors.push(error(key, result.code, result.message));
    }
  }

  const filterKey = canonicalFilterKey(filters, q);
  let after: unknown[] | null = null;
  if (raw.cursor !== undefined && errors.length === 0) after = decodeCursor(raw.cursor, { operation, sortKey, filterKey });
  if (errors.length > 0) throw validationError(errors);

  return { list: { limit, after, sort, filters, q, fields, expand, compact, count, operation, sortKey, filterKey }, rest };
}

/** A stable text for the filters so the cursor hash does not depend on parameter order. */
export function canonicalFilterKey(filters: readonly ParsedFilter[], q: string | null): string {
  const parts = filters.map((filter) => `${filter.field}.${filter.op}=${filter.values.map((v) => (v instanceof Date ? v.toISOString() : String(v))).sort().join(',')}`).sort();
  if (q !== null) parts.push(`q=${q}`);
  return parts.join('&');
}

// ---- response shaping (API-055, API-058) ---------------------------------------------------------------------------

const ALWAYS_KEPT = ['id', 'version'];
const TIMESTAMP_MEMBERS = ['createdAt', 'createdBy', 'updatedAt', 'updatedBy'];
const MD_LIMIT = 500;

function pick(row: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of [...ALWAYS_KEPT, ...fields]) {
    const [head, ...tail] = name.split('.');
    if (head === undefined || !(head in row)) continue;
    if (tail.length === 0) {
      out[head] = row[head];
    } else if (row[head] && typeof row[head] === 'object' && !Array.isArray(row[head])) {
      const nested = (out[head] ?? {}) as Record<string, unknown>;
      const value = pick(row[head] as Record<string, unknown>, [tail.join('.')]);
      delete value.id;
      delete value.version;
      out[head] = { ...nested, ...value };
    }
  }
  return out;
}

const isEmpty = (value: unknown): boolean =>
  value === null || (Array.isArray(value) && value.length === 0) || (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0);

/** API-058 (1)-(3), (5) on one row: empty members and timestamps go, long Markdown is cut; the cut paths are returned. */
export function compactRow(row: Record<string, unknown>, mdFields: readonly string[], prefix: string, truncated: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (ALWAYS_KEPT.includes(key)) {
      out[key] = value;
      continue;
    }
    if (TIMESTAMP_MEMBERS.includes(key) || isEmpty(value)) continue;
    if (mdFields.includes(key) && typeof value === 'string' && value.length > MD_LIMIT) {
      out[key] = `${value.slice(0, MD_LIMIT)}…`;
      truncated.push(`${prefix}/${key}`);
      continue;
    }
    out[key] = value;
  }
  return out;
}

/** Applies `fields` then `compact` to the rows of a list response body; `meta.truncated` records the cut Markdown. */
export function shapeListBody(body: { data?: unknown; meta?: Record<string, unknown> }, list: ParsedList, spec: ListSpec): void {
  if (!Array.isArray(body.data)) return;
  const truncated: string[] = [];
  body.data = body.data.map((row: Record<string, unknown>, index) => {
    let shaped = row;
    if (list.fields) shaped = pick(shaped, list.fields);
    if (list.compact) shaped = compactRow(shaped, spec.mdFields ?? [], `/data/${index}`, truncated);
    return shaped;
  });
  if (list.compact) body.meta = { ...(body.meta ?? {}), ...(truncated.length > 0 ? { truncated } : {}) };
}
