// SEC-303 (OWN-D160, OWN-D176): the characters that a text somebody SENDS cannot hold. What is stored is never judged by this: a record from before the rule
// is read, undone and redone letter by letter. No Zod here, so that the browser may load it by itself (`@pp/schema/sent-text`).

/** NUL, the C0 controls but the tab, the line feed and the carriage return (the text types judge those), DEL and the C1 controls: refused in every text. */
// eslint-disable-next-line no-control-regex -- the control characters are the point
const CONTROL = /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f]/gu;
/** The bidirectional overrides and isolates make a text read as something it is not: refused in a name, taken out of every other single line. */
const BIDI = /[\u202a-\u202e\u2066-\u2069]/gu;
/** What a record is called by, and looked up by. */
const NAMES: ReadonlySet<string> = new Set(['name', 'fullName', 'aliases']);

export const isNameMember = (key: string): boolean => NAMES.has(key);
export const withoutControls = (value: string): string => value.replace(CONTROL, '');
export const withoutBidi = (value: string): string => value.replace(BIDI, '');
export const hasControls = (value: string): boolean => withoutControls(value) !== value;
export const hasBidi = (value: string): boolean => withoutBidi(value) !== value;

/**
 * Stored texts as they can be sent for a new record (a copy, a split) or in a list that is sent whole: without the characters the rule refuses, which nobody
 * can see. Everything else stays as it is, at every depth. Only for what is copied: what a person typed is judged, not changed.
 */
export function copyOfStored<T>(value: T, name = false): T {
  if (typeof value === 'string') return (name ? withoutBidi(withoutControls(value)) : withoutControls(value)) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => copyOfStored(item, name)) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyOfStored(item as unknown, isNameMember(key))])) as T;
}
