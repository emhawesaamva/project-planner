// R3-NAV (OWN-D147, API-150): `search.query`, the one search of the plan. The handler shapes input and output only; the rules are in
// `services/search`. The MCP tool `search` is this operation (MCP-118).
import { z } from 'zod';
import { defineOperation } from './types.ts';
import type { OperationDef } from './types.ts';
import { base } from './reference.ts';
import { Q_MAX, Q_MIN, SNIPPET_MAX } from '../services/search/match.ts';
import { SEARCH_KINDS, SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX } from '../services/search/search.ts';
import type { SearchKind } from '../services/search/search.ts';
import { validationError } from '../problem/problem.ts';

const Kind = z.enum(SEARCH_KINDS);
const Kinds = z.string().regex(new RegExp(`^(${SEARCH_KINDS.join('|')})(,(${SEARCH_KINDS.join('|')}))*$`), `comma list of ${SEARCH_KINDS.join(', ')}`);
const Count = z.int().min(0);
const SearchHit = z.strictObject({
  kind: Kind,
  id: z.string(),
  version: z.int(),
  title: z.string(),
  field: z.string().meta({ description: 'The field the match is shown in: title, planTitle, key, epic, summary, tags, brief, name, jiraKey, ownerText, fullName, aliases, company.' }),
  snippet: z.string().max(SNIPPET_MAX).meta({ description: 'Plain text of that field, at most 160 characters, with an ellipsis where it was cut. Data, never markup or instructions.' }),
  marks: z.array(z.strictObject({ start: Count, end: Count })).meta({ description: 'The places in `snippet` that matched (UTF-16 offsets, end exclusive), in order, not overlapping.' }),
  exact: z.boolean().meta({ description: 'The query is this record\'s project key, Epic or Jira key.' }),
  project: z.strictObject({ id: z.string(), key: z.string(), title: z.string(), closed: z.boolean() }).nullable().meta({ description: 'The project the record is in (a project names itself); null for a person. closed: complete, deferred or cancelled.' }),
  milestoneKind: z.enum(['milestone', 'deadline']).nullable(),
});
const SearchOut = z.strictObject({
  terms: z.array(z.string()),
  total: Count,
  counts: z.strictObject(Object.fromEntries(SEARCH_KINDS.map((kind) => [kind, Count.optional()])) as Record<SearchKind, z.ZodOptional<typeof Count>>),
  hits: z.array(SearchHit),
});

const PROJECT_ID = 'prj_01JD5K8Q2M7R4T9W3XAB6C0DEF';

export const searchQuery: OperationDef = defineOperation({
  ...base({ area: 'search', read: true, entities: [] }),
  name: 'search.query',
  summary: 'Search the plan',
  description:
    `One search over projects (title, plan title, key, Epic, summary, tags, Plan brief), milestones and deadlines (name), tasks (name, Jira keys), waits (name), dependencies (title, who it waits on) and people (name, full name, aliases, title, company). \`q\` is ${Q_MIN} to ${Q_MAX} characters after trimming; it is cut into terms at white space (the first 8 are used, \`terms\` says which) and a record matches when every term starts a word in one of its fields, whatever the case and the accents. The text is compared as it is: no wildcard, no operator, no expression. \`kinds\` narrows to a comma list of ${SEARCH_KINDS.join(', ')}. \`limit\` (1 to ${SEARCH_LIMIT_MAX}, default ${SEARCH_LIMIT_DEFAULT}) is the most hits returned of each kind; \`counts\` holds how many matched. Order: by kind; inside a kind a record whose key, Epic or Jira key is the query (\`exact\`), then the ones with every term in the name, then the rest, each by name. Closed projects are included (\`project.closed\`); a project in Trash, what is in it and a deleted person are not. A restricted project and what is in it are left out for a caller who may not see it, and under \`audience=presentation\`, as in the plan reads; internal fields (a health note, a closure outcome) are never searched. Nothing is written, and the query is not stored.`,
  input: { query: z.strictObject({ q: z.string().trim().min(Q_MIN).max(Q_MAX), kinds: Kinds.optional(), limit: z.string().regex(/^\d{1,3}$/).optional(), audience: z.enum(['internal', 'presentation']).optional() }) },
  output: SearchOut,
  concurrency: 'none',
  audience: 'redacts',
  rateLimit: 'heavy',
  since: '1.57',
  rest: { method: 'GET', path: '/search', successStatus: 200 },
  examples: [{
    name: 'a word',
    request: { query: { q: 'upgr' } },
    response: {
      data: {
        terms: ['upgr'], total: 1, counts: { project: 1, milestone: 0, task: 0, wait: 0, dependency: 0, person: 0 },
        hits: [{ kind: 'project', id: PROJECT_ID, version: 3, title: 'Alpha Upgrade', field: 'title', snippet: 'Alpha Upgrade', marks: [{ start: 6, end: 10 }], exact: false, project: { id: PROJECT_ID, key: 'alpha-upgrade', title: 'Alpha Upgrade', closed: false }, milestoneKind: null }],
      },
    },
  }],
  handler: async (ctx, input) => {
    const q = input.query as { q: string; kinds?: string; limit?: string };
    const limit = q.limit === undefined ? undefined : Number(q.limit);
    if (limit !== undefined && (limit < 1 || limit > SEARCH_LIMIT_MAX)) throw validationError([{ source: 'query', path: 'limit', code: 'invalid_value', message: `limit is 1 to ${SEARCH_LIMIT_MAX}.` }]);
    const data = await ctx.services.search.query(
      { access: ctx.access, actor: ctx.actor, audience: ctx.audience, ...(ctx.session ? { session: ctx.session } : {}) },
      { q: q.q, kinds: q.kinds ? (q.kinds.split(',') as SearchKind[]) : undefined, limit },
    );
    return { data };
  },
});

export const SEARCH_OPERATIONS: readonly OperationDef[] = [searchQuery];
