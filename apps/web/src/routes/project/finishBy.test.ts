import { describe, expect, it } from 'vitest';
import { answerCards, applyOperation, endText, questionText } from './finishBy.ts';
import type { FinishByAnswer } from './finishBy.ts';

const DAYS = { units: 'days', hoursPerDay: 7.5 } as const;
const answer = (over: Partial<FinishByAnswer> = {}): FinishByAnswer => ({
  projectId: 'prj_1', projectVersion: 4, date: '2027-02-26', finish: '2027-03-03', already: false, startDate: '2027-02-01', anchor: '2027-02-01', remainingDays: 10, sizeDays: 12, sizeSource: 'entered', heldBy: [],
  morePeople: { possible: true, peopleNow: 0.46, peopleNeeded: 0.53, allocationNow: 70, allocationNeeded: 80.1, withinLimit: true, finish: '2027-02-26', peopleFirstDay: 0.46, overNow: [] },
  lessScope: { possible: true, remainingDays: 8.74, cutDays: 1.26, sizeDays: 10.74, finish: '2027-02-26' },
  earlierStart: { possible: true, startDate: '2027-01-27', finish: '2027-02-26' }, ...over,
});

describe('the words of the finish-by drawer (R3-ASSIST)', () => {
  it('OWN-D145-AC-10 [unit] the question, the three answers in people, days and dates, in the unit of the page, and none of them when it already finishes', () => {
    expect(questionText('2027-02-26')).toBe('What would it take to finish by 2/26/27?');
    expect(endText(answer())).toBe('The End date is 3/3/27. Each of these is enough on its own.');
    const no = { possible: false, reason: 'held' } as const;
    expect(endText(answer({ morePeople: no, lessScope: no, earlierStart: no }))).toBe('The End date is 3/3/27. None of these is possible.');
    expect(endText(answer({ morePeople: no, lessScope: no }))).toBe('The End date is 3/3/27. One of these is possible, and it is enough on its own.');
    expect(endText(answer({ earlierStart: no }))).toBe('The End date is 3/3/27. Two of these are possible, and each is enough on its own.');
    expect(endText(answer({ finish: null }))).toBe('The End date is beyond the planning horizon. Each of these is enough on its own.');
    const cards = answerCards(answer(), DAYS, true);
    expect(cards.map((card) => [card.title, card.main])).toEqual([
      ['More people', '0.53 people instead of 0.46'], ['Less scope', '8.74 days left to do instead of 10 days'], ['Earlier start', 'Start Wed 1/27/27 instead of Mon 2/1/27'],
    ]);
    expect(cards.map((card) => card.lines)).toEqual([
      ['From 2/1/27 on, that is allocations that add up to 80.1% instead of 70%. It would finish on 2/26/27.', 'The people on it now can give this without anyone going above 110% in a month.'],
      ['That is 1.26 days less, and a Scope of 10.74 days instead of 12 days. It would finish on 2/26/27.'],
      ['This is the latest start that is early enough. The dated milestones that are not done and the waits move with it. It would finish on 2/26/27.'],
    ]);
    expect(answerCards(answer(), DAYS, false)[2]?.lines[0]).not.toContain('move with it');
    expect(answerCards(answer({ sizeSource: 'tasks' }), { units: 'hours', hoursPerDay: 7.5 }, false)[1]).toMatchObject({ main: '65.6 hours left to do instead of 75 hours', lines: [expect.any(String), 'The Scope comes from the tasks, so the cut is made there.'] });
    const already = answer({ already: true, finish: '2027-02-25', morePeople: null, lessScope: null, earlierStart: null });
    expect(endText(already)).toBe('The End date is 2/25/27. It already finishes by 2/26/27.');
    expect(answerCards(already, DAYS, false)).toEqual([]);
  });

  it('OWN-D145-AC-11 [unit] each reason why an answer is not possible in words, the milestones and waits that hold the End date by name, and no word about being late, spare days or a deadline', () => {
    const texts = (reason: 'held' | 'no_work_left' | 'no_days' | 'no_capacity' | 'counts_from_today' | 'before_today', over: Partial<FinishByAnswer> = {}): string[] => {
      const no = { possible: false as const, reason };
      return answerCards(answer({ morePeople: no, lessScope: no, earlierStart: no, ...over }), DAYS, false).map((card) => { expect(card).toMatchObject({ possible: false, lines: [] }); return card.main; });
    };
    const heldBy: FinishByAnswer['heldBy'] = [{ kind: 'wait', id: 'w', name: 'Review', date: '2027-03-12' }, { kind: 'milestone', id: 'm', name: 'Go-live', date: '2027-03-10' }];
    expect(texts('held', { heldBy })).toEqual([
      'Not possible: wait "Review" ends 3/12/27 and milestone "Go-live" is dated 3/10/27, after 2/26/27.',
      'Not possible: wait "Review" ends 3/12/27 and milestone "Go-live" is dated 3/10/27, after 2/26/27.',
      'Not possible: wait "Review" ends 3/12/27 and milestone "Go-live" is dated 3/10/27, after 2/26/27. No start from today on changes that.',
    ]);
    expect(texts('held', { heldBy: [...heldBy, ...heldBy, ...heldBy] })[0]).toContain('and 3 more dates are later too, after 2/26/27.');
    expect(texts('no_work_left')[0]).toBe('Not possible: no work is left on this project.');
    expect(texts('no_days', { anchor: '2027-03-01' })[0]).toBe('Not possible: the first day to work on it is 3/1/27, after 2/26/27.');
    expect(texts('no_capacity')[0]).toBe('Not possible: the people on it have no capacity up to 2/26/27.');
    expect(texts('counts_from_today')[2]).toBe('Not possible: the work left is already counted from today, so an earlier start changes nothing.');
    expect(texts('before_today')[2]).toBe('Not possible: it would have to start before today.');
    const every = [...answerCards(answer(), DAYS, true), ...answerCards(answer({ morePeople: { possible: true, peopleNow: 1, peopleNeeded: 2, allocationNow: 100, allocationNeeded: 200, withinLimit: false, peopleFirstDay: 1, overNow: [], finish: '2027-02-26' } }), DAYS, true)].flatMap((card) => [card.main, ...card.lines]).join(' ');
    expect(every).toContain('cannot give this');
    expect(every).not.toMatch(/\blate\b|spare|deadline/i);
  });

  it('OWN-D145-AC-12 [unit] what Apply sends: the Scope with the remaining days only when they are entered, the start alone; nothing for people, for a Scope that comes from tasks, or for an answer that is not possible', () => {
    const sent = (data: object) => [{ op: 'update', entity: 'projects', id: 'prj_1', expectedVersion: 4, data }];
    expect(applyOperation('scope', answer(), { remainingDays: 10 })).toEqual(sent({ sizeDays: 10.74, remainingDays: 8.74 }));
    expect(applyOperation('scope', answer(), { remainingDays: null })).toEqual(sent({ sizeDays: 10.74 }));
    expect(applyOperation('start', answer(), { remainingDays: null })).toEqual(sent({ startDate: '2027-01-27' }));
    expect(applyOperation('people', answer(), { remainingDays: null })).toBeNull();
    expect(applyOperation('scope', answer({ sizeSource: 'tasks' }), { remainingDays: null })).toBeNull();
    expect(applyOperation('start', answer({ earlierStart: { possible: false, reason: 'before_today' } }), { remainingDays: null })).toBeNull();
  });
});

describe('the More people card says who is above 110% already, and when the figure now is an average (OWN-D150 c)', () => {
  const more = (over: Record<string, unknown>) => answerCards(answer({ morePeople: { possible: true, peopleNow: 0.46, peopleNeeded: 0.53, allocationNow: 70, allocationNeeded: 80.1, withinLimit: true, finish: '2027-02-26', peopleFirstDay: 0.46, overNow: [], ...over } }), DAYS, true)[0];
  it('OWN-D150-AC-12 [unit] nobody above 110%: the sentences are the old ones', () => {
    expect(more({})?.lines.at(-1)).toBe('The people on it now can give this without anyone going above 110% in a month.');
    expect(more({ withinLimit: false })?.lines.at(-1)).toBe('The people on it now cannot give this: someone would go above 110% in a month, or above 100% of this project.');
  });
  it('OWN-D150-AC-12 [unit] someone above 110% already is named, and the card never says that nobody goes above it', () => {
    const one = more({ overNow: [{ personId: 'per_a', name: 'Avery' }] })?.lines.at(-1);
    expect(one).toBe('Avery is above 110% in a month already and can give no more. The others on it now can give this, and nobody else goes above 110%.');
    expect(one).not.toContain('without anyone going above');
    expect(more({ withinLimit: false, overNow: [{ personId: 'per_a', name: 'Avery' }, { personId: 'per_b', name: 'Blake' }] })?.lines.at(-1))
      .toBe('Avery and Blake are above 110% in a month already and can give no more. The others on it now cannot give this: someone else would go above 110% in a month, or above 100% of this project.');
  });
  it('OWN-D150-AC-13 [unit] the figure now is called an average when the first day differs, with both figures in a line; not otherwise', () => {
    expect(more({})?.main).toBe('0.53 people instead of 0.46');
    expect(more({})?.lines).toHaveLength(2);
    const changing = more({ peopleNow: 0.38, peopleFirstDay: 0.5 });
    expect(changing?.main).toBe('0.53 people instead of 0.38 on average');
    expect(changing?.lines[1]).toBe('0.38 people is the average up to 2/26/27; on 2/1/27 it is 0.5 people, the figure of the People panel.');
  });
});
