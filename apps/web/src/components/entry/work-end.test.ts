// OWN-D163: the sentence of the preview line when the work ends later while the End date stays. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { WORK_ENDS_NAMED, previewSentences, previewText } from './preview.ts';
import type { WorkEndChange } from './preview.ts';

const change = (over: Partial<WorkEndChange> = {}): WorkEndChange => ({ projectId: 'prj_1', projectKey: 'alpha', before: '2027-01-15', after: '2027-02-22', endDate: '2027-02-26', workingDaysLeft: 4, ...over });
const said = (changes: WorkEndChange[] | undefined, finishChanges: { projectId: string; projectKey: string; before: string; after: string }[] = [], projectId = 'prj_1') =>
  previewSentences({ valid: true, sideEffects: [], impact: { finishChanges, milestoneChanges: [], ...(changes ? { workEndChanges: changes } : {}) } }, projectId);

describe('the end of the work in the preview line (OWN-D163)', () => {
  it('OWN-D163-AC-08 [unit] says the old and the new end of the work and the working days left before the End date moves, as a sentence of its own after "No End date moves"', () => {
    expect(said([change()])).toEqual(['No End date moves', 'The work ends 1/15/27 → 2/22/27, with 4 working days left before the End date moves']);
    expect(said([change({ workingDaysLeft: 1 })])?.[1]).toBe('The work ends 1/15/27 → 2/22/27, with 1 working day left before the End date moves');
    expect(said([change({ workingDaysLeft: 0 })])?.[1]).toBe('The work ends 1/15/27 → 2/22/27, with no working days left before the End date moves');
    expect(said([change({ after: null, workingDaysLeft: null })])?.[1]).toBe('The work no longer has an end (1/15/27 before): it has no start date, no Scope or nobody who can work on it');
    expect(previewText({ valid: true, sideEffects: [], impact: { finishChanges: [], milestoneChanges: [], workEndChanges: [change()] } }, 'prj_1'))
      .toBe('No End date moves. The work ends 1/15/27 → 2/22/27, with 4 working days left before the End date moves.');
  });
  it('OWN-D163-AC-09 [unit] says nothing when the server lists nothing, names another project by its key, and counts more than three, those whose work has no end apart', () => {
    expect(said([])).toEqual(['No End date moves']);
    expect(said(undefined)).toEqual(['No End date moves']);
    const move = { projectId: 'prj_1', projectKey: 'alpha', before: '2027-02-05', after: '2027-02-19' };
    expect(said([change({ projectId: 'prj_2', projectKey: 'beta' })], [move])).toEqual(['End date 2/5/27 → 2/19/27', 'beta: the work ends 1/15/27 → 2/22/27, with 4 working days left before the End date moves']);
    const many = Array.from({ length: WORK_ENDS_NAMED + 1 }, (_, i) => change({ projectId: `prj_${i + 5}`, projectKey: `p-${i}` }));
    expect(said(many.slice(1))).toHaveLength(1 + WORK_ENDS_NAMED);
    expect(said(many)).toEqual(['No End date moves', 'In 4 projects the work ends later, with few working days left before the End date moves']);
    const lost = many.map((one) => ({ ...one, after: null, workingDaysLeft: null }));
    expect(said(lost)).toEqual(['No End date moves', 'In 4 projects the work no longer has an end']);
    expect(said([...many.slice(1), ...lost.slice(0, 1)])?.slice(1)).toEqual(['In 3 projects the work ends later, with few working days left before the End date moves', 'In 1 project the work no longer has an end']);
  });
  it('OWN-D169-AC-09 [unit] a project that loses its schedule while a milestone holds the day is told once: it has no End date any more', () => {
    const lost = { projectId: 'prj_1', projectKey: 'alpha', before: '2027-02-26', after: '2027-02-26', hadSchedule: true, hasSchedule: false };
    const gone = change({ after: null, workingDaysLeft: null });
    expect(previewText({ valid: true, sideEffects: [], impact: { finishChanges: [lost], milestoneChanges: [], workEndChanges: [gone] } }, 'prj_1')).toBe('The project would have no End date any more (2/26/27 now).');
    expect(previewSentences({ valid: true, sideEffects: [], impact: { finishChanges: [lost], milestoneChanges: [], workEndChanges: [gone, change({ projectId: 'prj_2', projectKey: 'beta' })] } }, 'prj_1')).toHaveLength(2);
  });
});
