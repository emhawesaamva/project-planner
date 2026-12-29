// OWN-D126 (UI-908, P02-AC-24): text shaped like a secret is marked while it is typed, with the same pure `scanText` the server runs. Nothing here
// returns, logs or shows the text: only what it looks like. The server checks again and has the last word (422 `sensitive_content`), in the same words.
import { scanText } from '@pp/schema/content-guard';

const LABELS: ReadonlyMap<string, string> = new Map([
  ['pp_token', 'an API token'],
  ['private_key', 'a private key'],
  ['jwt', 'a login token'],
  ['aws_access_key', 'a cloud access key'],
  ['connection_string', 'a connection string with a password'],
  ['ssn_shaped', 'a number shaped like a Social Security number'],
  ['card_number', 'a card number'],
]);

/** The sentence for a rule that refuses text; null for any other code (a warning rule never blocks). */
export function secretWords(rule: string): string | null {
  const label = LABELS.get(rule);
  return label === undefined ? null : `This text looks like ${label}. Remove it and save again.`;
}

/** What is wrong with a typed text that the server would refuse as sensitive; null when it may be sent. */
export function secretError(text: string): string | null {
  const found = scanText(text).find((finding) => finding.severity === 'reject');
  return found === undefined ? null : secretWords(found.rule) ?? 'This text looks like something that must not be kept here. Remove it and save again.';
}

/** The fields of a form that hold such text. Only what differs from the text the form opened with: the rest is not sent. */
export function secretErrors<F extends string>(fields: readonly F[], opened: Readonly<Partial<Record<F, string>>>, values: Readonly<Partial<Record<F, string>>>): Partial<Record<F, string>> {
  const errors: Partial<Record<F, string>> = {};
  for (const field of fields) {
    const text = values[field] ?? '';
    const error = text === (opened[field] ?? '') ? null : secretError(text);
    if (error !== null) errors[field] = error;
  }
  return errors;
}
