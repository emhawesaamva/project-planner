// P2 (OWN-D69): when a form waits for a choice list, what its field shows meanwhile and what it says. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { blockedText, failedText, listLoad, shownOptions, waitingFor } from './listLoad.ts';
import type { ListLoad } from './listLoad.ts';

const query = (over: object = {}) => ({ data: undefined as unknown, isPending: false, isError: false, refetch: () => undefined, ...over });
const list = (state: ListLoad['state'], noun = 'target milestones'): ListLoad => ({ state, noun, reload: () => undefined });
const options = [{ value: '', label: 'The whole project' }, { value: 'mil_1', label: '1. One' }];

describe('a form that waits for a choice list (P2, OWN-D69)', () => {
  it('OWN-D69 [unit] a list is loading until it is read and failed when the read failed; a list already read stays usable while it is read again', () => {
    expect(listLoad(query({ isPending: true }), 'people').state).toBe('loading');
    expect(listLoad(query({ isError: true }), 'people').state).toBe('failed');
    expect(listLoad(query({ data: [] }), 'people').state).toBe('ready');
    expect(listLoad(query({ data: [], isError: true }), 'people').state).toBe('ready'); // a failed background read
    expect(listLoad(query({ data: null }), 'target milestones').state).toBe('ready'); // a project the reader may not see: read, with nothing to offer
    expect(listLoad(undefined, 'target milestones').state).toBe('ready');
    let asked = 0;
    listLoad(query({ isError: true, refetch: () => { asked += 1; } }), 'people').reload();
    expect(asked).toBe(1);
  });
  it('OWN-D69 [unit] until the list is there the field offers only the value it has, never another one; a stored value missing from a loaded list is named', () => {
    expect(shownOptions(options, 'mil_1', list('loading'))).toEqual([{ value: 'mil_1', label: 'Loading…' }]);
    expect(shownOptions(options, '', list('failed'))).toEqual([{ value: '', label: 'Not loaded' }]);
    expect(shownOptions(options, 'mil_1', list('ready'))).toBe(options);
    expect(shownOptions(options, '')).toBe(options);
    expect(shownOptions(options, 'mil_9', list('ready')).at(-1)).toEqual({ value: 'mil_9', label: 'Current choice (not in this list)' });
  });
  it('OWN-D69 [unit] the form says in plain words what it waits for, a failed list first; with every list there it says nothing', () => {
    expect(blockedText([{}, { list: list('ready') }])).toBeNull();
    expect(blockedText([{ list: list('loading') }])).toBe('You can save when the target milestones have loaded.');
    expect(blockedText([{ list: list('loading', 'projects') }, { list: list('loading', 'people') }])).toBe('You can save when the projects and people have loaded.');
    expect(blockedText([{ list: list('loading', 'projects') }, { list: list('failed', 'people') }])).toBe('You cannot save until the people and projects have loaded. Choose Try again, or cancel.');
    expect(waitingFor([{ list: list('loading', 'projects') }, { list: list('failed', 'people') }])[0]?.list?.noun).toBe('people');
    expect(failedText(list('failed'))).toBe('The target milestones could not be loaded.');
  });
});
