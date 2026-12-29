// Helpers for the simple-access-mode tests (R1-ACCESS): secrets are generated in memory, never written anywhere
// (GR-04), and the clock is settable so lifetimes and throttle windows are tested without waiting.
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Clock } from '../../src/services/clock.ts';

export const ORIGIN = 'http://localhost:3100';
export const START = new Date('2026-12-04T15:04:05.123Z');
export const DAY_MS = 24 * 60 * 60 * 1000;

/** A password and a token of the shape REL-113 requires, random per call. */
export function randomSecrets(): { password: string; token: string } {
  return { password: randomBytes(18).toString('base64url'), token: `pp_${randomBytes(32).toString('base64url')}` };
}

export class TestClock implements Clock {
  private at: number;
  constructor(start: Date = START) {
    this.at = start.getTime();
  }
  now(): Date {
    return new Date(this.at);
  }
  advance(ms: number): void {
    this.at += ms;
  }
}

export interface SignedIn {
  statusCode: number;
  cookie: string;
  setCookie: string;
}

export async function signIn(app: FastifyInstance, password: string, options: { remoteAddress?: string; origin?: string; host?: string } = {}): Promise<SignedIn> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { origin: options.origin ?? ORIGIN, ...(options.host ? { host: options.host } : {}) },
    payload: { password },
    ...(options.remoteAddress ? { remoteAddress: options.remoteAddress } : {}),
  });
  const setCookie = String(response.headers['set-cookie'] ?? '');
  return { statusCode: response.statusCode, cookie: setCookie.split(';')[0] ?? '', setCookie };
}

export async function csrfOf(app: FastifyInstance, cookie: string): Promise<string> {
  const response = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie } });
  return (response.json() as { data: { csrf: string } }).data.csrf;
}

/** The headers of a cookie-authenticated write that passes every CSRF check. */
export const writeHeaders = (cookie: string, csrf: string): Record<string, string> => ({ cookie, 'x-pp-csrf': csrf, origin: ORIGIN });
