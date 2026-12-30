// SEC-210, SEC-215, SEC-344, API-080, API-081 (OWN-D158): the rate classes. A request of a known caller is counted in
// one class (read, write or heavy) of that caller's own buckets: the browser session's or the token's, which REST and MCP
// share. The token also has a limit of requests in flight. The global per-address limit of REL-116 and the sign-in
// throttle are not touched: they are counted first, for every caller, in `access.ts`.
//
// The access hook opens a gate for the request and counts it at once, except for `POST /mcp`: what such a request asks for
// is in its body, so the MCP adapter counts it (a tool call in the class of its operation, a dry run as heavy, anything
// else as a read, and in a list every message by itself) and an over-limit tool call is answered as a tool error, not as an HTTP 429 (MCP section 2.3).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RateClass, RateKind, TimeLimits } from '../config/limits.ts';
import { hasTimeLimit, tookTooLong, withinTime } from '../db/time-limit.ts';
import { DomainError } from '../problem/problem.ts';
import type { OperationDef } from '../registry/types.ts';
import type { Principal } from '../services/context.ts';
import type { Services } from '../services/services.ts';
import { describeError } from './security-log.ts';

/** The class an operation is counted in; null for the registry's `auth` class (sign-in is throttled by itself, and a sign-out is never refused). */
export function rateClassOf(operation: Pick<OperationDef, 'rateLimit'>): RateClass | null {
  if (operation.rateLimit === 'auth') return null;
  return operation.rateLimit === 'import' ? 'heavy' : operation.rateLimit;
}

/** How a principal is known to the limiter: its kind and the key of its buckets (the session, or the one token). */
export function rateSubjectOf(principal: Principal, services: Services): { kind: RateKind; key: string } {
  const kind: RateKind = principal.credential?.kind ?? (principal.access.channel === 'ui' ? 'session' : 'token');
  if (kind === 'token') return { kind, key: 'token' };
  // a resolver that names no credential (tests) is keyed by the user
  return { kind, key: principal.credential?.kind === 'session' ? services.access.rateKeyOf(principal.credential.token) : `user:${principal.access.userId}` };
}

export interface RateGate {
  /** How often `count` was asked, refusals included: tells whether something counted itself. */
  readonly asked: number;
  /** Counts the request in `rateClass`. Throws 429 `rate_limited` when the class is used up or the token has too many requests in flight. */
  count(rateClass: RateClass): void;
}

const gates = new WeakMap<FastifyRequest, RateGate>();

/**
 * The in-flight slot of one request of the token (SEC-215, OWN-D167). It is given back once, when two things are both
 * true: no handler of the request runs, and its response is closed. Either alone is not the end of the work: a handler goes
 * on after its client left, and a stream goes on after its handler returned.
 *
 * A handler that does not end keeps its slot for as long as its work can go on: until the time of the request is over (after
 * which it can begin no database call, `db/time-limit.ts`) and the last call it had begun has run out of time as well. Then it
 * is given up and its slot goes back (owner 2026-12-30); the log says so.
 */
interface Slot {
  readonly key: string;
  held: boolean;
  /** Handlers of this request that run now (a count: a HEAD route may wrap the handler of its GET a second time). */
  running: number;
  closed: boolean;
}
const slots = new WeakMap<FastifyRequest, Slot>();

function settle(slot: Slot, services: Services): void {
  if (!slot.held || slot.running > 0 || !slot.closed) return;
  slot.held = false;
  services.access.rate.leave(slot.key);
}

/** SEC-215: an exceeded in-flight limit answers like an exceeded class, with `Retry-After: 1`; nothing is counted. */
const tooManyAtOnce = (): DomainError => new DomainError('rate_limited', { detail: 'Too many requests at the same time.', extra: { retryAfterSeconds: 1 }, headers: { 'retry-after': '1' }, log: { limit: 'concurrency' } });

/** Takes the slot of a request and watches for the end of its response; false when every slot is taken. */
function takeSlot(request: FastifyRequest, reply: FastifyReply, key: string, services: Services): boolean {
  if (!services.access.rate.enter(key)) return false;
  const slot: Slot = { key, held: true, running: 0, closed: false };
  slots.set(request, slot);
  const { raw } = reply;
  const { socket } = request.raw;
  const closed = (): void => {
    raw.off('finish', closed);
    raw.off('close', closed);
    socket.off('close', closed); // a kept-alive connection serves more requests
    slot.closed = true;
    settle(slot, services);
  };
  raw.once('finish', closed);
  raw.once('close', closed);
  // a request queued behind another on its connection has a response the connection does not know yet: it says nothing when the connection goes
  socket.once('close', closed);
  if (raw.destroyed || socket.destroyed) closed(); // the client left while it was being authenticated: no event follows
  return true;
}

/** The gate the access hook opened for this request; absent when the limits are off or nobody is signed in. */
export function rateGateOf(request: FastifyRequest): RateGate | undefined {
  return gates.get(request);
}

/** Opens the gate of a request of `principal`: takes the token's in-flight slot, and returns what counts the request. */
export function openRateGate(request: FastifyRequest, reply: FastifyReply, principal: Principal, services: Services): RateGate {
  const { rate, rateLimits } = services.access;
  const { kind, key } = rateSubjectOf(principal, services);
  let tooMany = false;
  if (kind === 'token') {
    tooMany = !takeSlot(request, reply, key, services);
  }
  let asked = 0;
  const gate: RateGate = {
    get asked() { return asked; },
    count(rateClass) {
      asked += 1;
      if (tooMany) {
        void reply.header('x-ratelimit-limit', String(rateLimits.token.concurrency));
        void reply.header('x-ratelimit-remaining', '0');
        void reply.header('x-ratelimit-reset', String(Math.ceil(services.clock.now().getTime() / 1000) + 1));
        throw tooManyAtOnce();
      }
      const hit = rate.hit(kind, key, rateClass);
      // SEC-215: the headers are those of the class that applied.
      void reply.header('x-ratelimit-limit', String(hit.limit));
      void reply.header('x-ratelimit-remaining', String(hit.remaining));
      void reply.header('x-ratelimit-reset', String(hit.resetEpochSeconds));
      if (!hit.allowed) {
        throw new DomainError('rate_limited', { detail: 'Too many requests.', extra: { retryAfterSeconds: hit.retryAfterSeconds }, headers: { 'retry-after': String(hit.retryAfterSeconds) }, log: { limit: rateClass } });
      }
    },
  };
  gates.set(request, gate);
  return gate;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> => typeof (value as PromiseLike<unknown> | null | undefined)?.then === 'function';

/**
 * What the handler answers, or 504 when it has not by `answerMs`. A response that is under way (a stream) is left alone. The
 * handler is not stopped by it: `giveUp` is called when it has still not ended although nothing of it can be running.
 */
function answerInTime(result: PromiseLike<unknown>, request: FastifyRequest, reply: FastifyReply, limits: TimeLimits, giveUp?: () => void): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let answered = false;
    const late = (message: string): void => {
      request.log.error({ operation: (request.routeOptions.config as { operation?: string }).operation ?? null }, message);
      request.server.eventCounters?.record('error'); // OPS-410
    };
    const answer = setTimeout(() => {
      if (reply.sent || reply.raw.headersSent || reply.raw.destroyed) return;
      answered = true;
      late('a request took too long and was answered 504');
      reject(tookTooLong());
    }, limits.answerMs);
    const last = setTimeout(() => {
      // a stream that is still open is no fault; from here on its slot waits for its end alone
      if (!reply.raw.headersSent || reply.raw.writableEnded || reply.raw.destroyed) late('a handler never ended and was given up');
      giveUp?.();
    }, limits.workMs + limits.graceMs);
    last.unref();
    const ended = (): void => {
      clearTimeout(answer);
      clearTimeout(last);
    };
    result.then((value) => { ended(); resolve(value); }, (error: unknown) => {
      ended();
      if (answered && !(error instanceof DomainError)) request.log.error({ error: describeError(error) }, 'a handler failed after its request was answered 504');
      reject(error as Error);
    });
  });
}

/**
 * Sees every handler begin and end, and gives every one of them, a browser's too, its time (owner 2026-12-30), so that a slot is held for as long as its work goes on. Installed before the first route:
 * it wraps the handler of each route registered after it. (An unknown path has no route: its slot ends with its response.)
 */
export function installRateRelease(app: FastifyInstance, services: Services, limits: TimeLimits): void {
  app.addHook('onRoute', (route) => {
    const handler = route.handler;
    // not async: what the handler returns, and whether it returns anything, stays its own affair
    route.handler = function (this: FastifyInstance, request, reply) {
      const slot = slots.get(request);
      const timed = !hasTimeLimit(); // a HEAD route may wrap the handler of its GET a second time: one time for both
      const run = (): unknown => (timed ? withinTime(limits, () => handler.call(this, request, reply)) : handler.call(this, request, reply));
      if (!slot) {
        const result = run();
        return timed && isThenable(result) ? answerInTime(result, request, reply, limits) : result;
      }
      if (!slot.held) {
        // the client left before the handler began and the slot went back: work without a slot is not begun
        if (!services.access.rate.enter(slot.key)) throw tooManyAtOnce();
        slot.held = true;
      }
      slot.running += 1;
      let over = false;
      const end = (): void => {
        if (over) return;
        over = true;
        slot.running -= 1;
        settle(slot, services);
      };
      let result: unknown;
      try {
        result = run();
      } catch (error) {
        end();
        throw error;
      }
      if (!isThenable(result)) {
        end();
        return result;
      }
      void result.then(end, end);
      return timed ? answerInTime(result, request, reply, limits, end) : result;
    };
  });
}
