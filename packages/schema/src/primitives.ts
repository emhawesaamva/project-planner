// Schema primitives: PlanDate, Timestamp, text types, numbers with declared decimals (DM-012..016, DM-019).
import { z } from 'zod';
import { withoutBidi } from './sent-text.ts';

const PLAN_DATE_SHAPE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Real calendar day in 2000-01-01..2099-12-31, by arithmetic: no `Date` is built from a plan date (CV-04). */
export function isRealPlanDate(value: string): boolean {
  if (!PLAN_DATE_SHAPE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < 2000 || year > 2099) return false;
  const monthDays = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (monthDays[month - 1] ?? 0);
}

/** DM-012: `YYYY-MM-DD`, a real day, stored and sent as the string; never carries a time zone. */
export const PlanDate = z
  .string()
  .regex(PLAN_DATE_SHAPE, 'plan date must be YYYY-MM-DD')
  .refine(isRealPlanDate, { error: 'not a real calendar day between 2000-01-01 and 2099-12-31', params: { code: 'value.invalid_date' } })
  .meta({ bsonType: 'string', pattern: PLAN_DATE_SHAPE.source });

const TIMESTAMP_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * DM-013: a BSON `Date` in the database, an ISO-8601 UTC string with milliseconds and `Z` in the API. One codec:
 * `Timestamp.parse(iso)` gives the stored `Date`; `z.encode(Timestamp, date)` gives the API string.
 */
export const Timestamp = z
  .codec(
    z
      .string()
      .regex(TIMESTAMP_SHAPE, 'timestamp must be ISO-8601 UTC with milliseconds and Z')
      // JavaScript rolls 02-30 over to 03-02; a real instant prints back as the same string.
      .refine((iso) => !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString() === iso, { error: 'not a real instant' }),
    z.date(),
    {
      decode: (iso) => new Date(iso),
      encode: (date) => date.toISOString(),
    },
  )
  .refine((date) => !Number.isNaN(date.getTime()), { error: 'not a real instant' })
  .meta({ bsonType: 'date' });

// ---- text (DM-015, section 1.5) -------------------------------------------------------------------------------

// The control-character ranges are the point of these two expressions (DM-015).
// eslint-disable-next-line no-control-regex
const C0_ANY = /[\u0000-\u001f\u007f]/u;
// eslint-disable-next-line no-control-regex
const C0_EXCEPT_MD = /[\u0000-\u0008\u000b-\u001f\u007f]/u;

/**
 * SEC-303 (OWN-D176): the schemas below are those of what is STORED as well as of what is sent, so they never take a direction override out: an undo that
 * reads a record through its schema would change it. The two marks say which texts `asSent` cleans, at the edge, when somebody sends them. Each is a check
 * that all texts of its kind share, and changes nothing by itself.
 */
const LINE = z.overwrite((value: string) => value.normalize('NFC').trim());
const ADDRESS = z.overwrite((value: string) => value);

/** A single line that has a shape of its own (an address, a path): sent, it loses its overrides, tabs and line breaks, as a browser reads an address. */
export const bareLine = () => z.string().check(ADDRESS);

interface AnyDef { type: string; checks?: readonly unknown[]; shape?: Record<string, z.ZodType>; element?: z.ZodType; innerType?: z.ZodType; in?: z.ZodType; out?: z.ZodType; options?: readonly z.ZodType[] }

/**
 * SEC-303: what somebody sends, as it goes to its schema: a bidirectional override is taken out of every single line, and an address loses its tabs and line
 * breaks too; Markdown and everything that is no text type stay as they are. Called once, where a request comes in, and never with a stored record.
 */
export function asSent(schema: z.ZodType, value: unknown): unknown {
  const def = schema._zod.def as unknown as AnyDef;
  if (def.type === 'string') {
    if (typeof value !== 'string') return value;
    if (def.checks?.includes(ADDRESS)) return withoutBidi(value).replace(/[\t\n\r]/g, '').normalize('NFC');
    return def.checks?.includes(LINE) ? withoutBidi(value) : value;
  }
  if (value === null || typeof value !== 'object') {
    if (def.type === 'object' || def.type === 'array') return value;
  } else if (def.type === 'object' && !Array.isArray(value)) {
    const shape = def.shape ?? {};
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, Object.hasOwn(shape, key) ? asSent(shape[key] as z.ZodType, item) : (item as unknown)]));
  } else if (def.type === 'array' && Array.isArray(value)) return value.map((item) => asSent(def.element as z.ZodType, item));
  if (def.type === 'union') return (def.options ?? []).reduce((held: unknown, option) => asSent(option, held), value);
  if (def.type === 'pipe') return asSent(((def.in as z.ZodType)._zod.def.type === 'transform' ? def.out : def.in) as z.ZodType, value);
  return def.innerType ? asSent(def.innerType, value) : value;
}

function codePoints(value: string): number {
  let count = 0;
  for (const _ of value) count += 1; // eslint-disable-line @typescript-eslint/no-unused-vars -- counting code points
  return count;
}

/** Plain text: NFC, trimmed, no control characters, at most `max` code points; over-limit is an error, never cut. */
export function text(max: number) {
  return z
    .string()
    .check(LINE)
    .refine((value) => !C0_ANY.test(value), { error: 'control characters are not allowed', params: { code: 'value.control_character' } })
    .refine((value) => codePoints(value) <= max, { error: `longer than ${max} characters`, params: { code: 'value.too_long' } })
    .meta({ bsonType: 'string', maxLength: max });
}

/** Markdown text: NFC, trailing whitespace trimmed, `\n` and `\t` allowed (DM-016). */
export function md(max: number) {
  return z
    .string()
    .check(z.overwrite((value: string) => value.normalize('NFC').trimEnd()))
    .refine((value) => !C0_EXCEPT_MD.test(value), { error: 'control characters are not allowed', params: { code: 'value.control_character' } })
    .refine((value) => codePoints(value) <= max, { error: `longer than ${max} characters`, params: { code: 'value.too_long' } })
    .meta({ bsonType: 'string', maxLength: max });
}

export const TEXT_LIMITS = {
  Key: 64, Name: 120, Title: 200, Line: 500, ExtSystem: 40, ExtKey: 120, ExtNote: 200, Url: 2048,
  Md: 20_000, Reason: 1_000, Email: 254, Color: 7,
} as const;

export const Key = text(TEXT_LIMITS.Key);
export const Name = text(TEXT_LIMITS.Name);
export const Title = text(TEXT_LIMITS.Title);
export const Line = text(TEXT_LIMITS.Line);
export const Md = md(TEXT_LIMITS.Md);
export const Reason = text(TEXT_LIMITS.Reason);

/** `http`/`https` URLs only, parsed with `new URL` (section 1.5). */
export const Url = text(TEXT_LIMITS.Url).refine(
  (value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  },
  { error: 'not an http or https URL', params: { code: 'value.invalid_url' } },
);

/** `^#[0-9A-Fa-f]{6}$`, stored upper case. */
export const Color = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'colour must be #RRGGBB')
  .check(z.overwrite((value: string) => value.toUpperCase()))
  .meta({ bsonType: 'string', pattern: '^#[0-9A-F]{6}$' });

// ---- numbers (DM-019) -----------------------------------------------------------------------------------------

/** Decimal places of a finite number, read from its shortest decimal representation. */
export function decimalPlaces(value: number): number {
  const match = /^-?\d+(?:\.(\d+))?(?:e([+-]\d+))?$/i.exec(String(value));
  if (!match) return 0;
  const fraction = match[1]?.length ?? 0;
  const exponent = match[2] === undefined ? 0 : Number(match[2]);
  return Math.max(0, fraction - exponent);
}

/** Output rounding: half away from zero at `dp` decimals (V2). Input is never rounded; see `n`. */
export function roundHalfAwayFromZero(value: number, dp: number): number {
  if (!Number.isFinite(value)) return value;
  const abs = Math.abs(value);
  const sign = value < 0 ? -1 : 1;
  const repr = String(abs);
  const shifted = repr.includes('e') ? abs * 10 ** dp : Number(`${repr}e${dp}`);
  const rounded = Number(`${Math.round(shifted)}e-${dp}`);
  const result = repr.includes('e') ? Math.round(shifted) / 10 ** dp : rounded;
  return result === 0 ? 0 : sign * result;
}

/**
 * `n(dp)` (DM-019, ruling Q19): a finite JSON number with at most `dp` decimals. More decimals is an error with
 * `params.code = "value.precision_exceeded"`; the value is never rounded. NaN, infinities and strings fail with the
 * library's own codes.
 */
export function n(dp: number) {
  return z
    .number()
    .refine((value) => decimalPlaces(value) <= dp, {
      error: `more than ${dp} decimals`,
      params: { code: 'value.precision_exceeded' },
    })
    .meta({ bsonType: 'number' });
}
