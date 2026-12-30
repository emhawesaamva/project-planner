// API-008 (c), API-047..049: the single place a handler is invoked. A mutating handler runs inside one transaction (the
// session is on the context, so the change-set core joins it) together with the idempotency record: a stored response
// exists iff the writes committed. A read runs bare. Handlers that touch the database during a mutation pass
// `ctx.session` so they read their own writes.
import type { ClientSession } from 'mongodb';
import { outsideTime } from '../db/time-limit.ts';
import { DomainError } from '../problem/problem.ts';
import type { OpContext, OperationDef, OperationInput } from '../registry/types.ts';
import { createIdempotencyStore } from '../services/idempotency.ts';
import type { IdempotencyRequest } from '../services/idempotency.ts';
import { buildResponse } from './response.ts';
import type { BuiltResponse } from './response.ts';

export interface ExecuteOptions {
  /** Present when the operation honours the key and the caller sent one (API-047, API-050). */
  idempotency?: IdempotencyRequest;
}

export interface Executed extends BuiltResponse {
  replayed: boolean;
}

export async function execute(operation: OperationDef, ctx: OpContext, input: OperationInput, options: ExecuteOptions = {}): Promise<Executed> {
  if (!operation.mutating) {
    return { ...buildResponse(operation, await operation.handler(ctx, input)), replayed: false };
  }

  const store = createIdempotencyStore(ctx.services.db, ctx.services.clock);
  const idem = options.idempotency;
  if (idem) {
    const begun = await store.begin(idem);
    if (begun.kind === 'replay') {
      if (begun.omitted) {
        // The rebuild branch of API-049 (2) needs the entity view schemas of P2; no P1a operation reaches 256 KiB.
        throw new DomainError('internal', { detail: 'The stored response is no longer available.' });
      }
      return { status: begun.response.status, headers: begun.response.headers, body: begun.response.body, replayed: true };
    }
  }

  const session: ClientSession = ctx.services.db.client.startSession();
  try {
    let built: BuiltResponse | undefined;
    let changeSetId: string | null = null;
    // `withTransaction` re-runs the callback on a transient error, so the handler and the response are rebuilt each time.
    await session.withTransaction(async () => {
      const result = await operation.handler({ ...ctx, session }, input);
      built = buildResponse(operation, result);
      changeSetId = result.changeSetId ?? null;
      if (idem && built.status >= 200 && built.status < 300) await store.complete(session, idem, { status: built.status, headers: built.headers, body: built.body, changeSetId });
    });
    const response = built as unknown as BuiltResponse;
    if (idem && (response.status < 200 || response.status >= 300)) await outsideTime(() => store.abandon(idem));
    return { ...response, replayed: false };
  } catch (error) {
    if (idem) await outsideTime(() => store.abandon(idem));
    throw error;
  } finally {
    await session.endSession();
  }
}
