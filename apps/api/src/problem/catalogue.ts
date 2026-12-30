// API-061: the complete problem-code catalogue (code, status, title). Generated from the table of the specification at
// P1a; `apps/api/test/p01/problems.test.ts` diffs it against the specification so a drift fails the build.
// An implementation MUST NOT return another code and MUST return exactly the status shown (API-061).
export const PROBLEM_CATALOGUE = {
  bad_request: { status: 400, title: "Malformed request" },
  unauthenticated: { status: 401, title: "Authentication required" },
  session_expired: { status: 401, title: "Session expired" },
  invalid_credentials: { status: 401, title: "Invalid email or password" },
  invalid_token: { status: 401, title: "Invalid token" },
  forbidden: { status: 403, title: "Not permitted" },
  insufficient_scope: { status: 403, title: "Token scope insufficient" },
  field_not_permitted: { status: 403, title: "Field not permitted" },
  not_item_owner: { status: 403, title: "Not the owner of this item" },
  session_required: { status: 403, title: "Session required" },
  csrf_failed: { status: 403, title: "CSRF check failed" },
  reauth_required: { status: 403, title: "Recent re-authentication required" },
  password_change_required: { status: 403, title: "Password change required" },
  not_found: { status: 404, title: "Not found" },
  method_not_allowed: { status: 405, title: "Method not allowed" },
  not_acceptable: { status: 406, title: "Not acceptable" },
  request_timeout: { status: 408, title: "Request timeout" },
  version_conflict: { status: 409, title: "Version conflict" },
  duplicate: { status: 409, title: "Duplicate value" },
  in_use: { status: 409, title: "Still referenced" },
  lifecycle_transition_invalid: { status: 409, title: "Transition not allowed" },
  last_owner: { status: 409, title: "Last owner" },
  proposal_not_open: { status: 409, title: "Proposal is not open" },
  proposal_stale: { status: 409, title: "Proposal no longer applies" },
  preview_changed: { status: 409, title: "Preview changed" },
  undo_blocked: { status: 409, title: "Change set cannot be undone" },
  redo_blocked: { status: 409, title: "Change set cannot be redone" },
  idempotency_in_progress: { status: 409, title: "Request in progress" },
  payload_too_large: { status: 413, title: "Payload too large" },
  unsupported_media_type: { status: 415, title: "Unsupported media type" },
  uri_too_long: { status: 414, title: "URI too long" },
  header_too_large: { status: 431, title: "Header too large" },
  validation: { status: 422, title: "Validation failed" },
  invalid_cursor: { status: 422, title: "Invalid cursor" },
  sensitive_content: { status: 422, title: "Sensitive content rejected" },
  reason_required: { status: 422, title: "Reason required" },
  limits_exceeded: { status: 422, title: "Limit exceeded" },
  idempotency_key_reuse: { status: 422, title: "Idempotency key reused" },
  precondition_required: { status: 428, title: "If-Match or expectedVersion required" },
  rate_limited: { status: 429, title: "Too many requests" },
  write_budget_exceeded: { status: 429, title: "Write budget exceeded" },
  internal: { status: 500, title: "Internal error" },
  time_limit_exceeded: { status: 504, title: "Took too long" },
  setup_required: { status: 503, title: "Setup required" },
  mcp_disabled: { status: 503, title: "MCP disabled" },
  read_only_mode: { status: 503, title: "MCP is read-only" },
  ambiguous_reference: { status: 422, title: "Ambiguous reference" },
  entity_not_allowed: { status: 403, title: "Operation not allowed here" },
} as const satisfies Record<string, { status: number; title: string }>;

export type ProblemCode = keyof typeof PROBLEM_CATALOGUE;

export function isProblemCode(value: string): value is ProblemCode {
  return Object.hasOwn(PROBLEM_CATALOGUE, value);
}
