// API-002, MCP-001: the MCP block of a registry operation. A tool exists for an operation only while its slice is built:
// `TOOL_TABLE` lists the tools whose operations are built (P12b: the Release 1 read tools; P12c: the writers, REL-028).
// Annotations are derived per API-006, never written per tool: readOnlyHint = !mutating; destructiveHint for every delete
// operation, the two restores (ruling Z13) and `changes.apply` (a change set may contain deletes); idempotentHint for reads
// and for the closed list of naturally idempotent writes; openWorldHint always false.
import { TOOL_TABLE } from '../mcp/tool-table.ts';
import type { OperationDef } from './types.ts';

/** API-006: `naturallyIdempotent: true` is for every `*.setStatus`, `assignments.upsert`, `externalRefs.apply`, `dependencies.resolve`, `people.capacity.set`. */
const NATURALLY_IDEMPOTENT = /(\.setStatus|^assignments\.upsert|^externalRefs\.apply|^dependencies\.resolve|^people\.capacity\.set)$/;

const destructive = (operation: OperationDef): boolean =>
  operation.mutating && (operation.name.endsWith('.delete') || operation.name === 'projects.restore' || operation.name === 'people.restore' || operation.name === 'changes.apply' || operation.name === 'proposals.accept');

export function withMcpBindings(operations: readonly OperationDef[]): OperationDef[] {
  const byOperation = new Map(TOOL_TABLE.map((entry) => [entry.operation, entry.tool]));
  return operations.map((operation) => {
    const toolName = byOperation.get(operation.name);
    const natural = operation.mutating && NATURALLY_IDEMPOTENT.test(operation.name);
    const flagged = natural ? { ...operation, naturallyIdempotent: true } : operation;
    if (!toolName) return flagged;
    const annotations = { readOnlyHint: !operation.mutating, destructiveHint: destructive(operation), idempotentHint: !operation.mutating || natural, openWorldHint: false as const };
    return { ...flagged, mcp: { toolName, annotations } };
  });
}
