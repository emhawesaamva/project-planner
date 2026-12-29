import { describe, expect, it } from 'vitest';
import { ID_PREFIXES, createIdFactory, idPattern, newId, ulidFor } from '../../src/index.ts';

describe('id factory', () => {
  it('P00-AC-07 [unit] returns <prefix>_<ULID> for exactly the prefixes of canon C2, monotonic within one millisecond, with deterministic ulidFor goldens', () => {
    // exactly canon C2 plus chs (DM-007)
    expect([...ID_PREFIXES].sort()).toEqual(
      ['usr', 'tok', 'per', 'gol', 'grp', 'prj', 'mil', 'tsk', 'asg', 'wat', 'dep', 'evt', 'prp', 'aud', 'viw', 'att', 'chs'].sort(),
    );
    for (const prefix of ID_PREFIXES) {
      const id = newId(prefix);
      expect(id).toMatch(idPattern(prefix));
      expect(id).toHaveLength(prefix.length + 1 + 26);
    }
    // monotonic inside one millisecond: a frozen clock still gives strictly increasing ids
    const factory = createIdFactory(() => 1_800_000_000_000);
    const ids = Array.from({ length: 500 }, () => factory.next('prj'));
    expect(new Set(ids).size).toBe(500);
    expect([...ids].sort()).toEqual(ids);
    // and across milliseconds, and when the clock steps back
    let now = 1_800_000_000_000;
    const clocked = createIdFactory(() => now);
    const first = clocked.next('tsk');
    now += 1;
    const second = clocked.next('tsk');
    now -= 5;
    const third = clocked.next('tsk');
    expect(first < second).toBe(true);
    expect(second < third).toBe(true);
    // golden ids, computed independently with hashlib (QA-205): never with the function under test
    expect(ulidFor('prj', 'alpha-upgrade', 0)).toBe('prj_01M8QEDC00MEF6A51ZJPFWBW60');
    expect(ulidFor('per', 'avery', 0)).toBe('per_01M8QEDC00D0CDTW0PXT316W3W');
    expect(ulidFor('mil', 'alpha-upgrade-go-live', 1)).toBe('mil_01M8QEDC00PSZDDF0H6FRNGEXS');
    expect(ulidFor('usr', 'owner', 0)).toBe('usr_01M8QEDC00P9N8Y9ZJSKF5ZQ6C');
    expect(ulidFor('chs', 'stage-2', 0)).toBe('chs_01M8QEDC003YSPWDEQHCE0S4DN');
    expect(ulidFor('prj', 'alpha-upgrade', 0)).toBe(ulidFor('prj', 'alpha-upgrade', 0));
    expect(ulidFor('prj', 'alpha-upgrade', 1)).not.toBe(ulidFor('prj', 'alpha-upgrade', 0));
  });
});
