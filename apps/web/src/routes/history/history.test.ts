// R3-UNDO (UI-147): what the Undo history says of a change set. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { channelText, describe as words, fieldsText, historyRows, projectsOf, reasonText, stateText } from './history.ts';
import type { ChangeSet } from './history.ts';

const entity = (entityType: string, action: 'create' | 'update' | 'delete' | 'restore', label: string | null, changedPaths: string[] = [], projectKey: string | null = null) => ({ entityType, entityId: `${entityType}-${label}`, projectId: projectKey, action, versionBefore: 1, versionAfter: 2, label, projectKey, projectTitle: projectKey === null ? null : `Title of ${projectKey}`, changedPaths });
const set = (id: string, over: Partial<ChangeSet> = {}): ChangeSet => ({
  id, at: '2026-12-04T14:30:00Z', actor: { userId: 'usr_owner', tokenId: null, name: 'Owner' }, channel: 'ui', requestId: 'req_1', reason: null, proposalId: null, idMap: {}, entities: [entity('tasks', 'create', 'Build')], undoes: null, undoneBy: null, redoes: null, redoneBy: null, summary: '1 created', ...over,
}) as ChangeSet;

describe('the words of a change', () => {
  it('OWN-D138 [unit] a record is named with what was done to it and the changed fields in the words of the screens', () => {
    expect(words({ summary: '', entities: [entity('milestones', 'update', 'Design', ['/date', '/doneWhen'])] })).toBe('Milestone "Design" changed: date, done when');
    expect(words({ summary: '', entities: [entity('assignments', 'update', 'Avery', ['/allocationPercent'])] })).toBe('Allocation of Avery changed: allocation');
    // OWN-D162: an allocation that changed hands names both people, and its person has a word when only one is known
    const handed = (paths: string[], labelBefore: string | null = 'Avery') => ({ ...entity('assignments', 'update', 'Blake', paths), labelBefore });
    expect(words({ summary: '', entities: [handed(['/personId'])] })).toBe('Allocation moved from Avery to Blake');
    expect(words({ summary: '', entities: [handed(['/allocationPercent', '/personId']), entity('dependencies', 'update', 'Sign-off', ['/ownerId'])] })).toBe('Allocation moved from Avery to Blake: allocation; dependency "Sign-off" changed: owner');
    expect(words({ summary: '', entities: [handed(['/personId'], null)] })).toBe('Allocation of Blake changed: person');
    expect(words({ summary: '', entities: [entity('settings', 'update', 'Settings', ['/hoursPerDay'])] })).toBe('The settings changed: hours per day');
    expect(words({ summary: '', entities: [entity('people', 'delete', 'Blake')] })).toBe('Person "Blake" deleted');
    expect(fieldsText(['/closure/date', '/closure/outcome', '/lifecycle'])).toBe('closure, status');
    expect(fieldsText(['/name', '/date', '/status', '/number', '/kind'])).toBe('name, date, status and 2 more');
  });
  it('OWN-D138 [unit] a project that was only carried along is not named; many alike are counted; nothing at all falls back on the summary', () => {
    expect(words({ summary: '', entities: [entity('milestones', 'create', 'Design'), entity('projects', 'update', 'Alpha', ['/nextMilestoneNumber'])] })).toBe('Milestone "Design" added');
    expect(words({ summary: '', entities: [entity('projects', 'update', 'Alpha', ['/nextMilestoneNumber'])] })).toBe('Project "Alpha" changed');
    expect(words({ summary: '', entities: ['A', 'B', 'C', 'D'].map((name) => entity('projects', 'update', name, ['/health'])) })).toBe('4 projects changed: "A", "B" and 2 more');
    expect(words({ summary: '', entities: [entity('projects', 'create', 'A'), entity('tasks', 'create', 'B'), entity('tasks', 'create', 'C')] })).toBe('Project "A" added; task "B" added; and 1 more record');
    expect(words({ summary: '2 updated', entities: [] })).toBe('2 updated');
  });
  it('OWN-D138 [unit] the channel, the projects and the reason; an id the server put in a reason is never shown', () => {
    expect(['ui', 'mcp', 'api'].map(channelText)).toEqual(['On screen', 'Connector', 'API']);
    expect(projectsOf({ entities: [entity('tasks', 'update', 'A', [], 'alpha'), entity('tasks', 'update', 'B', [], 'alpha')] })).toEqual([{ key: 'alpha', title: 'Title of alpha' }]);
    expect(reasonText('Vendor slipped.')).toBe('Vendor slipped.');
    expect(reasonText('Redo of chs_01JD5K8Q2M7R4T9W3XAB6C0DEF')).toBeNull();
    expect(reasonText('Redo of chs_01JD5K8Q2M7R4T9W3XAB6C0DEF: it stands after all')).toBe('it stands after all');
    expect(reasonText(null)).toBeNull();
  });
});

describe('the rows', () => {
  it('OWN-D138 [unit] an undo is the state of the change it undid; an undone change offers Redo once; a redo is a change of its own', () => {
    const rows = historyRows([
      set('redo', { redoes: 'b' }),
      set('undo-b', { undoes: 'b', at: '2026-12-04T15:00:00Z' }),
      set('undo-a', { undoes: 'a', channel: 'mcp', at: '2026-12-04T14:45:00Z' }),
      set('b', { undoneBy: 'undo-b', redoneBy: 'redo' }),
      set('a', { undoneBy: 'undo-a' }),
    ]);
    expect(rows.map((row) => [row.change.id, row.offer, row.again])).toEqual([['redo', 'undo', true], ['b', null, false], ['a', 'redo', false]]);
    expect(rows.map((row) => stateText(row, 'America/New_York'))).toEqual(['', 'Undone 12/4/26, 10:00 AM, then redone', 'Undone 12/4/26, 9:45 AM (Connector)']);
  });

  it('owner 2026-12-30 [unit] the rows stand as the server sent them, which is the order they were saved in: a time that says otherwise moves none', () => {
    const rows = historyRows([set('third', { at: '2026-12-04T14:00:00Z' }), set('second', { at: '2026-12-04T15:00:00Z' }), set('first', { at: '2026-12-04T14:00:00Z' })]);
    expect(rows.map((row) => row.change.id)).toEqual(['third', 'second', 'first']);
  });
});

describe('archived or unarchived, closed or reopened (OWN-D178)', () => {
  type Values = Pick<ChangeSet['entities'][number], 'lifecycle' | 'archived'>;
  const said = (changedPaths: string[], values: Values = {}, action: 'update' | 'create' = 'update') => words({ summary: '', entities: [{ ...entity('projects', action, 'Alpha', changedPaths, 'alpha'), ...values }] }).replace('Project "Alpha" ', '');
  const status = (before: string, after: string): Values => ({ lifecycle: { before, after } as Values['lifecycle'] });
  const STATUS = ['/closure', '/lifecycle'];

  it('OWN-D178-AC-03 [unit] the server says which way a project was archived; one change is enough, whatever else the list holds', () => {
    expect(said(['/archived'], { archived: { before: false, after: true } })).toBe('archived');
    expect(said(['/archived'], { archived: { before: true, after: false } })).toBe('unarchived');
    expect(historyRows([set('only', { entities: [{ ...entity('projects', 'update', 'Alpha', ['/archived'], 'alpha'), archived: { before: true, after: false } }] })])[0]?.text).toBe('Project "Alpha" unarchived');
  });
  it('OWN-D178-AC-03 [unit] a project is closed or reopened when its status went from open to closed or back; what else changed is said', () => {
    for (const to of ['complete', 'deferred', 'cancelled']) expect([said(STATUS, status('active', to)), said(STATUS, status(to, 'active'))], to).toEqual(['closed', 'reopened']);
    expect(said([...STATUS, '/healthNote'], status('paused', 'cancelled'))).toBe('closed, and changed: health note');
    expect(said(['/lifecycle'], status('cancelled', 'active'))).toBe('reopened'); // it had no closure to lose
    expect(said(['/lifecycle'], status('proposed', 'active'))).toBe('changed: status');
  });
  it('OWN-D178-AC-03 [unit] a deferred project that is cancelled stays closed: neither closed nor reopened, also where the closure was dropped with it', () => {
    expect(said(['/closure/date', '/closure/kind', '/lifecycle'], status('deferred', 'cancelled'))).toBe('changed: closure, status');
    expect(said(STATUS, status('deferred', 'cancelled'))).toBe('changed: closure, status');
  });
  it('OWN-D178-AC-03 [unit] nothing is guessed: without the values both are said', () => {
    expect(said(['/archived'])).toBe('archived or unarchived');
    expect(said(STATUS)).toBe('closed or reopened');
    expect(said(['/lifecycle'])).toBe('changed: status');
    expect(said([], {}, 'create')).toBe('added');
  });
});
