// API `guide.get` (G03): the agent guide of Part 6 section 9, served verbatim with its tagged units resolved against the
// registered MCP tools (MCP-304). Owned by the MCP lane (REL-028). REST `GET /guide` and the tool `get_guide` are this one operation.
import { z } from 'zod';
import { DomainError } from '../problem/problem.ts';
import { guide } from '../services/guide/guide.ts';
import { TOOL_TABLE } from '../mcp/tool-table.ts';
import { defineOperation } from './types.ts';

const GuideOut = z.strictObject({ version: z.string(), text: z.string().meta({ description: 'Markdown; the same text as the resource pp://guide.' }) });

/** The tools registered in this build: the Release 1 read tools of P12b (the MCP lane adds the others with their slices). */
export const registeredToolNames = (): ReadonlySet<string> => new Set(TOOL_TABLE.map((entry) => entry.tool));

export const guideGet = defineOperation({
  name: 'guide.get',
  area: 'guide',
  summary: 'Read the agent guide',
  description: 'The rules every agent follows when reading or changing the plan (Part 6 section 9). `section` is one heading of the guide; an unknown section is 404. Same text as the MCP tool `get_guide` and the resource `pp://guide`.',
  input: { query: z.strictObject({ section: z.string().max(100).optional() }) },
  output: GuideOut,
  outputKind: 'json',
  rest: { method: 'GET', path: '/guide', successStatus: 200 },
  mcp: null,
  authz: { minRole: 'viewer', scopes: ['read'], group: 'G03', restricted: 'n/a' },
  mutating: false,
  planWrite: false,
  concurrency: 'none',
  idempotency: 'natural',
  audit: 'none',
  rateLimit: 'read',
  audience: 'n/a',
  asOf: false,
  examples: [{ name: 'section', request: { query: { section: 'Authority' } }, response: { data: { version: '2026-12-05', text: '## 2. Authority\n7. Change the plan only when the owner told you to.' }, meta: {} } }],
  problemStatuses: [404],
  since: '1.0',
  handler: async (_ctx, input) => {
    const section = (input.query as { section?: string }).section;
    const found = guide({ registeredTools: registeredToolNames() }, section);
    if (!found) throw new DomainError('not_found', { detail: 'No such guide section.' });
    return { data: found };
  },
});
