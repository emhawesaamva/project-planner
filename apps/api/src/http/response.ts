// API-040: the envelope and headers of an operation result.
import type { OperationDef, OpResult } from '../registry/types.ts';

export interface BuiltResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: unknown;
}

/** The envelope and headers of a result (API-040). */
export function buildResponse(operation: OperationDef, result: OpResult): BuiltResponse {
  const headers: Record<string, string | string[]> = { ...(result.headers ?? {}) };
  const status = result.status ?? operation.rest.successStatus;
  if (operation.outputKind === 'none') return { status, headers, body: undefined };
  if (operation.rest.bare) return { status, headers, body: result.data };
  if (result.etag !== undefined) headers.etag = `"${result.etag}"`;
  if (result.location !== undefined) headers.location = result.location;
  const body: Record<string, unknown> = { data: result.data };
  if (result.page && (operation.list || !operation.mutating)) body.page = result.page;
  if (!operation.list && operation.mutating) {
    body.warnings = result.warnings ?? [];
    body.changeSetId = result.changeSetId ?? null;
  }
  if (result.meta !== undefined) body.meta = result.meta;
  return { status, headers, body };
}
