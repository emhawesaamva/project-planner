// DM-007: ids are `<prefix>_<ULID>`; the prefix list is canon C2 plus `chs` (canon C14.1).
import { createHash, randomBytes } from 'node:crypto';

export const ID_PREFIXES = [
  'usr', 'tok', 'per', 'gol', 'grp', 'prj', 'mil', 'tsk', 'asg', 'wat',
  'dep', 'evt', 'prp', 'aud', 'viw', 'att', 'chs',
] as const;
export type IdPrefix = (typeof ID_PREFIXES)[number];

// Crockford base32 without I, L, O, U (DM-007).
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Regex of one prefix, e.g. `^prj_[0-9A-HJKMNP-TV-Z]{26}$` (DM-007). */
export function idPattern(prefix: IdPrefix): RegExp {
  return new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`);
}

export function isIdPrefix(value: string): value is IdPrefix {
  return (ID_PREFIXES as readonly string[]).includes(value);
}

/** Encodes a 128-bit value as 26 Crockford base32 characters (5 bits each; the first holds 3 bits). */
function encode128(value: bigint): string {
  let out = '';
  let rest = value;
  for (let i = 0; i < 26; i += 1) {
    out = ALPHABET.charAt(Number(rest & 31n)) + out;
    rest >>= 5n;
  }
  return out;
}

export function encodeUlid(timeMs: number, random80: bigint): string {
  const time = BigInt(timeMs) & ((1n << 48n) - 1n);
  const random = random80 & ((1n << 80n) - 1n);
  return encode128((time << 80n) | random);
}

export interface IdFactory {
  /** `<prefix>_<ULID>`; strictly increasing within one process, also inside one millisecond. */
  next(prefix: IdPrefix): string;
  /** A bare monotonic ULID, for identifiers that are not documents' ids (`req_<ULID>`, DM-009). */
  ulid(): string;
}

/**
 * Monotonic factory (DM-007). Within one millisecond the 80-bit random part is incremented, so ids sort in creation
 * order. `now` and `random` are injectable so tests are deterministic.
 */
export function createIdFactory(
  now: () => number = Date.now,
  random: () => bigint = () => BigInt(`0x${randomBytes(10).toString('hex')}`),
): IdFactory {
  let lastTime = -1;
  let lastRandom = 0n;
  const ulid = (): string => {
    let time = now();
    if (time < lastTime) time = lastTime; // a clock that steps back must not break ordering
    let rand: bigint;
    if (time === lastTime) {
      rand = lastRandom + 1n;
      if (rand >= 1n << 80n) {
        time += 1; // 2^80 ids in one millisecond cannot happen; carry into the time part to stay monotonic
        rand = random();
      }
    } else {
      rand = random();
    }
    lastTime = time;
    lastRandom = rand;
    return encodeUlid(time, rand);
  };
  return { ulid, next: (prefix) => `${prefix}_${ulid()}` };
}

const defaultFactory = createIdFactory();
export function newId(prefix: IdPrefix): string {
  return defaultFactory.next(prefix);
}

/** DM-009: `req_<ULID>`, generated when a client sends no (or a malformed) `X-Request-Id`. Not a document id. */
export function newRequestId(): string {
  return `req_${defaultFactory.ulid()}`;
}

/** 2026-12-01T00:00:00Z, the fixed time part of every deterministic fixture id (QA-203). */
export const FIXTURE_EPOCH_MS = Date.UTC(2026, 11, 1);

/**
 * Deterministic id for fixtures (QA-203): `<prefix>_` + base32 of (48-bit fixture time, first 80 bits of
 * SHA-256(`<prefix>:<key>:<n>`)). Identical on every machine.
 */
export function ulidFor(prefix: IdPrefix, key: string, n = 0): string {
  const digest = createHash('sha256').update(`${prefix}:${key}:${n}`).digest();
  const random = BigInt(`0x${digest.subarray(0, 10).toString('hex')}`);
  return `${prefix}_${encodeUlid(FIXTURE_EPOCH_MS, random)}`;
}
