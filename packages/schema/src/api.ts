// Wire-level schemas shared by the API, the OpenAPI document and the generated client (CV-02): the timestamp as it
// travels, the request id, and the Problem document of RFC 9457 (API-060).
import { z } from 'zod';

const TIMESTAMP_WIRE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * A timestamp on the wire (API-025): ISO-8601 UTC with milliseconds and a literal `Z`. The `Timestamp` codec of
 * `primitives.ts` is the stored/API converter; this is the wire side alone, which is what OpenAPI shows and what a
 * handler returns (the codec's stored side is a `Date`, which JSON Schema cannot represent).
 */
export const WireTimestamp = z.string().regex(TIMESTAMP_WIRE, 'timestamp must be ISO-8601 UTC with milliseconds and Z').meta({ format: 'date-time' });

/** DM-009: 1-64 characters of `[A-Za-z0-9_-]`; the server generates `req_<ULID>` when the client sends none. */
export const RequestId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'request id must be 1-64 characters of [A-Za-z0-9_-]');

export const ProblemErrorSchema = z.strictObject({
  source: z.enum(['body', 'query', 'path', 'header']),
  path: z.string(),
  code: z.string(),
  message: z.string(),
  params: z.object({}).catchall(z.unknown()).optional(),
  entity: z.string().optional(),
  entityId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  operationIndex: z.int().min(0).optional(),
});

/** API-060. Code-specific members (`current`, `retryAfterSeconds`, ...) are allowed beside the common ones. */
export const ProblemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.int().min(400).max(599),
    detail: z.string(),
    instance: z.string(),
    code: z.string(),
    requestId: z.string(),
    errors: z.array(ProblemErrorSchema).optional(),
  })
  .catchall(z.unknown());
