// QA-112, API-115 (d): the registry contract. Returns one message per violation; an empty list passes. Run over the
// production registry in CI and over deliberately broken entries in the lint's own test.
import { AUTHZ_GROUPS } from './types.ts';
import type { OperationDef } from './types.ts';

const NAME = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*){1,2}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]*$/;
// DM-117: a preferences write is the one mutating operation that is neither audited nor a change set.
const NO_AUDIT_WRITES = new Set<string>(['users.preferences.update']);

function keysOf(schema: { shape: Record<string, unknown> } | undefined): string[] {
  return schema ? Object.keys(schema.shape) : [];
}

export function lintRegistry(operations: readonly OperationDef[]): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  const routes = new Set<string>();
  const tools = new Set<string>();
  for (const operation of operations) {
    const label = operation.name;
    if (!NAME.test(operation.name)) problems.push(`${label}: name is not <area>.<verb> or <area>.<sub>.<verb> in lower camelCase (API-005)`);
    if (names.has(operation.name)) problems.push(`${label}: duplicate name`);
    names.add(operation.name);
    const route = `${operation.rest.method} ${operation.rest.base === 'root' ? '' : '/api/v1'}${operation.rest.path}`;
    if (routes.has(route)) problems.push(`${label}: duplicate (method, path) ${route}`);
    routes.add(route);
    if (operation.rest.method === 'GET' && operation.mutating) problems.push(`${label}: a GET cannot be mutating (SEC-052)`);
    if (operation.rest.base === 'root' && !operation.rest.bare) problems.push(`${label}: a root route is a bare health route (API-004)`);
    if (!operation.summary || operation.summary.length > 80) problems.push(`${label}: summary is empty or longer than 80 characters`);
    if (!operation.description) problems.push(`${label}: description is empty`);
    if (!(AUTHZ_GROUPS as readonly string[]).includes(operation.authz.group)) problems.push(`${label}: authz.group ${String(operation.authz.group)} is not a group of API-021`);
    if (!operation.authz.minRole) problems.push(`${label}: authz.minRole is missing`);
    if (operation.mutating && operation.audit === 'none' && !NO_AUDIT_WRITES.has(operation.name)) problems.push(`${label}: a mutating operation has audit 'none' (API-115 d)`);
    if (operation.examples.length === 0) problems.push(`${label}: no example (API-111 (4))`);
    if (!operation.rateLimit) problems.push(`${label}: rate class is missing`);
    if (operation.concurrency === 'if_match' && !operation.mutating) problems.push(`${label}: if_match on a non-mutating operation`);
    if (operation.mcp) {
      if (!TOOL_NAME.test(operation.mcp.toolName)) problems.push(`${label}: MCP toolName is not snake_case`);
      if (tools.has(operation.mcp.toolName)) problems.push(`${label}: duplicate MCP toolName`);
      tools.add(operation.mcp.toolName);
    }
    // API-003: the union of path, query and body key names has no duplicates.
    const seen = new Set<string>();
    for (const key of [...keysOf(operation.input.path), ...keysOf(operation.input.query), ...keysOf(operation.input.body)]) {
      if (seen.has(key)) problems.push(`${label}: input key "${key}" appears twice across path, query and body (API-003)`);
      seen.add(key);
    }
    // Every `{param}` of the path is declared in input.path.
    for (const match of operation.rest.path.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
      const param = match[1] ?? '';
      if (!keysOf(operation.input.path).includes(param)) problems.push(`${label}: path parameter {${param}} is not declared in input.path`);
    }
  }
  return problems;
}

/**
 * API-111 (4): across the registry there is an example of each of a 409, a 422 with errors[], a 428, a write with
 * warnings and a paginated list. Checked over the registry it is given: the production registry reaches this set
 * with the operations of P2 onward (spec issue P1a-SI-6), the test registry in P1a.
 */
export function missingExampleKinds(operations: readonly OperationDef[]): string[] {
  const kinds = { conflict: false, validation: false, precondition: false, warnings: false, paginated: false };
  for (const operation of operations) {
    for (const example of operation.examples) {
      const body = example.response as Record<string, unknown> | null;
      if (example.status === 409) kinds.conflict = true;
      if (example.status === 422 && Array.isArray(body?.errors)) kinds.validation = true;
      if (example.status === 428) kinds.precondition = true;
      if (Array.isArray(body?.warnings) && body.warnings.length > 0) kinds.warnings = true;
      if (body && typeof body === 'object' && 'page' in body) kinds.paginated = true;
    }
  }
  const labels: Record<keyof typeof kinds, string> = {
    conflict: 'a 409 example', validation: 'a 422 example with errors[]', precondition: 'a 428 example', warnings: 'a write example with warnings', paginated: 'a paginated list example',
  };
  return (Object.keys(kinds) as (keyof typeof kinds)[]).filter((kind) => !kinds[kind]).map((kind) => labels[kind]);
}
