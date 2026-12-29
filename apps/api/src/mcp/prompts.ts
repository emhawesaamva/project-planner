// MCP-609, MCP-304, Part 6 section 8: the prompts, rendered from the verbatim templates of `prompt-text.ts`. The tagged units are
// resolved against the tools registered in this build (a unit that names an unregistered tool is dropped, its marker removed from
// the others), `{{x}}` arguments are substituted, and a prompt that needs a tool this build lacks is not registered at all. No SDK
// import here (MCP-061): the adapter registers what this module describes.
import { z } from 'zod';
import { resolveUnits } from '../services/guide/guide.ts';
import { PROMPT_SOURCE } from './prompt-text.ts';

export interface PromptDefinition {
  name: string;
  title: string;
  description: string;
  args: z.ZodObject<z.ZodRawShape>;
  /** The tools the prompt cannot work without; it is registered only when all are (MCP-304). */
  requires: readonly string[];
}

const text = (description: string) => z.string().describe(description).optional();

export const PROMPTS: readonly PromptDefinition[] = [
  { name: 'weekly_plan_review', title: 'Weekly plan review', description: 'Reads the plan and writes the weekly review: what changed, risks, load, dependencies and the decisions the owner needs to make. Changes nothing.', requires: [],
    args: z.object({ focus: text('A goal or group name to focus on'), weeks: text('Weeks of change feed to read (default 1)') }) },
  { name: 'prepare_stakeholder_update', title: 'Stakeholder update', description: 'Prepares an update for people outside the team from presentation-safe data only. Returns the text; sends nothing.', requires: [],
    args: z.object({ audience: z.string().describe('Who it is for, for example finance leadership'), projects: text('Project keys'), goal: text('A goal name') }) },
  { name: 'triage_proposals', title: 'Triage proposals', description: 'Helps the plan owner decide open proposals: evidence, preview and a recommendation for each.', requires: ['list_proposals', 'get_proposal', 'accept_proposal'],
    args: z.object({ project: text('A project key'), limit: text('How many proposals (default 10)') }) },
  { name: 'sync_with_tracker', title: 'Sync with a tracker', description: 'Reconciles Project Planner with an external tracker by references and the change feed; reports differences to the owner.', requires: [],
    args: z.object({ system: text('The tracker system name (default jira)'), cursor: text("The hub's stored change-feed cursor"), scope: text('Project keys in scope') }) },
];

/** The prompts this build registers (every tool a prompt needs is registered). */
export const availablePrompts = (registered: ReadonlySet<string>): PromptDefinition[] => PROMPTS.filter((prompt) => prompt.requires.every((tool) => registered.has(tool)));

const DEFAULTS: Record<string, Record<string, string>> = {
  weekly_plan_review: { weeks: '1', focus: 'a focus' },
  triage_proposals: { limit: '10', project: 'no project' },
  sync_with_tracker: { system: 'jira', cursor: '<cursor>' },
};

/** REL-032 (2): until proposals exist, `sync_with_tracker` ends by telling the agent to report and apply only on instruction. */
const WITHOUT_PROPOSALS_ENDING = '\nReport the differences to the owner; apply only on instruction.';

/** The text of one prompt for these arguments and this set of registered tools; null for a name this build does not serve. */
export function renderPrompt(name: string, args: Record<string, string | undefined>, registered: ReadonlySet<string>): string | null {
  const source = PROMPT_SOURCE[name];
  const definition = PROMPTS.find((prompt) => prompt.name === name);
  if (!source || !definition || !availablePrompts(registered).includes(definition)) return null;
  const given = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined && value.trim() !== ''));
  const values: Record<string, string> = { ...DEFAULTS[name], ...given } as Record<string, string>;
  if (name === 'prepare_stakeholder_update') {
    values.audience = given.audience ?? 'the audience';
    values['projects or goal'] = given.projects ?? (given.goal ? `the goal ${given.goal}` : 'the projects in the plan');
  }
  let out = resolveUnits(source, { registeredTools: registered });
  out = out.replace(/\{\{([^}]+)\}\}/g, (whole, key: string) => values[key.trim()] ?? whole);
  if (name === 'sync_with_tracker') out += registered.has('propose_changes') ? '' : WITHOUT_PROPOSALS_ENDING;
  if (name === 'sync_with_tracker' && given.scope) out += `\nIn scope: ${given.scope}.`;
  return out;
}
