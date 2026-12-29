// API-041, DM-029, DM-030: a stored document as the wire view. `_id` becomes `id`, timestamps are ISO strings, and
// `people.email` never reaches a token (only an owner or planner cookie session sees it).
import type { StoredDoc } from '../changes/entity-def.ts';
import type { AccessContext } from '../context.ts';

const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value));

/** True when the caller is a token: `people.email` is withheld (DM-030). */
export const isToken = (access: AccessContext): boolean => access.channel === 'api' || access.channel === 'mcp';

export function viewOf(doc: StoredDoc, options: { hide?: readonly string[] } = {}): Record<string, unknown> {
  const { _id, createdAt, updatedAt, deletedAt, ...rest } = doc as StoredDoc & { createdAt: unknown; updatedAt: unknown; deletedAt?: unknown };
  const view: Record<string, unknown> = { id: _id, ...rest, createdAt: iso(createdAt), updatedAt: iso(updatedAt) };
  if ('deletedAt' in doc) view.deletedAt = deletedAt == null ? null : iso(deletedAt);
  for (const key of options.hide ?? []) delete view[key];
  return view;
}

export const personView = (doc: StoredDoc, access: AccessContext): Record<string, unknown> => viewOf(doc, { hide: isToken(access) ? ['email'] : [] });
