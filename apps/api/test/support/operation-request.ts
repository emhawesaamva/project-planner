// The request of an operation, made from its own registry entry: shared by the sweeps that call every operation.
import { ID_PREFIXES } from '@pp/schema';
import { restUrl } from '../../src/http/routes.ts';
import type { OperationDef } from '../../src/registry/types.ts';

export const ULID = '01JD5K8Q2M7R4T9W3XAB6C0DEF';
export const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const paramsOf = (operation: OperationDef): string[] => [...operation.rest.path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] as string);

/** A value the parameter's own schema accepts and that names no record. */
export function unknownValue(operation: OperationDef, name: string): string {
  const schema = operation.input.path?.shape[name] as { safeParse(value: unknown): { success: boolean } } | undefined;
  const candidates = [...ID_PREFIXES.map((prefix) => `${prefix}_${ULID}`), 'no-such-key', '2031-01-06'];
  const found = candidates.find((candidate) => schema?.safeParse(candidate).success);
  if (found === undefined) throw new Error(`${operation.name}: no test value for the path parameter ${name}`);
  return found;
}

/** Query members an operation requires and its examples do not show. */
const REQUIRED_QUERY: Record<string, Record<string, string>> = {
  'plan.finishBy': { date: '2027-02-26' },
  'lookup.externalRef': { system: 'jira', key: 'nothing' },
};

export interface Built {
  method: OperationDef['rest']['method'];
  url: string;
  headers: Record<string, string>;
  payload?: object;
}

/** The request of an operation: its first success example, every path parameter a valid value that names nothing unless given. */
export function requestOf(operation: OperationDef, path: Record<string, string> = {}, version = 1): Built {
  const example = operation.examples.find((entry) => (entry.status ?? 200) < 300) ?? operation.examples[0];
  const url = restUrl(operation).replace(/\{([A-Za-z0-9_]+)\}/g, (_match, name: string) => encodeURIComponent(path[name] ?? unknownValue(operation, name)));
  const query = new URLSearchParams(Object.entries({ ...((example?.request?.query ?? {}) as Record<string, unknown>), ...(REQUIRED_QUERY[operation.name] ?? {}) }).map(([key, value]): [string, string] => [key, String(value)]));
  const body = example?.request?.body;
  return {
    method: operation.rest.method,
    url: query.size > 0 ? `${url}?${query.toString()}` : url,
    headers: operation.concurrency === 'if_match' ? { 'if-match': `"${version}"` } : {},
    ...(body !== undefined && body !== null ? { payload: body as object } : UNSAFE.has(operation.rest.method) && operation.input.body ? { payload: {} } : {}),
  };
}
