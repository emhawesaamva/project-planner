// R2-JOURNEYS lane J5 (OWN-D63, OWN-D64): the agent is given the rule and the number. Today is Mon 2026-12-21.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { dropTestDbs } from '../support/testdb.ts';
import { refApp } from '../support/ref.ts';
import { makeProject } from '../support/projects.ts';
import { fixedClock } from '../../src/services/clock.ts';
import { GUIDE_SOURCE } from '../../src/services/guide/guide-text.ts';
import { TOOL_TABLE } from '../../src/mcp/tool-table.ts';

afterAll(dropTestDbs);

const CLOCK = fixedClock(new Date('2026-12-21T12:00:00Z'));
const ok = (response: { status: number; body: unknown }, status = 201) => expect(response.status, JSON.stringify(response.body)).toBe(status);
const describeTool = (name: string): string => TOOL_TABLE.find((entry) => entry.tool === name)?.description ?? '';

describe('UC-30 a change that leaves a milestone out of reach is shown in the dry run', () => {
  it('UC-30-AC-01 [api] halving an allocation lists each milestone whose task end date moves, and marks the one now dated before it', async () => {
    const r = await refApp({ label: 'uc30', clock: CLOCK });
    try {
      const person = await r.call('POST', '/people', { body: { name: 'Uc30 Person', kind: 'team', capacity: [{ from: '2026-12-01', percent: 100 }] } });
      ok(person);
      const p = await makeProject(r, { type: 'work', lifecycle: 'active', startDate: '2026-12-21' });
      const asg = await r.call('POST', `/projects/${p.key}/assignments`, { body: { personId: person.body.data.id, allocationPercent: 100 } });
      ok(asg);
      // 10 days of tasks at 100% from Mon 12/21 end Tue 1/5 (12/25 and 1/1 are holidays, OWN-D99); the milestone is on that day, and a later one holds the End date
      const m = (await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Pilot', date: '2027-01-05', reason: 'Set up.' } })).body.data as { id: string };
      ok(await r.call('POST', `/projects/${p.key}/milestones`, { body: { name: 'Go live', date: '2027-03-01', reason: 'Set up.' } }));
      ok(await r.call('POST', `/projects/${p.key}/tasks`, { body: { name: 'build', milestoneId: m.id, effortDays: 10, reason: 'Set up.' } }));
      const preview = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'assignments', id: asg.body.data.id, expectedVersion: asg.body.data.version, data: { allocationPercent: 50 } }] } });
      ok(preview, 200);
      const impact = preview.body.data.impact as { finishChanges: unknown[]; milestoneChanges: Record<string, unknown>[] };
      expect(impact.finishChanges).toEqual([]); // the End date is held by Go live, so finishChanges alone says nothing
      expect(impact.milestoneChanges).toEqual([expect.objectContaining({ milestoneId: m.id, name: 'Pilot', dateBefore: '2027-01-05', dateAfter: '2027-01-05', taskEndBefore: '2027-01-05', taskEndAfter: '2027-01-20', beforeTaskEnd: true })]);
      // a change that moves no milestone lists none
      const rename = await r.call('POST', '/changes/preview', { body: { operations: [{ op: 'update', entity: 'assignments', id: asg.body.data.id, expectedVersion: asg.body.data.version, data: { role: 'Lead' } }] } });
      expect(rename.body.data.impact.milestoneChanges).toEqual([]);
      for (const tool of ['update_task', 'create_wait', 'update_wait']) expect(describeTool(tool), tool).toContain('milestoneChanges');
      expect(GUIDE_SOURCE).toContain('impact.milestoneChanges');
    } finally { await r.close(); }
  });
});

describe('the guide holds the rules the review found missing', () => {
  it('UC-31-AC-01 [mcp] closing a project, splitting a project and people each have a rule; people are created and updated through apply_changes', () => {
    expect(GUIDE_SOURCE).toContain('39. Closing a project');
    expect(GUIDE_SOURCE).toContain('40. Splitting a project');
    expect(GUIDE_SOURCE).toContain('41. People: add a person with apply_changes');
    expect(GUIDE_SOURCE).toContain('project.closure_before_start');
  });
  it('OWN-D157-AC-11 [mcp] the guide rule for a split says what the screen does: one apply_changes that creates the new project and copies in it, points other projects\' dependencies at the copies and deletes the originals', () => {
    const rule = GUIDE_SOURCE.split('\n').find((line) => line.startsWith('40. Splitting a project')) ?? '';
    for (const words of ['items cannot change project', 'One apply_changes with allowDeletes, dry-run first', 'create the new project (tempId; the owner\'s start date)', 'full copies of the chosen milestones, tasks, people and those milestones\' dependencies', 'point other projects\' dependencies on a moved milestone at its copy', 'delete the originals', 'both End dates']) expect(rule, words).toContain(words);
    expect(rule).not.toContain('set_assignment'); // the steps of the manual split are gone
  });
  it('OWN-D156-AC-09 [mcp] the guide has a rule for a hand-over on one project with apply_changes: the assignment gets the receiver, a receiver already on it gets the sum capped at 100, the open dependencies get the new owner', () => {
    const rule = GUIDE_SOURCE.split('\n').find((line) => line.startsWith('44. Hand-over on one project')) ?? '';
    for (const words of ['one apply_changes', "personId of the leaver's assignment", "delete the leaver's and add the allocations, at most 100", "ownerId of the leaver's open dependencies", 'A stakeholder does no work']) expect(rule, words).toContain(words);
  });
  it('UC-32-AC-01 [mcp] a task has no partial completion (OWN-D64)', () => {
    expect(GUIDE_SOURCE).toContain('A task has no partial completion: it counts in full until it is done.');
    expect(GUIDE_SOURCE).toContain('exist only on a project whose tasks carry no days');
  });
  it('UC-33-AC-01 [mcp] a dependency moves no date and a wait moves no milestone', () => {
    expect(GUIDE_SOURCE).toContain('42. A dependency records that a project waits on something; it moves no date.');
    expect(GUIDE_SOURCE).toContain('43. A wait moves the End date and no dated milestone.');
    expect(describeTool('create_dependency')).toContain('leave needBy empty');
  });
  it('OWN-D150-AC-18 [mcp] what the texts of update_project and list_projects no longer have room for is said to the model: in the tool text, or in the guide', () => {
    const said = (tool: string, words: string, inGuide: string): void => expect(describeTool(tool).includes(words) || GUIDE_SOURCE.includes(inGuide), `${tool}: ${words}`).toBe(true);
    said('update_project', 'Writing remainingDays stamps it with today', 'A write of them is stamped with today.');
    said('update_project', 'the old key redirects', 'A new key renames a project; the old key redirects.');
    said('update_project', 'set lifecycle to complete, deferred or cancelled with a closure', 'To retire a project set lifecycle to complete, deferred or cancelled with a closure.');
    said('update_project', 'project.size_from_tasks', 'a write of them is refused (project.size_from_tasks)');
    said('list_projects', 'Use get_project for details.', 'Use get_project for details.');
    // one sentence for every start move, and the projects that wait (OWN-D150 a, b)
    expect(GUIDE_SOURCE).toContain("an event's finish and its milestones that are not done");
    expect(GUIDE_SOURCE).not.toContain('by the same days');
    expect(GUIDE_SOURCE).toContain('impact.waitingChanges');
  });
  it('OWN-D162-AC-13 [mcp] the rule for a dry run names every list of its impact that says what moves, the work that ends later behind a held End date included (OWN-D163)', () => {
    const rule = GUIDE_SOURCE.split('\n').find((line) => line.startsWith('21. Dry run first')) ?? '';
    for (const list of ['finishChanges', 'workEndChanges', 'milestoneChanges', 'waitChanges', 'waitingChanges']) expect(rule, list).toContain(`impact.${list}`);
    expect(rule).toContain('each project whose work ends later while its End date stays');
    expect(rule).toContain('"no End date" where hadSchedule or hasSchedule is false'); // OWN-D169
  });
  it('UC-34-AC-01 [mcp] a guide edit without a new version line fails: the recorded hash belongs to the recorded version', () => {
    const recorded = JSON.parse(readFileSync(fileURLToPath(new URL('./guide-version.json', import.meta.url)), 'utf8')) as { version: string; sha256: string };
    const [first, ...rest] = GUIDE_SOURCE.split('\n');
    const hash = createHash('sha256').update(rest.join('\n')).digest('hex');
    expect(first).toBe(`version: ${recorded.version}`);
    // When this fails: the guide text changed. Give the guide a new `version:` date and record it with the new hash in guide-version.json.
    expect(hash, 'the guide text changed: set a new version line and update guide-version.json').toBe(recorded.sha256);
    expect(GUIDE_SOURCE).not.toContain('the screens only show the plan');
  });
});
