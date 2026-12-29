// R3-NAV (OWN-D147, UI-140): the search results, a page at `/search?q=…` that the search box of the header opens. The address holds the query and the
// kinds shown whole, so Back works and the page can be linked to. Results are grouped by kind with a count each; 10 of a kind are shown and
// "Show all N" asks for the rest. Every text of a hit is drawn as text (the matches inside `<mark>`), never as markup. Every role that is signed in
// reads it: the server leaves out what the reader may not see.
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Chip, EmptyState, ErrorState, LoadingState, PageTitle } from '../../components/index.ts';
import { useSearch, useWholeKinds } from './queries.ts';
import { GROUP_TITLE, KINDS, Q_MIN, askable, countText, cutText, fieldLabel, hitHref, inName, parseAll, pieces, searchHref, summaryText } from './search.ts';
import type { Hit, Kind } from './search.ts';
import './search.css';

function Marked({ text, marks }: { text: string; marks: Hit['marks'] }) {
  return <>{pieces(text, marks).map((piece, index) => (piece.marked ? <mark key={index}>{piece.text}</mark> : <span key={index}>{piece.text}</span>))}</>;
}

function HitRow({ hit, linkRef }: { hit: Hit; linkRef?: (element: HTMLAnchorElement | null) => void }) {
  const named = inName(hit);
  return (
    <li className="search-hit" data-testid={`search-hit-${hit.id}`}>
      <span className="search-hit-line">
        <Link to={hitHref(hit)} ref={linkRef} data-testid={`search-link-${hit.id}`}>{named ? <Marked text={hit.snippet} marks={hit.marks} /> : hit.title}</Link>
        {hit.kind === 'milestone' && hit.milestoneKind === 'deadline' ? <Chip>Deadline</Chip> : null}
        {hit.kind === 'project' && hit.project?.closed ? <Chip testId={`search-closed-${hit.id}`}>Closed</Chip> : null}
        {hit.kind !== 'project' && hit.project ? <span className="muted" data-testid={`search-project-${hit.id}`}>in {hit.project.title}{hit.project.closed ? ' (closed)' : ''}</span> : null}
      </span>
      {named ? null : (
        <span className="search-hit-match" data-testid={`search-match-${hit.id}`}>
          <span className="muted">{fieldLabel(hit)}: </span><Marked text={hit.snippet} marks={hit.marks} />
        </span>
      )}
    </li>
  );
}

interface GroupProps { kind: Kind; q: string; count: number; hits: readonly Hit[]; whole: boolean; loadingAll: boolean; failed: unknown; onRetry: () => void; all: readonly Kind[] }

function Group({ kind, q, count, hits, whole, loadingAll, failed, onRetry, all }: GroupProps) {
  // "Show all" takes its own link away: the keyboard goes on to the first hit it added
  const next = useRef<HTMLAnchorElement | null>(null);
  const asked = useRef(false);
  const arrived = whole && !loadingAll;
  useEffect(() => {
    if (!arrived || !asked.current) return;
    asked.current = false;
    next.current?.focus();
  }, [arrived]);
  const shownFirst = Math.min(hits.length, 10);
  return (
    <section className="search-group" aria-labelledby={`search-heading-${kind}`} data-testid={`search-group-${kind}`}>
      <h2 id={`search-heading-${kind}`}>{GROUP_TITLE[kind]} <span className="muted num" data-testid={`search-count-${kind}`}>({count})</span></h2>
      <ul className="search-hits">
        {hits.map((hit, index) => <HitRow key={hit.id} hit={hit} {...(index === shownFirst && whole ? { linkRef: (element: HTMLAnchorElement | null) => { next.current = element; } } : {})} />)}
      </ul>
      {failed ? <ErrorState area={`search-${kind}`} error={failed} onRetry={onRetry} /> : null}
      {!whole && count > hits.length ? (
        <p className="search-more">
          <Link to={searchHref(q, [...all, kind])} data-testid={`search-all-${kind}`} onClick={() => { asked.current = true; }}>Show all {countText(kind, count)}</Link>
        </p>
      ) : null}
      {whole && loadingAll ? <p className="muted search-more" role="status">Loading all {countText(kind, count)}…</p> : null}
      {whole && !loadingAll && !failed && count > hits.length ? <p className="muted search-more" data-testid={`search-cut-${kind}`}>{cutText(kind, hits.length, count)}</p> : null}
    </section>
  );
}

export function SearchPage() {
  const [params] = useSearchParams();
  const typed = (params.get('q') ?? '').trim();
  const q = askable(params.get('q'));
  const all = parseAll(params.get('all'));
  const found = useSearch(q);
  const wholes = useWholeKinds(q, all);

  let body;
  if (q === null) {
    body = (
      <EmptyState area="search-query" title={typed === '' ? 'What are you looking for?' : typed.length < Q_MIN ? 'Type one more character' : 'That is too long to search for'}>
        Type a word, a project key or a Jira key in the search box at the top, at least {Q_MIN} characters, and press Enter.
        It looks in projects, milestones and deadlines, tasks, waits, dependencies and people.
      </EmptyState>
    );
  } else if (found.isPending) {
    body = <LoadingState area="search" label="Searching" />;
  } else if (found.isError && !found.data) {
    body = <ErrorState area="search" error={found.error} onRetry={() => void found.refetch()} />;
  } else if (found.data.total === 0) {
    body = (
      <EmptyState area="search" title={summaryText(0, q)}>
        Every word you type has to start a word of the same project, milestone, deadline, task, wait, dependency or person. Try fewer words, or the start
        of one. What is in Trash is not searched.
      </EmptyState>
    );
  } else {
    const data = found.data;
    body = (
      <>
        <p className="search-summary" data-testid="search-summary">{summaryText(data.total, q)}</p>
        {KINDS.filter((kind) => (data.counts[kind] ?? 0) > 0).map((kind) => {
          const whole = all.includes(kind);
          const more = whole ? wholes[all.indexOf(kind)] : undefined;
          const hits = (more?.data?.hits ?? data.hits).filter((hit) => hit.kind === kind);
          return (
            <Group
              key={kind} kind={kind} q={q} all={all} whole={whole}
              count={more?.data?.counts[kind] ?? data.counts[kind] ?? 0}
              hits={hits}
              loadingAll={more?.isPending ?? false}
              failed={more?.isError && !more.data ? more.error : null}
              onRetry={() => void more?.refetch()}
            />
          );
        })}
      </>
    );
  }
  const settled = q === null || (!found.isPending && wholes.every((one) => !one.isPending));
  return (
    <section className="search-page" data-testid="search-page">
      <PageTitle>Search</PageTitle>
      {/* always there, so the answer is read out when it arrives */}
      <p role="status" className="sr-only" data-testid="search-status">{q !== null && found.data ? summaryText(found.data.total, q) : ''}</p>
      {body}
      {/* which question the page now answers: absent while it is asked, so nothing can be read as the answer to another one */}
      {settled ? <span className="sr-only" data-testid="search-ready" data-query={typed} /> : null}
    </section>
  );
}
