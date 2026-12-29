// R3-NAV (OWN-D147, UI-140): the search box of the header. Enter opens the results page (`/search?q=…`); nothing is asked while typing and there is no
// list under the box. On the results page the box holds the query of the address, so Back, Forward and a link put it back. On a phone the box is on
// the results page only, and an icon in the header opens that page.
import { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { NOT_A_CREDENTIAL } from '../components/notACredential.ts';
import { Q_MAX, searchHref } from '../routes/search/search.ts';
import { NavIcon } from './icons.tsx';

export const SEARCH_BOX_ID = 'shell-search';

/** The `/` key: the keyboard goes to the box with its text selected; where the box is not shown (a phone away from the results), to the results page. */
export function goToSearch(navigate: (to: string) => void): void {
  const box = document.getElementById(SEARCH_BOX_ID);
  if (box instanceof HTMLInputElement && box.offsetParent !== null) { box.focus(); box.select(); } else navigate('/search');
}

export function SearchBox() {
  const location = useLocation();
  const navigate = useNavigate();
  const onPage = location.pathname === '/search';
  const inAddress = onPage ? new URLSearchParams(location.search).get('q') ?? '' : '';
  const [text, setText] = useState(inAddress);
  // The box follows the address: when it changes (Back, a link, another page) the box takes its query, and what was typed since is dropped. Not so for the
  // change the box itself asked for: the address arrives a moment after Enter, and what is typed meanwhile, for the next question, stays (it was lost,
  // and the old question sent again).
  const [followed, setFollowed] = useState(inAddress);
  const [sent, setSent] = useState<string | null>(null);
  if (followed !== inAddress) {
    setFollowed(inAddress);
    if (sent === inAddress) setSent(null);
    else setText(inAddress);
  }
  return (
    <>
      <form
        role="search"
        aria-label="Search the plan"
        className={onPage ? 'app-search app-search-here' : 'app-search'}
        data-testid="search-form"
        onSubmit={(event) => {
          event.preventDefault();
          const to = searchHref(text);
          const here = `${location.pathname}${location.search}` === to;
          const query = new URLSearchParams(to.split('?')[1] ?? '').get('q') ?? '';
          setText(query);
          setSent(here || query === inAddress ? null : query); // the address the box is now waiting for
          void navigate(to, { replace: here }); // the same question again is not a second step of Back
        }}
      >
        <label className="sr-only" htmlFor={SEARCH_BOX_ID}>Search the plan</label>
        <input {...NOT_A_CREDENTIAL} id={SEARCH_BOX_ID} type="search" className="app-search-input" data-testid="search-input" placeholder="Search" maxLength={Q_MAX} aria-keyshortcuts="/" enterKeyHint="search" value={text} onChange={(event) => setText(event.target.value)} />
        <button type="submit" className="btn btn-ghost btn-sm" aria-label="Search" title="Search" data-testid="search-button-go"><NavIcon name="search" /></button>
      </form>
      {onPage ? null : <NavLink to="/search" className="btn btn-ghost btn-sm app-search-link" aria-label="Search" title="Search" data-testid="shell-link-search"><NavIcon name="search" /></NavLink>}
    </>
  );
}
