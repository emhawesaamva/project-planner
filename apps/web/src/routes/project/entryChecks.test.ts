// R2-PAGE step 7: cross-checks over the whole data entry of the project page. Synthetic values only.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bodyOf as assignmentBody } from './assignmentForm.ts';
import { bodyOf as dependencyBody, changedFields as dependencyPatch, EMPTY_DEPENDENCY } from './dependencyForm.ts';
import { bodyOf as milestoneBody, EMPTY_MILESTONE } from './milestoneForm.ts';
import { PROJECT_FIELDS, fieldSpec } from './projectFields.ts';
import { bodyOf as taskBody, EMPTY_TASK } from './taskForm.ts';
import { moveReason } from './milestoneMoves.ts';
import { canWriteWaits } from './waitForm.ts';

const here = new URL('.', import.meta.url).pathname;
const entry = new URL('../../components/entry/', import.meta.url).pathname;
const sources = (dir: string): { file: string; text: string }[] => readdirSync(dir).filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.')).map((name) => ({ file: name, text: readFileSync(`${dir}${name}`, 'utf8') }));
const pageCode = [...sources(here), ...sources(entry)];
const dates = { today: '2026-12-04', fiscalYearStartMonth: 10 };
const days = { units: 'days' as const, hoursPerDay: 7.5 };

describe('cross-checks of the project page data entry (R2-PAGE step 7)', () => {
  it('REL/AC-08 [unit] no write of the page asks for or sends a reason: no body of any form carries one, and the write module never names the field', () => {
    const project = { id: 'prj_1', version: 1, type: 'work' as const, title: 'T', summary: null, startDate: null, finishDate: null, sizeDays: null, remainingDays: null, epic: null, goalIds: [], groupId: null, health: 'on-track' as const, healthNote: null, tags: [], brief: null };
    const context = { ...dates, units: days, goals: [], groups: [] };
    const bodies: object[] = [
      milestoneBody({ ...EMPTY_MILESTONE, name: 'M', date: '+2w' }, { kind: 'milestone', event: false, dates, count: 1 }),
      milestoneBody({ ...EMPTY_MILESTONE, name: 'D', date: '2027-03-31', deadlineType: 'hard' }, { kind: 'deadline', event: false, dates, count: 1 }),
      taskBody({ ...EMPTY_TASK, name: 'T', days: '2' }, days),
      assignmentBody({ personId: 'per_1', allocation: '20%', role: 'Lead' }),
      dependencyBody({ ...EMPTY_DEPENDENCY, title: 'D' }, dates),
      dependencyPatch({ type: 'decision', title: 'Old', target: null, milestoneId: null, needBy: null, ownerId: null, ownerText: null }, { ...EMPTY_DEPENDENCY, type: 'decision', title: 'New' }, dates),
      ...PROJECT_FIELDS.map((field) => fieldSpec(field, project, context).patch('x')),
    ];
    for (const body of bodies) expect(Object.keys(body)).not.toContain('reason');
    const writes = (pageCode.find((source) => source.file === 'entryWrites.ts')?.text ?? '').split('\n').filter((line) => !/^\s*(\/\/|\/\*\*)/.test(line)).join('\n'); // the code, not its comments
    expect(writes).not.toMatch(/\breason\b/);
    // no field of any form or host asks the planner for a reason
    for (const source of pageCode) expect(source.text, source.file).not.toMatch(/label[:=]\s*['"{`]*Reason/i);
  });
  it('P03/AC-33 [unit] the page has no Undo of its own: its code sends no undo, redo, list or get of a change set and binds no ⌘Z, and every write goes through a host that offers Undo in the toast (R3-UNDO); the one multi-record write goes through changes.apply', () => {
    for (const source of pageCode) {
      expect(source.text, source.file).not.toMatch(/\/changes\/\{changeSetId\}|changes\.undo|changes\.redo|\/undo'|\/redo'/);
      expect(source.text, source.file).not.toMatch(/key === 'z'|metaKey && .*'z'/i);
      expect(source.text, source.file).not.toMatch(/>\s*Undo\s*<|label: 'Undo'/);
    }
    // R3-UNDO: the three hosts of the entry components and "Pin all" hand each accepted write to the one undo of the app; nothing else of the page shows a toast
    for (const file of ['EntryDialog.tsx', 'InlineEdit.tsx', 'useQuickWrite.ts', 'Sections.tsx']) {
      const text = pageCode.find((source) => source.file === file)?.text ?? '';
      expect(text, file).toMatch(/undo\.during\(/);
      expect(text, file).toMatch(/undo\.saved\(/);
    }
    for (const source of pageCode) expect(source.text, source.file).not.toMatch(/useToasts|toasts\.push/);
    // every write of the entry module names one record; the one write of several records (Pin all milestones) is one change set through `changes.apply`
    const writes = pageCode.find((source) => source.file === 'entryWrites.ts')?.text ?? '';
    expect(writes).not.toContain("api.POST('/changes'");
    const paths = [...writes.matchAll(/api\.(POST|PATCH|DELETE)\('([^']+)'/g)].map((match) => `${match[1]} ${match[2]}`);
    expect(paths).toEqual([
      'PATCH /projects/{projectRef}',
      'POST /projects/{projectRef}/milestones', 'PATCH /milestones/{milestoneId}', 'DELETE /milestones/{milestoneId}', 'POST /milestones/{milestoneId}/status',
      'POST /projects/{projectRef}/tasks', 'PATCH /tasks/{taskId}', 'DELETE /tasks/{taskId}', 'POST /tasks/{taskId}/status',
      'POST /projects/{projectRef}/assignments', 'PATCH /assignments/{assignmentId}', 'DELETE /assignments/{assignmentId}',
      'POST /projects/{projectRef}/dependencies', 'PATCH /dependencies/{dependencyId}', 'POST /dependencies/{dependencyId}/resolve', 'DELETE /dependencies/{dependencyId}', // OWN-D66
    ]);
    const moves = pageCode.find((source) => source.file === 'milestoneMoves.ts')?.text ?? '';
    expect(moves).toContain("api.POST('/changes'");
    expect(moveReason([{ id: 'a', version: 1, name: 'A', from: null, to: '2027-01-08' }, { id: 'b', version: 1, name: 'B', from: null, to: '2027-01-15' }])).toBe('2 milestones pinned to their planned dates.');
  });
  it('the page offers no delete-project, rename-key, rank or capacity write, and no assignment from or to (OWN-D57, OWN-D128, OWN-D54); the status is changed only through the dialogs of the Projects screen, and the explanation before them has no write in it (OWN-D84, OWN-D115)', () => {
    const writes = pageCode.find((source) => source.file === 'entryWrites.ts')?.text ?? '';
    expect(writes).not.toMatch(/activate|pause|resume|complete|defer|cancel|reopen|rename|restore|capacity/i);
    expect(writes).not.toMatch(/DELETE\('\/projects/);
    for (const file of ['StatusDialog.tsx', 'statusInfo.ts']) {
      const text = pageCode.find((source) => source.file === file)?.text ?? '';
      expect(text, file).not.toBe('');
      expect(text, file).not.toMatch(/entryWrites|api\/client|useEntryWrite|useQuickWrite|api\.(POST|PATCH|DELETE)|<(a|input|select|textarea|button)\b|<Link\b/);
      expect((text.match(/<Button\b/g) ?? []).length, file).toBe(file === 'StatusDialog.tsx' ? 3 : 0); // Close, a status that is allowed, the closure
    }
    expect(writes).not.toMatch(/'(lifecycle|rank|key|visibility|from|to)'/); // no such field in any body the page can send
    // OWN-D67: the finish date is a field of the project patch, offered for an event only (a work project's End date is calculated)
    expect(writes).toContain("'finishDate'");
    const page = pageCode.find((source) => source.file === 'Project.tsx')?.text ?? '';
    expect(page.match(/edit\('finishDate'/g) ?? []).toHaveLength(1);
    expect(page).toMatch(/\{event \? <><span>\{' to '\}<\/span>\{edit\('finishDate'/);
    for (const field of PROJECT_FIELDS) expect(['lifecycle', 'rank', 'key', 'type', 'visibility']).not.toContain(field);
  });
  it('every control of the page uses the one permission rule: the owner and a planner write, everyone else reads', () => {
    const gated = pageCode.filter((source) => /canWriteWaits\(/.test(source.text)).map((source) => source.file).sort();
    expect(gated).toEqual(['FinishByDrawer.tsx', 'Project.tsx', 'Sections.tsx', 'waitForm.ts']);
    const sections = pageCode.find((source) => source.file === 'Sections.tsx')?.text ?? '';
    expect((sections.match(/canWriteWaits\(session\.data\)/g) ?? []).length).toBe(6); // brief, milestones, waits, tasks, people, dependencies
    expect(canWriteWaits({ authenticated: true, user: { role: 'viewer' } })).toBe(false);
  });
});
