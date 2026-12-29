// SEC-302, SEC-303 (OWN-D160, OWN-D176): what holds for every text, key and level of a request, whatever its schema says. Both adapters judge with it, once,
// what the caller sent, so a new operation or field has it without naming it:
//   - a control character (NUL, C0 but the line feed and the tab, DEL, C1) is refused in every text and every query value;
//   - a bidirectional override is refused in a name (what a record is called and looked up by) and taken out of every other single line (`asSent`); Markdown keeps it;
//   - a key starts with no `$` and holds no dot and no NUL, and `__proto__`, `constructor` and `prototype` are no keys;
//   - an object or list lies at most 8 levels deep.
// It judges what a caller SENDS, never what is stored: a record from before the rule stays readable, and editable in its other fields, an undo and a redo
// write it back letter by letter, and what the server itself puts beside the caller's words from the plan (the preview of a dry run) is not judged.
import { asSent, hasBidi, hasControls, isNameMember } from '@pp/schema';
import type { z } from 'zod';
import { PRODUCTION_ENTITIES } from '../entities/index.ts';
import type { ProblemError } from '../problem/problem.ts';

export const MAX_DEPTH = 8;
const MAX_ERRORS = 100;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const badKey = (key: string): boolean => key === '' || key.startsWith('$') || key.includes('.') || key.includes('\0') || FORBIDDEN_KEYS.has(key);

const pointer = (path: readonly (string | number)[]): string => path.map((part) => `/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

/** The faults of a parsed JSON body. A key at fault is never repeated: the path is that of the object it is in. */
export function bodyFaults(body: unknown): ProblemError[] {
  const errors: ProblemError[] = [];
  const add = (path: readonly (string | number)[], code: string, message: string): void => void errors.push({ source: 'body', path: pointer(path), code, message });
  const walk = (value: unknown, path: readonly (string | number)[], depth: number, name: boolean): void => {
    if (errors.length >= MAX_ERRORS) return;
    if (typeof value === 'string') {
      if (hasControls(value)) add(path, 'invalid_format', 'Control characters are not allowed.');
      else if (name && hasBidi(value)) add(path, 'invalid_format', 'A name cannot hold characters that change the direction of the text.');
      return;
    }
    if (value === null || typeof value !== 'object') return;
    if (depth > MAX_DEPTH) return add(path, 'too_big', `Nested deeper than ${MAX_DEPTH} levels.`);
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) walk(item, [...path, index], depth + 1, name);
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      if (badKey(key)) add(path, 'invalid_key', 'A key is empty, starts with $, holds a dot or is a reserved word.');
      else walk(item, [...path, key], depth + 1, isNameMember(key));
    }
  };
  walk(body, [], 1, false);
  return errors;
}

/** The faults of the query values. */
export const queryFaults = (query: Readonly<Record<string, string>>): ProblemError[] =>
  Object.entries(query).flatMap(([key, value]) => (hasControls(value) ? [{ source: 'query' as const, path: hasControls(key) ? '' : key, code: 'invalid_format', message: 'Control characters are not allowed.' }] : []));

/** A body as it goes to its schema (`asSent`); the operations of a change set hold the fields of their entity, which the body's own schema does not name. */
export function sentBody(schema: z.ZodType, body: unknown): unknown {
  const sent = asSent(schema, body) as Record<string, unknown> | null | undefined;
  if (sent === null || typeof sent !== 'object' || !Array.isArray(sent.operations)) return sent;
  return {
    ...sent,
    operations: sent.operations.map((operation: unknown) => {
      const { op, entity, data } = (operation ?? {}) as { op?: unknown; entity?: unknown; data?: unknown };
      const def = typeof entity === 'string' ? PRODUCTION_ENTITIES.get(entity) : undefined;
      return def && data !== null && typeof data === 'object' ? { ...(operation as object), data: asSent(op === 'create' ? def.createSchema : def.patchSchema, data) } : operation;
    }),
  };
}
