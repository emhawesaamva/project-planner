// R3-NAV (OWN-D147, API-150): the matching rules of `search.query`, pure. The text a caller types is never made into a regular expression or a
// database query: it is folded (case and accents removed), cut into terms at white space, and each term is looked for with `indexOf`. A term matches
// where a word starts: at the start of the text, or after a character that is not a letter or a digit. Every term must match somewhere in the record.

export const Q_MIN = 2;
export const Q_MAX = 200;
/** The terms of a query that are used; the ones after them are ignored and the answer says which were used. */
export const MAX_TERMS = 8;
export const SNIPPET_MAX = 160;
/** The matches of one term that are marked in a snippet. */
const MAX_MARKS_PER_TERM = 20;
const LEAD = 40;

export interface Folded {
  text: string;
  /** For each unit of `text`, the index in the source of the character it came from; one more entry: the source's length. */
  at: number[];
}

const MARKS = /\p{M}+/gu;
const WORD = /[\p{L}\p{N}]/u;
const MARK = /\p{M}/u;

/** Lower case, without accents (NFKD, combining marks dropped), character by character so that a place in it can be found in the source. */
export function fold(source: string): Folded {
  let text = '';
  const at: number[] = [];
  for (let i = 0; i < source.length;) {
    const code = source.codePointAt(i) as number;
    const size = code > 0xffff ? 2 : 1;
    let piece: string;
    if (code < 128) piece = code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : (source[i] as string);
    else piece = String.fromCodePoint(code).normalize('NFKD').replace(MARKS, '').toLowerCase();
    for (let k = 0; k < piece.length; k += 1) at.push(i);
    text += piece;
    i += size;
  }
  at.push(source.length);
  return { text, at };
}

/** The folded query as one text with single spaces, and its terms (distinct, at most `MAX_TERMS`). */
export function termsOf(q: string): { whole: string; terms: string[] } {
  const all = fold(q).text.split(/\s+/).filter((term) => term !== '');
  return { whole: all.join(' '), terms: [...new Set(all)].slice(0, MAX_TERMS) };
}

const wordBefore = (text: string, index: number): boolean => {
  if (index === 0) return false;
  const low = text.charCodeAt(index - 1);
  const pair = low >= 0xdc00 && low <= 0xdfff && index >= 2;
  return WORD.test(pair ? text.slice(index - 2, index) : (text[index - 1] as string));
};

/** Where `term` starts a word in the folded text, in order; at most `max` places. */
export function wordStarts(text: string, term: string, max = MAX_MARKS_PER_TERM): number[] {
  const found: number[] = [];
  if (term === '') return found;
  for (let from = text.indexOf(term); from !== -1 && found.length < max; from = text.indexOf(term, from + 1)) if (!wordBefore(text, from)) found.push(from);
  return found;
}

export interface Range { start: number; end: number }

/** The place in the source of `length` folded units from `index`: whole characters, with the accents that follow the last one. */
function sourceRange(source: string, folded: Folded, index: number, length: number): Range {
  const start = folded.at[index] as number;
  const last = folded.at[index + length - 1] as number;
  let end = last + ((source.codePointAt(last) as number) > 0xffff ? 2 : 1);
  while (end < source.length && MARK.test(String.fromCodePoint(source.codePointAt(end) as number))) end += (source.codePointAt(end) as number) > 0xffff ? 2 : 1;
  return { start, end };
}

const merged = (ranges: Range[]): Range[] => {
  const out: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const before = out.at(-1);
    if (before && range.start <= before.end) before.end = Math.max(before.end, range.end);
    else out.push({ ...range });
  }
  return out;
};

/** A searched field of a record. `key`: an identifier (a project key, an Epic, a Jira key): the whole query equal to it ranks the record first. */
export interface Field { name: string; text: string; key?: boolean; primary?: boolean }

export interface Matched {
  /** 0: the query is one of the record's keys; 1: every term is in its name; 2: the rest. */
  rank: 0 | 1 | 2;
  field: string;
  snippet: string;
  marks: Range[];
}

/** At most `SNIPPET_MAX` characters of `source` around `first`, with an ellipsis where it was cut, and `ranges` moved into it (cut at its ends). */
export function snippetOf(source: string, ranges: readonly Range[]): { snippet: string; marks: Range[] } {
  if (source.length <= SNIPPET_MAX) return { snippet: source, marks: merged([...ranges]) };
  const first = ranges[0]?.start ?? 0;
  const room = SNIPPET_MAX - 2; // an ellipsis at either end
  let start = Math.max(0, Math.min(first - LEAD, source.length - room));
  let end = Math.min(source.length, start + room);
  const low = (index: number): boolean => { const code = source.charCodeAt(index); return code >= 0xdc00 && code <= 0xdfff; };
  if (start > 0 && low(start)) start += 1; // never half a character
  if (end < source.length && low(end)) end -= 1;
  const head = start > 0 ? '…' : '';
  const tail = end < source.length ? '…' : '';
  const shift = head.length - start;
  const marks = merged(ranges.filter((range) => range.end > start && range.start < end).map((range) => ({ start: Math.max(range.start, start) + shift, end: Math.min(range.end, end) + shift })));
  return { snippet: `${head}${source.slice(start, end)}${tail}`, marks };
}

/**
 * Whether a record with these fields answers the query, and what to show for it: the first field (in the order given) in which a term was found, or the
 * key the query equals. Null when a term is in no field.
 */
export function matchRecord(fields: readonly Field[], query: { whole: string; terms: readonly string[] }): Matched | null {
  if (query.terms.length === 0) return null;
  const folded = fields.map((field) => fold(field.text));
  const starts = fields.map((_, index) => query.terms.map((term) => wordStarts((folded[index] as Folded).text, term)));
  for (let term = 0; term < query.terms.length; term += 1) if (!starts.some((perTerm) => (perTerm[term] as number[]).length > 0)) return null;
  const exact = fields.findIndex((field, index) => field.key === true && (folded[index] as Folded).text.trim() === query.whole);
  const named = query.terms.every((_, term) => fields.some((field, index) => field.primary === true && ((starts[index] as number[][])[term] as number[]).length > 0));
  const shown = exact >= 0 ? exact : starts.findIndex((perTerm) => perTerm.some((places) => places.length > 0));
  const field = fields[shown] as Field;
  const ranges = (starts[shown] as number[][]).flatMap((places, term) => places.map((place) => sourceRange(field.text, folded[shown] as Folded, place, (query.terms[term] as string).length)));
  return { rank: exact >= 0 ? 0 : named ? 1 : 2, field: field.name, ...snippetOf(field.text, merged(ranges)) };
}
