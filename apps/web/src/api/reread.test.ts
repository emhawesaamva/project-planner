// OWN-D173: a read that was sent before a save, or before a change of someone else was seen, and answered after it. Synthetic data only.
import { QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidatePageQueries } from './auto-refresh.ts';
import { createQueryClient } from './queries.ts';
import { refreshAfterWrite } from './writes.ts';

/** A read whose answers are given by the test, in the order in which they were asked for. */
function reads() {
  const asked: ((value: string) => void)[] = [];
  return { asked, queryFn: () => new Promise<string>((resolve) => { asked.push(resolve); }) };
}
const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });

describe('a read overtaken by a change', () => {
  it.each([
    ['a save', refreshAfterWrite],
    ['a change found by the feed', invalidatePageQueries],
  ] as const)('OWN-D173-AC-11 [unit] %s: the first read of a list that is still under way is asked again, and its old answer is not shown', async (_what, again) => {
    const client = createQueryClient();
    const { asked, queryFn } = reads();
    const observer = new QueryObserver(client, { queryKey: ['projects-plan', { q: 'a' }], queryFn });
    const leave = observer.subscribe(() => undefined);
    expect(asked).toHaveLength(1);
    void again(client);
    expect(asked).toHaveLength(2);
    asked[0]?.('Active');
    await settled();
    expect(observer.getCurrentResult()).toMatchObject({ isPending: true, isFetching: true });
    asked[1]?.('Paused');
    await settled();
    expect(observer.getCurrentResult()).toMatchObject({ data: 'Paused', isFetching: false });
    leave();
    client.clear();
  });

  it('OWN-D173-AC-11 [unit] a screen left while it was read again: the old answer is not kept as a fresh one for the next visit', async () => {
    const client = createQueryClient();
    const { asked, queryFn } = reads();
    const options = { queryKey: ['roadmap'], queryFn, staleTime: 30_000 };
    const visit = () => { const observer = new QueryObserver(client, options); return { observer, leave: observer.subscribe(() => undefined) }; };
    const first = visit();
    asked[0]?.('Active');
    await settled();
    void first.observer.refetch();
    first.leave();
    await refreshAfterWrite(client);
    asked[1]?.('Active');
    await settled();
    const second = visit();
    expect(asked).toHaveLength(3);
    asked[2]?.('Paused');
    await settled();
    expect(second.observer.getCurrentResult().data).toBe('Paused');
    second.leave();
    client.clear();
  });
});
