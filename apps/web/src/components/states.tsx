// UI-041, UI-2.11: the state components every data-bearing view uses. Test ids: `state-<kind>-<area>`.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from './Button.tsx';
import { Chip } from './Chip.tsx';
import { ApiError } from '../api/errors.ts';
import { serverText } from '../dates.ts';

/** Skeleton rows after 200 ms of loading (no flash); the region is `aria-busy` from the first moment. */
export function LoadingState({ area, rows = 5, label = 'Loading' }: { area: string; rows?: number; label?: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 200);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" aria-busy="true" aria-label={label} data-testid={`state-loading-${area}`} className="skeleton">
      {shown ? Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton-row" aria-hidden="true" />) : null}
    </div>
  );
}

/** No data exists; the copy names the object (UI-806). `action` (OWN-D112, UI-926 Entry): the create button, for a reader who may use it. */
export function EmptyState({ area, title, children, action }: { area: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state" data-testid={`state-empty-${area}`}>
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {action ? <div className="state-actions">{action}</div> : null}
    </div>
  );
}

export interface ActiveFilterChip { key: string; label: string; onRemove?: () => void }

/** Filters hide everything: "Nothing matches these filters." with the active chips and Clear filters. `title` (additive, P8, R1P8-D1) lets a screen use its own wording, as the Dependencies text of UI-526. */
export function FilteredEmptyState({ area, chips, onClear, title = 'Nothing matches these filters.' }: { area: string; chips: ActiveFilterChip[]; onClear: () => void; title?: string }) {
  return (
    <div className="state" data-testid={`state-filtered-empty-${area}`}>
      <h2>{title}</h2>
      <div className="state-actions">
        {chips.map((chip) => <Chip key={chip.key}>{chip.label}</Chip>)}
      </div>
      <div className="state-actions"><Button onClick={onClear}>Clear filters</Button></div>
    </div>
  );
}

/** Problem title and detail, a Details disclosure (code, request id with Copy, field errors) and Retry (UI-913, UI-172). */
export function ErrorState({ area, error, onRetry }: { area: string; error: unknown; onRetry?: () => void }) {
  const problem = error instanceof ApiError ? error : null;
  const title = problem && problem.status !== 0 ? problem.title : "Can't reach the server.";
  const detail = problem?.status === 0 || !problem ? 'Check the connection and try again.' : serverText(problem.detail);
  const [copied, setCopied] = useState(false);
  return (
    <div className="state state-error" role="alert" data-testid={`state-error-${area}`}>
      <h2>{title}</h2>
      {detail ? <p>{detail}</p> : null}
      {problem ? (
        <details>
          <summary>Details</summary>
          <p>Code: <code>{problem.code}</code></p>
          {problem.requestId ? (
            <p>
              Request id: <code data-testid="state-error-requestid">{problem.requestId}</code>{' '}
              <Button
                size="sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(problem.requestId ?? '').then(() => setCopied(true), () => setCopied(false));
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </p>
          ) : null}
          {problem.errors?.length ? (
            <ul>
              {problem.errors.map((row, i) => <li key={i}><code>{row.path}</code>: {serverText(row.message)}</li>)}
            </ul>
          ) : null}
        </details>
      ) : null}
      {onRetry ? <div className="state-actions"><Button onClick={onRetry}>Retry</Button></div> : null}
    </div>
  );
}

/** "Restricted / not found": one text for both, so a missing and a hidden record look alike (API-070, UI-041). */
export function NotFoundState({ area }: { area: string }) {
  return (
    <div className="state" data-testid={`state-restricted-${area}`}>
      <h2>This doesn&apos;t exist, or you don&apos;t have access to it.</h2>
      <div className="state-actions"><Link to="/" className="btn">Go to the start page</Link></div>
    </div>
  );
}
