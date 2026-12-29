// API-073, DM-852, DM-853, SEC-115: `audit.query` and `audit.get`, REST diagnosis only (owner ruling Z8: no screen, no MCP
// tool). Reads only; the records are written by the change-set core. Every read goes through the caller's `AccessContext`
// into the audit repository, which applies the visibility rule of DM-852.
import { DomainError } from '../../problem/problem.ts';
import type { ListSpec, ParsedList } from '../../http/list.ts';
import type { PageInfo } from '../../registry/types.ts';
import { authorize } from '../authorize.ts';
import type { AuditRecord, AuditRepository } from './audit-repository.ts';
import { redactDiff } from './diff.ts';
import type { EntityRegistry } from './entity-def.ts';
import type { ChangesReadContext } from './read.ts';
import { tokenHidden } from './token-hidden.ts';

export interface AuditReadService {
  query(ctx: ChangesReadContext, input: { list: ParsedList; spec: ListSpec }): Promise<{ rows: Record<string, unknown>[]; page: PageInfo }>;
  get(ctx: ChangesReadContext, id: string): Promise<Record<string, unknown>>;
}

const DIFF_VALUE_LIMIT = 200;

/** `compact` (API-073): every string inside a diff value longer than 200 characters is cut and marked with an ellipsis. */
function shorten(value: unknown): unknown {
  if (typeof value === 'string') return [...value].length > DIFF_VALUE_LIMIT ? `${[...value].slice(0, DIFF_VALUE_LIMIT).join('')}…` : value;
  if (Array.isArray(value)) return value.map(shorten);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shorten(inner)]));
  return value;
}

/** The wire `AuditRecord`: `_id` becomes `id`, the timestamp an ISO string. */
function view(record: AuditRecord, compact: boolean, hidden: (entity: string) => readonly string[]): Record<string, unknown> {
  const { _id, at, diff: stored, ...rest } = record;
  const diff = redactDiff(stored, hidden(record.entityType));
  return { id: _id, at: at.toISOString(), ...rest, diff: compact ? diff.map((item) => ({ path: item.path, before: shorten(item.before), after: shorten(item.after) })) : diff };
}

export function createAuditReadService(deps: { audit: AuditRepository; entities: EntityRegistry }): AuditReadService {
  const refuse = (ctx: ChangesReadContext): void => {
    // DM-853: audit is internal, never part of presentation output; the viewer role never reads it (SEC-115)
    if (ctx.audience === 'presentation') throw new DomainError('forbidden', { detail: 'The audit trail is not available to the presentation audience.' });
    if (ctx.access.role === 'viewer') throw new DomainError('forbidden', { detail: 'The audit trail is not available to this role.' });
  };
  return {
    async query(ctx, { list, spec }) {
      authorize(ctx.actor, 'audit.query');
      refuse(ctx);
      const out = await deps.audit.query(ctx.access, { list, spec });
      return { rows: out.rows.map((record) => view(record, list.compact, tokenHidden(ctx.access, deps.entities))), page: out.page };
    },
    async get(ctx, id) {
      authorize(ctx.actor, 'audit.get');
      refuse(ctx);
      const record = await deps.audit.find(ctx.access, id);
      if (!record) throw new DomainError('not_found', { detail: 'No such resource.' });
      return view(record, false, tokenHidden(ctx.access, deps.entities));
    },
  };
}
