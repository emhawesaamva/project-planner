// The time a request may spend, seen from the database (owner 2026-12-30). The driver's own `timeoutMS` does nothing in the
// installed version, and `withTransaction` repeats a failed transaction for up to two minutes, so a time limit of one call
// is not a limit of the work. Here the work of a request has an end: after it no further database call is begun and nothing
// is committed. A call that is already under way is ended by the client's own limits (`client.ts`), and a cursor by the server.
// Work that belongs to no request (a migration, a tool, the start) has no such end.
import { AsyncLocalStorage } from 'node:async_hooks';
import { AbstractCursor, MongoRuntimeError } from 'mongodb';
import type { ClientSession, Db, MongoClient } from 'mongodb';
import { DomainError } from '../problem/problem.ts';

interface Work {
  /** On the clock of `performance.now()`, which no change of the time of day moves. */
  readonly endsAt: number;
  readonly databaseMs: number;
}
const current = new AsyncLocalStorage<Work>();

/** Runs a request's handler as work that ends `workMs` from now. */
export function withinTime<T>(limits: { workMs: number; databaseMs: number }, run: () => T): T {
  return current.run({ endsAt: performance.now() + limits.workMs, databaseMs: limits.databaseMs }, run);
}

/** True inside `withinTime`: a handler that is wrapped twice has one limit. */
export const hasTimeLimit = (): boolean => current.getStore() !== undefined;

/** For the clean-up that must follow work that was stopped (the idempotency key is given back). */
export const outsideTime = <T>(run: () => T): T => current.exit(run);

const isOver = (): boolean => {
  const work = current.getStore();
  return work !== undefined && performance.now() >= work.endsAt;
};

/** What a caller is told. A write that was answered so may still be saved, hence the advice. */
export const tookTooLong = (): DomainError =>
  new DomainError('time_limit_exceeded', { detail: 'The request took too long. If it was a write, it may or may not have been saved: read before you send it again, or send it again with the same Idempotency-Key.' });

/** The commit was sent, no answer came, and the time is over: whether it was saved is not known. A driver error, as `withTransaction` asks the error for its labels. */
export class CommitUnknownError extends MongoRuntimeError {
  override get name(): string { return 'CommitUnknownError'; }
}

type Method = (...args: unknown[]) => unknown;

/** A cursor does its work when it is read, not when it is made: the check is there, and the server counts its time. */
function limitCursor(cursor: AbstractCursor): AbstractCursor {
  const work = current.getStore();
  if (!work) return cursor;
  cursor.maxTimeMS(work.databaseMs);
  const own = cursor as unknown as Record<string, Method>;
  for (const name of ['toArray', 'next', 'hasNext', 'tryNext', 'forEach']) {
    const read = own[name] as Method;
    own[name] = async (...args) => {
      if (isOver()) throw tookTooLong();
      return read.apply(cursor, args);
    };
  }
  return cursor;
}

/** `target` with every method checked first. A refusal is a rejected promise and never a throw, so that a call begun beside it is still waited for. */
function checked<T extends object>(target: T): T {
  return new Proxy(target, {
    get(_, name) {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const reads = name === 'find' || name === 'aggregate';
        if (!reads && isOver()) return Promise.reject(tookTooLong());
        const result: unknown = (value as Method).apply(target, args);
        return result instanceof AbstractCursor ? limitCursor(result) : result;
      };
    },
  });
}

/** A transaction is not committed after the end of its request, and an unanswered commit is not repeated after it. */
function limitSession(session: ClientSession): ClientSession {
  const run = session.withTransaction.bind(session);
  const commit = session.commitTransaction.bind(session);
  let sent = false;
  session.commitTransaction = async () => {
    if (sent && isOver()) throw new CommitUnknownError('The commit was not answered in time.');
    sent = true;
    await commit();
  };
  session.withTransaction = ((work: (session: ClientSession) => Promise<unknown>, options?: Parameters<typeof run>[1]) =>
    run(async (own) => {
      sent = false;
      if (isOver()) throw tookTooLong();
      const result = await work(own);
      if (isOver()) throw tookTooLong();
      return result;
    }, options)) as typeof session.withTransaction;
  return session;
}

/** The database handle the services work with: the same database, inside the time of the request that asks. */
export function limitDb(db: Db): Db {
  const client = new Proxy(db.client, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name, target);
      if (name === 'startSession') return (...args: Parameters<MongoClient['startSession']>) => limitSession(target.startSession(...args));
      return typeof value === 'function' ? (value as Method).bind(target) : value;
    },
  });
  return new Proxy(db, {
    get(target, name) {
      if (name === 'client') return client;
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      if (name === 'collection') return (...args: unknown[]) => checked((value as Method).apply(target, args) as object);
      if (name === 'command') return (...args: unknown[]) => (isOver() ? Promise.reject(tookTooLong()) : (value as Method).apply(target, args));
      return (value as Method).bind(target);
    },
  });
}
