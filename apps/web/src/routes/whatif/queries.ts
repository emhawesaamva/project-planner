// R3-WHATIF: the reads of the What if screen that no other screen has, through the generated client only: the server's answer to the what-if starts
// (`changes.preview`, which writes nothing), and the closed projects the table leaves out. The plan and the load are the reads of Projects and Load.
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { readAgain } from '../../api/auto-refresh.ts';
import { api, unwrap, unwrapRead } from '../../api/client.ts';
import { heavyTurn } from '../../api/heavy-calls.ts';
import { all } from '../../api/queries.ts';
import { staleAfterRefusal } from '../../components/entry/index.ts';
import type { PreviewData, PreviewOp } from '../../components/entry/index.ts';
import { PREVIEW_DELAY_MS } from '../../components/entry/usePreview.ts';

export interface WhatIfAnswer {
  /** `none`: nothing to ask. `waiting`: `data` is the last answer, not the one to what is on screen. `ready`: it is. `limited`: as `waiting`, for the end of a 429; it is asked again by itself (OWN-D161). */
  state: 'none' | 'waiting' | 'limited' | 'ready' | 'failed';
  data: PreviewData | null;
  error: unknown;
  again: () => void;
}

const PLAN_READS = new Set<unknown>(['projects-plan', 'load', 'whatif-closed']);

/** Asked about 0.3 s after the last change; one overtaken by a newer one is cancelled, and each takes its turn (OWN-D161). A plan that changed elsewhere asks it again, as every read of the page (OWN-D17). While the starts are being applied nothing is asked: the question names versions that the save has just replaced. */
export function useWhatIfAnswer(operations: readonly PreviewOp[], applying = false): WhatIfAnswer {
  const queryClient = useQueryClient();
  const asked = operations.length === 0 ? '' : JSON.stringify(operations);
  const [settled, setSettled] = useState(asked);
  useEffect(() => {
    if (asked === settled) return undefined;
    const timer = setTimeout(() => setSettled(asked), asked === '' ? 0 : PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [asked, settled]);
  const key = asked === '' ? '' : settled;
  const [limited, setLimited] = useState<string | null>(null); // the question that waits for the end of a 429
  const query = useQuery({
    queryKey: ['whatif-preview', key],
    placeholderData: keepPreviousData,
    enabled: !applying,
    retryDelay: 0, // only a 429 is tried again (`retryRead`), and its turn comes when the wait is over; any other failure is said, with a button to ask again
    queryFn: async ({ signal }): Promise<PreviewData | null> => {
      if (key === '') return null;
      await heavyTurn({ signal, onLimited: () => setLimited(key) });
      setLimited(null);
      return (await unwrap(api.POST('/changes/preview', { params: { query: { expand: 'load' } }, body: { operations: JSON.parse(key) as PreviewOp[] }, signal }))).data;
    },
  });
  // a project changed since the page read it: with its new version the question is another one and is asked by itself
  const { error } = query;
  useEffect(() => {
    if (staleAfterRefusal(error)) void readAgain(queryClient, (one) => PLAN_READS.has(one.queryKey[0]));
  }, [error, queryClient]);

  const data = query.data ?? null;
  const base = { data, error, again: () => void query.refetch() };
  if (asked === '') return { ...base, state: 'none', data: null };
  if (asked !== settled || query.isFetching || query.isPending) return { ...base, state: limited === key && asked === settled ? 'limited' : 'waiting' };
  if (query.isError) return { ...base, state: 'failed', data: null };
  return { ...base, state: query.isPlaceholderData || data === null ? 'waiting' : 'ready' };
}

export interface ClosedProjects { titles: string[] }
/** To the last page (OWN-D171). */
export async function readClosedProjects(): Promise<ClosedProjects> {
  const rows = await all((cursor) => unwrapRead(() => api.GET('/projects', { params: { query: { inPlan: false, lifecycle: 'complete,deferred,cancelled' as never, fields: 'id,title', limit: 200, ...cursor } } })));
  return { titles: rows.map((project) => project.title) };
}
export function useClosedProjects(enabled: boolean) {
  return useQuery({ queryKey: ['whatif-closed'], enabled, queryFn: readClosedProjects });
}
