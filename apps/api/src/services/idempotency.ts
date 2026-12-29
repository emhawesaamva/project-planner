// API-047..050, DM-550: the replay store behind `Idempotency-Key`. HTTP-agnostic: the adapter (http/execute.ts) computes
// the principal, key and request hash and hands them in. The in-progress marker is inserted before the work; the
// transition to `done`, with the stored response, is written by the caller inside the entity transaction, so a stored
// response exists iff the write committed. Outcomes other than 2xx are never stored (the marker is deleted).
import { createHash } from 'node:crypto';
import type { ClientSession, Db } from 'mongodb';
import { DomainError } from '../problem/problem.ts';
import { systemClock } from './clock.ts';
import type { Clock } from './clock.ts';

export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
export const LEASE_MS = 30_000;
export const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_STORED_BODY_BYTES = 256 * 1024;

export interface IdempotencyRequest {
  /** The token id when a token made the request, else the user id (API-048). */
  principalId: string;
  key: string;
  method: string;
  pathTemplate: string;
  requestHash: string;
}

export interface StoredResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: unknown;
  changeSetId: string | null;
}

export type BeginOutcome = { kind: 'execute'; id: string } | { kind: 'replay'; response: StoredResponse; omitted: boolean };

interface Record_ {
  _id: string;
  principalId: string;
  key: string;
  method: string;
  pathTemplate: string;
  requestHash: string;
  state: 'in-progress' | 'done';
  leaseUntil: Date | null;
  status: number | null;
  responseHeaders: Record<string, string | string[]> | null;
  responseBody: unknown;
  responseBodyOmitted: boolean;
  changeSetId: string | null;
  entityType: string | null;
  entityId: string | null;
  createdAt: Date;
  expiresAt: Date;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** `_id` = SHA-256 hex of `principalId + "\n" + key` (DM-550). */
export const recordId = (principalId: string, key: string): string => sha256(`${principalId}\n${key}`);

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** API-048: `method + " " + resolved path with query + "\n" + canonical JSON of the body`, including the `If-Match` value. */
export function requestHashOf(input: { method: string; url: string; body: unknown; ifMatch: string | undefined }): string {
  return sha256(`${input.method} ${input.url}\n${canonicalJson(input.body ?? null)}\n${input.ifMatch ?? ''}`);
}

export interface IdempotencyStore {
  begin(request: IdempotencyRequest): Promise<BeginOutcome>;
  /** Marks the record `done` with the response, inside the caller's transaction. OWN-D171: throws when another try has taken the key over, so that the transaction is rolled back. */
  complete(session: ClientSession, request: IdempotencyRequest, response: StoredResponse): Promise<void>;
  /** Releases this try's own in-progress marker after a failure, so a corrected retry with the same key executes. */
  abandon(request: IdempotencyRequest): Promise<void>;
}

/**
 * `clock` drives the lease (an app-clock concept). `retentionClock` drives `createdAt`, `expiresAt` and the expiry test:
 * MongoDB's TTL monitor (DM-550) compares `expiresAt` with the database server's wall clock, so retention is computed
 * from a time that monitor respects. Under a fixed test clock in the past a record would otherwise be swept mid-test
 * (P2-SI-8); in production both clocks are the system clock.
 */
export function createIdempotencyStore(db: Db, clock: Clock, retentionClock: Clock = systemClock): IdempotencyStore {
  const records = db.collection<Record_>('idempotencyKeys');
  /**
   * OWN-D171: the lease each key was begun with here: the mark of its owner. A lease is taken over only once it is over, so the next one always ends later, and
   * no two tries of a key hold the same. A store lives for one request (`execute`).
   */
  const leases = new Map<string, Date>();
  const own = (request: IdempotencyRequest) => {
    const _id = recordId(request.principalId, request.key);
    const leaseUntil = leases.get(_id);
    if (leaseUntil === undefined) throw new Error('The idempotency key was not begun in this store.');
    return { _id, state: 'in-progress' as const, leaseUntil };
  };

  return {
    async begin(request) {
      const id = recordId(request.principalId, request.key);
      const now = clock.now();
      const leaseUntil = new Date(now.getTime() + LEASE_MS);
      const retainFrom = retentionClock.now();
      const marker: Record_ = {
        _id: id,
        principalId: request.principalId,
        key: request.key,
        method: request.method,
        pathTemplate: request.pathTemplate,
        requestHash: request.requestHash,
        state: 'in-progress',
        leaseUntil,
        status: null,
        responseHeaders: null,
        responseBody: null,
        responseBodyOmitted: false,
        changeSetId: null,
        entityType: null,
        entityId: null,
        createdAt: retainFrom,
        expiresAt: new Date(retainFrom.getTime() + REPLAY_WINDOW_MS),
      };
      // A second pass handles a record that expired (the TTL monitor runs about once a minute) or whose lease ran out.
      for (let pass = 0; pass < 3; pass += 1) {
        try {
          await records.insertOne(marker);
          leases.set(id, leaseUntil);
          return { kind: 'execute', id };
        } catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
        }
        const existing = await records.findOne({ _id: id });
        if (!existing) continue; // deleted between the insert and the read: try again
        if (existing.expiresAt <= retainFrom) {
          await records.deleteOne({ _id: id, expiresAt: existing.expiresAt });
          continue;
        }
        if (existing.state === 'done') {
          if (existing.requestHash !== request.requestHash) {
            throw new DomainError('idempotency_key_reuse', { detail: 'This Idempotency-Key was used with a different request.' });
          }
          return {
            kind: 'replay',
            omitted: existing.responseBodyOmitted,
            response: { status: existing.status as number, headers: existing.responseHeaders ?? {}, body: existing.responseBody, changeSetId: existing.changeSetId },
          };
        }
        if (existing.leaseUntil && existing.leaseUntil > now) {
          throw new DomainError('idempotency_in_progress', { detail: 'A request with this Idempotency-Key is still running.', headers: { 'retry-after': '1' } });
        }
        // An expired lease is taken over atomically; the loser of the race sees the winner's fresh lease next pass.
        const taken = await records.findOneAndUpdate(
          { _id: id, state: 'in-progress', leaseUntil: { $lte: now } },
          { $set: { leaseUntil, requestHash: request.requestHash, method: request.method, pathTemplate: request.pathTemplate } },
        );
        if (taken) {
          leases.set(id, leaseUntil);
          return { kind: 'execute', id };
        }
      }
      throw new DomainError('idempotency_in_progress', { detail: 'A request with this Idempotency-Key is still running.', headers: { 'retry-after': '1' } });
    },

    async complete(session, request, response) {
      const serialised = JSON.stringify(response.body ?? null);
      const omitted = Buffer.byteLength(serialised) > MAX_STORED_BODY_BYTES;
      const { matchedCount } = await records.updateOne(
        own(request),
        { $set: { state: 'done', leaseUntil: null, status: response.status, responseHeaders: response.headers, responseBody: omitted ? null : response.body ?? null, responseBodyOmitted: omitted, changeSetId: response.changeSetId } },
        { session },
      );
      // the try that took over may have been saved, or may be: this one must not be as well
      if (matchedCount === 0) throw new DomainError('idempotency_in_progress', { detail: 'This request took too long and another one with the same Idempotency-Key took its place. This one wrote nothing.', headers: { 'retry-after': '1' } });
    },

    async abandon(request) {
      await records.deleteOne(own(request));
    },
  };
}
