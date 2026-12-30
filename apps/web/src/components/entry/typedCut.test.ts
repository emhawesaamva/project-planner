// Owner 2026-12-30: a typed or pasted direction character that the server takes out of a single line is said before the save, and only there. The table is judged
// with the server's own rule (`asSent`), so a field whose type changes there fails here.
import { ClosureInput, Reason, asSent, assignmentPatchShape, dependencyPatchShape, eventFields, goalFields, groupFields, isNameMember, milestonePatchShape, personFields, projectPatchShape, settingsPatchFields, taskPatchShape, waitPatchShape } from '@pp/schema';
import { describe, expect, it } from 'vitest';
import { fieldSpec } from '../../routes/project/projectFields.ts';
import type { FieldContext, ProjectValues } from '../../routes/project/projectFields.ts';
import { holdsOf, typedCut } from './cutLine.ts';

type Schema = Parameters<typeof asSent>[0];

const MARK = '\u202e';
const said = (names: string): string => `Hidden characters that cannot be saved are left out of ${names}. Every character you can see stays.`;
const field = (label: string, text: string, opened = '', holds: 'name' | 'line' | 'markdown' = 'line') => ({ label, text, opened, holds });
const holdsInServer = (member: string, schema: Schema): string => (isNameMember(member) ? 'name' : asSent(schema, `a${MARK}b`) === 'ab' ? 'line' : 'markdown');

describe('hidden characters in typed text (owner 2026-12-30)', () => {
  it('[unit] a line that was typed is named once it holds one; a text that is as it was, a name and Markdown are not', () => {
    expect(typedCut([field('Summary', `Move${MARK} it`), field('Role', 'Lead')])).toBe(said('Summary'));
    expect(typedCut([field('Title', `a\u2067b`), field("Owner's name", `${MARK}c`), field('Reason', `d\u2069`)])).toBe(said("Title, Owner's name and Reason"));
    expect(typedCut([field('Title', `a${MARK}`, `a${MARK}`)])).toBeNull(); // stored, and not sent
    expect(typedCut([field('Title', `a${MARK}b`, `a${MARK}`)])).toBe(said('Title'));
    expect(typedCut([field('Name', `a${MARK}`, '', 'name'), field('Brief', `a${MARK}`, '', 'markdown')])).toBeNull(); // refused with a message; kept
    expect(typedCut([field('Title', 'Déjà vu, 日本 \u200f')])).toBeNull(); // what the server keeps is not named
  });

  it('[unit] every text field of the dialogs is judged as the server judges its member', () => {
    const shape = (of: { shape: object }): Record<string, Schema> => of.shape as Record<string, Schema>;
    const forms: readonly [Record<string, Schema>, Readonly<Record<string, string>>][] = [
      [shape(projectPatchShape), { title: 'text', summary: 'text' }],
      [shape(ClosureInput), { outcome: 'textarea' }],
      [shape(milestonePatchShape), { name: 'text', doneWhen: 'textarea' }],
      [shape(taskPatchShape), { name: 'text', description: 'textarea' }],
      [shape(waitPatchShape), { name: 'text', description: 'textarea' }],
      [shape(dependencyPatchShape), { title: 'text', ownerText: 'text' }],
      [shape(assignmentPatchShape), { role: 'text' }],
      [goalFields, { name: 'text', outcome: 'markdown' }],
      [groupFields, { name: 'text', description: 'text' }],
      [eventFields, { name: 'text', description: 'markdown' }],
      [personFields, { name: 'text', company: 'text' }],
      [settingsPatchFields, { installationName: 'text', jiraBaseUrl: 'text' }],
      [{ reason: Reason }, { reason: 'text' }],
    ];
    for (const [members, editors] of forms) for (const [member, editor] of Object.entries(editors)) expect(holdsOf(member, editor), member).toBe(holdsInServer(member, members[member] as Schema));
  });

  it('[unit] so is every text of the project that is edited in place, the long ones in a large editor included', () => {
    const project = { title: 'T', summary: null, healthNote: null, brief: null, tags: [], goalIds: [], groupId: null, health: 'on-track', epic: null } as unknown as ProjectValues;
    const context = { goals: [], groups: [], units: { units: 'days', hoursPerDay: 7.5 }, today: '2026-12-30', fiscalYearStartMonth: 1 } as unknown as FieldContext;
    for (const name of ['title', 'summary', 'healthNote', 'brief'] as const) {
      const spec = fieldSpec(name, project, context);
      expect(spec.holds ?? holdsOf('', spec.editor), name).toBe(holdsInServer(name, (projectPatchShape.shape as Record<string, Schema>)[name] as Schema));
    }
  });
});
