import { describe, expect, it } from 'vitest';
import { defaultGoalColor } from '../src/goal-colour.ts';
import { defaultGoalColor as fromRoot } from '../src/index.ts';

describe('defaultGoalColor (UI-919, R1MT-R3)', () => {
  it('R1CL-4 [unit] gives the seven legacy colours in order, cycles from the eighth, rejects a bad index, and the package root exports the same function', () => {
    expect(Array.from({ length: 7 }, (_, i) => defaultGoalColor(i))).toEqual(['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6']);
    expect(defaultGoalColor(7)).toBe('#2a78d6');
    expect(defaultGoalColor(9)).toBe('#1baf7a');
    expect(() => defaultGoalColor(-1)).toThrow(RangeError);
    expect(() => defaultGoalColor(1.5)).toThrow(RangeError);
    expect(fromRoot).toBe(defaultGoalColor);
  });
});
