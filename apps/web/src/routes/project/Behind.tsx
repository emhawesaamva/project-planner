// OWN-D161: the mark beside figures that are being worked out again. `plan.sizing` and `plan.finishBy` wait for their turn when many saves follow quickly, so
// the figures on screen can be those of a few saves ago: they are never shown as new ones. A re-read that is answered at once shows no mark.
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { failedBehind } from '../../api/heavy-calls.ts';

const SHOWN_AFTER_MS = 300;

type Figures = Pick<UseQueryResult, 'data' | 'error' | 'fetchStatus' | 'dataUpdatedAt'>;
/**
 * The figures on screen are being read again, and have been for a moment. It stays while one re-read takes the place of another, while there is no connection
 * and after a re-read that failed (it is asked again by itself, `catchUp`), until newer figures are in.
 */
function useBehind(query: Figures): boolean {
  const { dataUpdatedAt } = query;
  const old = query.fetchStatus !== 'idle' || failedBehind(query);
  const [behind, setBehind] = useState<number | null>(null);
  useEffect(() => {
    if (!old) return undefined;
    const timer = setTimeout(() => setBehind(dataUpdatedAt), SHOWN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [old, dataUpdatedAt]);
  return query.data !== undefined && old && behind === dataUpdatedAt;
}

const LINE = 'The Scope, People and End date figures are being worked out again after the last change…';
/** Under the header at the right, over the page and not in it: a line that came and went between the sections would move the task rows under the pointer. */
const OVER: CSSProperties = { position: 'fixed', top: 'calc(var(--pp-header-h) + var(--pp-space-2))', right: 'var(--pp-space-4)', zIndex: 20, maxWidth: 'min(420px, calc(100vw - 32px))', margin: 0, padding: 'var(--pp-space-2) var(--pp-space-3)', background: 'var(--pp-surface)', border: '1px solid var(--pp-border)', borderRadius: 'var(--pp-radius-md)', boxShadow: 'var(--pp-shadow)', pointerEvents: 'none' };

/** `over`: for the whole page, in sight wherever it is scrolled to. */
export function Behind({ query, testId, over = false }: { query: Figures; testId: string; over?: boolean }) {
  const behind = useBehind(query);
  return <div role="status">{behind ? <p className={over ? undefined : 'muted'} style={over ? OVER : undefined} data-testid={testId}>{LINE}</p> : null}</div>;
}
