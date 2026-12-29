// API-051..053: runs a parsed list against a collection with keyset pagination (stable under concurrent writes) and
// returns the page. Entities adopt it in their list handlers from P2 onward; it is generic over the collection.
import type { ClientSession, Collection, Document, Filter } from 'mongodb';
import { encodeCursor } from '../http/list.ts';
import type { ListSpec, ParsedList } from '../http/list.ts';
import type { PageInfo } from '../registry/types.ts';
import type { AccessContext } from './context.ts';

/** Letters with their diacritic variants, so `q=cafe` finds "Café" (API-053: case- and diacritic-insensitive). */
const FOLDS: ReadonlyMap<string, string> = (() => {
  const groups = new Map<string, Set<string>>();
  for (let code = 0x41; code <= 0x17f; code += 1) {
    const char = String.fromCodePoint(code);
    const base = char.normalize('NFD').charAt(0).toLowerCase();
    if (!/[a-z]/.test(base)) continue;
    (groups.get(base) ?? groups.set(base, new Set()).get(base))?.add(char.toLowerCase());
    groups.get(base)?.add(char.toUpperCase());
  }
  return new Map([...groups].map(([base, chars]) => [base, `[${[...chars].join('')}]`]));
})();

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function substringPattern(query: string): RegExp {
  const source = [...query.normalize('NFC')]
    .map((char) => {
      const base = char.normalize('NFD').charAt(0).toLowerCase();
      return FOLDS.get(base) ?? escapeRegex(char);
    })
    .join('');
  return new RegExp(source, 'i');
}

export interface ListQueryOptions<Row> {
  /** The caller (SEC-101): `base` holds what they may see. */
  access: AccessContext;
  list: ParsedList;
  spec: ListSpec;
  /** Always-applied conditions (visibility, `deletedAt: null`, a parent id). */
  base?: Filter<Document>;
  session?: ClientSession | undefined;
  /** Maps a stored document to the row returned in `data`. */
  toRow: (doc: Document) => Row;
  /** Compares strings case-insensitively in filters, keyset and sort (names of goals, groups, events). */
  collation?: { locale: string; strength: 1 | 2 | 3 };
  /** Filter names that are not stored names (`projectId` filters the `projectIds` array). */
  fieldMap?: Readonly<Record<string, string>>;
}

const mongoField = (field: string, map: Readonly<Record<string, string>> = {}): string => (field === 'id' ? '_id' : (map[field] ?? field));

export function filterOf(list: ParsedList, spec: ListSpec, base: Filter<Document> | undefined, fieldMap: Readonly<Record<string, string>> = {}): Filter<Document> {
  const clauses: Filter<Document>[] = base ? [base] : [];
  for (const filter of list.filters) {
    const field = mongoField(filter.field, fieldMap);
    if (filter.op === 'in') clauses.push({ [field]: { $in: filter.values } });
    else if (filter.op === 'null') clauses.push(filter.values[0] === true ? { [field]: null } : { [field]: { $ne: null } });
    else clauses.push({ [field]: { [`$${filter.op}`]: filter.values[0] } });
  }
  if (list.q !== null && spec.textFields) {
    const pattern = substringPattern(list.q);
    clauses.push({ $or: spec.textFields.map((field) => ({ [field]: pattern })) });
  }
  return clauses.length === 0 ? {} : { $and: clauses };
}

/** The keyset condition for rows after `after` under mixed sort directions (API-051). */
function afterOf(list: ParsedList, spec: ListSpec): Filter<Document> | null {
  if (!list.after) return null;
  const dateFields = new Set(spec.dateFields ?? []);
  const values = list.after.map((value, index) => {
    const field = list.sort[index]?.field ?? 'id';
    return dateFields.has(field) && typeof value === 'string' ? new Date(value) : value;
  });
  const ors: Filter<Document>[] = [];
  for (let depth = 0; depth < list.sort.length; depth += 1) {
    const clause: Record<string, unknown> = {};
    for (let before = 0; before < depth; before += 1) clause[mongoField(list.sort[before]?.field ?? '')] = values[before];
    const key = list.sort[depth] as { field: string; direction: 1 | -1 };
    clause[mongoField(key.field)] = { [key.direction === 1 ? '$gt' : '$lt']: values[depth] };
    ors.push(clause);
  }
  return { $or: ors };
}

export async function runList<Row>(collection: Collection<Document>, options: ListQueryOptions<Row>): Promise<{ rows: Row[]; page: PageInfo }> {
  const { list, spec } = options;
  const findOptions = { ...(options.session ? { session: options.session } : {}), ...(options.collation ? { collation: options.collation } : {}) };
  const where = filterOf(list, spec, options.base, options.fieldMap);
  const keyset = afterOf(list, spec);
  const query: Filter<Document> = keyset ? { $and: [where, keyset] } : where;
  const sort = Object.fromEntries(list.sort.map((entry) => [mongoField(entry.field), entry.direction]));
  const docs = await collection.find(query, findOptions).sort(sort).limit(list.limit + 1).toArray();
  const hasMore = docs.length > list.limit;
  const pageDocs = hasMore ? docs.slice(0, list.limit) : docs;
  const last = pageDocs.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeCursor({
          operation: list.operation,
          sortKey: list.sortKey,
          filterKey: list.filterKey,
          after: list.sort.map((entry) => {
            const value = (last as Document)[mongoField(entry.field)];
            return value instanceof Date ? value.toISOString() : value;
          }),
        })
      : null;
  const page: PageInfo = { limit: list.limit, nextCursor, hasMore };
  if (list.count) page.total = await collection.countDocuments(where, findOptions);
  return { rows: pageDocs.map(options.toRow), page };
}

type SortValue = string | number | null;
const compareValues = (left: SortValue, right: SortValue): number => (left === right ? 0 : left === null ? 1 : right === null ? -1 : left < right ? -1 : 1);

/**
 * API-051 for a list that is small and has nullable sort keys (a project's milestones): sorts the documents in memory,
 * nulls last in ascending order, and cuts the page after the cursor. `keyOf` gives the value of a sort field.
 */
export function pageInMemory<Doc extends Document>(docs: readonly Doc[], list: ParsedList, keyOf: (doc: Doc, field: string) => SortValue): { docs: Doc[]; page: PageInfo } {
  const sorted = [...docs].sort((a, b) => {
    for (const { field, direction } of list.sort) {
      const result = compareValues(keyOf(a, field), keyOf(b, field));
      if (result !== 0) return result * direction;
    }
    return 0;
  });
  let start = 0;
  if (list.after) {
    const after = list.after;
    start = sorted.findIndex((doc) => {
      for (const [index, { field, direction }] of list.sort.entries()) {
        const result = compareValues(keyOf(doc, field), (after[index] ?? null) as SortValue);
        if (result !== 0) return result * direction > 0;
      }
      return false;
    });
    if (start === -1) start = sorted.length;
  }
  const slice = sorted.slice(start, start + list.limit + 1);
  const hasMore = slice.length > list.limit;
  const pageDocs = hasMore ? slice.slice(0, list.limit) : slice;
  const last = pageDocs.at(-1);
  const page: PageInfo = {
    limit: list.limit,
    hasMore,
    nextCursor: hasMore && last ? encodeCursor({ operation: list.operation, sortKey: list.sortKey, filterKey: list.filterKey, after: list.sort.map((entry) => keyOf(last, entry.field)) }) : null,
  };
  if (list.count) page.total = docs.length;
  return { docs: pageDocs, page };
}
