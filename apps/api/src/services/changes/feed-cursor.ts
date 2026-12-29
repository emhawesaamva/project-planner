// API-144 rule 2 (R12, the one definition): a feed cursor is the base64url string, without padding, of the UTF-8 JSON
// `{"k":"feed","seq":<n>,"v":1}` and means "everything with sequence > n". `plan.summary.feedCursor`, `changes.feed` and the
// MCP `get_changes` share this encoder. Clients treat it as opaque.
import { DomainError } from '../../problem/problem.ts';

export const encodeFeedCursor = (seq: number): string => Buffer.from(`{"k":"feed","seq":${seq},"v":1}`, 'utf8').toString('base64url');

const invalid = (detail: string): DomainError =>
  new DomainError('invalid_cursor', { detail, errors: [{ source: 'query', path: 'after', code: 'invalid_cursor', message: 'The cursor is not valid for this request.' }] });

/** The sequence a feed cursor names; a malformed cursor or one of another kind is 422 `invalid_cursor`. */
export function decodeFeedCursor(cursor: string): number {
  let parsed: unknown;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw new Error('alphabet');
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid('The cursor is malformed.');
  }
  const record = parsed as { k?: unknown; seq?: unknown; v?: unknown } | null;
  if (!record || typeof record !== 'object' || record.k !== 'feed' || record.v !== 1) throw invalid('The cursor is not a feed cursor.');
  if (typeof record.seq !== 'number' || !Number.isInteger(record.seq) || record.seq < 0) throw invalid('The cursor is malformed.');
  return record.seq;
}
