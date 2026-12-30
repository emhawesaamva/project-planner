// Owner 2026-12-30: a stored text that is sent again (a copy, or a list that is saved whole) loses the characters that nobody can see and the server does not
// take (`copyOfStored`, OWN-D176). Every form that sends one says so before the save, in these words.
import { hasBidi, isNameMember } from '@pp/schema/sent-text';

const CUT_NAMED = 5;

/** `fields`: the texts that lose characters, such as `the note on SYN-1`; null when there are none. */
export function cutLine(fields: readonly string[]): string | null {
  if (fields.length === 0) return null;
  const named = fields.length > CUT_NAMED ? [...fields.slice(0, CUT_NAMED), `${fields.length - CUT_NAMED} more`] : fields;
  return `Hidden characters that cannot be saved are left out of ${named.length === 1 ? named.join('') : `${named.slice(0, -1).join(', ')} and ${named.at(-1) ?? ''}`}. Every character you can see stays.`;
}

/** What a text field holds, for the server: a direction character is refused in a `name`, taken out of a `line` without a word, and kept in `markdown`. */
export type TextHolds = 'name' | 'line' | 'markdown';
/** What a field holds when it does not say so: by the member it writes, and by its editor. */
export const holdsOf = (member: string, editor: string): TextHolds => (isNameMember(member) ? 'name' : editor === 'textarea' || editor === 'markdown' ? 'markdown' : 'line');

/** Owner 2026-12-30: the same words for what is typed or pasted. Only for a text that differs from what the field opened with: the rest is not sent. */
export const typedCut = (fields: readonly { label: string; text: string; opened: string; holds: TextHolds }[]): string | null =>
  cutLine(fields.filter(({ text, opened, holds }) => holds === 'line' && text !== opened && hasBidi(text)).map(({ label }) => label));
