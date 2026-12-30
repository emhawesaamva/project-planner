// UI-3.1: the authenticated layout. DOM order is skip links, rail, header (user menu), main, so a keyboard user reaches the
// rail before the menu (S01-4); the grid areas put the header on top visually. Landmarks: navigation, banner, main.
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router';
import { APP_NAME, appTitleWith } from '@pp/schema/app-name';
import { Banner, Button } from '../components/index.ts';
import { useOpenerFocus } from '../components/entry/index.ts';
import { useSession, useSettings, useToday } from '../api/queries.ts';
import { useAutoRefresh } from '../api/auto-refresh.ts';
import { Rail } from './Rail.tsx';
import { UserMenu } from './UserMenu.tsx';
import { ShortcutsDialog, useGlobalShortcuts } from './Shortcuts.tsx';
import { NavIcon } from './icons.tsx';
import { SearchBox, goToSearch } from './SearchBox.tsx';
import { QuickAdd } from './QuickAdd.tsx';
import { canPlan } from '../routes/settings/settings.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { usePageArrivals } from './lazyPage.tsx';
import { weekdayDate } from '../dates.ts';
import { setLastRoute } from './prefs.ts';
import { matchesKnownRoute } from './known-route.ts';
import { rowHashTarget } from '../routes/project/project.ts';
import { heldMark } from '../routes/roadmap/returnMark.ts';
import { tabTitle, whenHeading } from './heading.ts';

export function Shell() {
  const session = useSession();
  const settings = useSettings();
  const today = useToday();
  useAutoRefresh(); // OWN-D17: one light check of the change feed about every 30 s while the tab is visible
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const [hasFilters, setHasFilters] = useState(false);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const navigation = useNavigationType();
  const writer = canPlan(session.data);
  const [shortcuts, setShortcuts] = useState(false);
  // R3-NAV: quick add, for the owner and a planner. When it closes the keyboard goes back to where it was, or to the Add button.
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const addOpenedBy = useOpenerFocus(adding, addButton);
  const startAdding = () => {
    const had = document.activeElement;
    addOpenedBy(had instanceof HTMLElement && had !== document.body ? had : (addButton.current as HTMLElement));
    setAdding(true);
  };
  // R3-UNDO: ⌘Z, ⇧⌘Z and `?`; R3-NAV: `/` and N
  useGlobalShortcuts(writer, { map: () => setShortcuts(true), search: () => goToSearch((to) => void navigate(to)), add: startAdding });
  // UI-051, OWN-D134: focus goes to the heading once per route change, never on the first load, so the first Tab of a loaded page reaches the skip link
  // (WCAG 2.4.1). `due` stays true until the heading of the new page has appeared.
  const focusHeading = useRef({ path: location.pathname, loaded: false, due: false });
  // owner 2026-12-30: a page that takes the place of its "could not be loaded" message is announced and titled as a page that is opened
  const arrivals = usePageArrivals();
  const arrivalsSeen = useRef(arrivals);

  useEffect(() => {
    const down = () => setOffline(true);
    const up = () => setOffline(false);
    window.addEventListener('offline', down);
    window.addEventListener('online', up);
    return () => {
      window.removeEventListener('offline', down);
      window.removeEventListener('online', up);
    };
  }, []);

  // UI-051: a route change moves focus to the page <h1> and announces the title; UI-103: the last route is remembered.
  useEffect(() => {
    if (matchesKnownRoute(location.pathname)) setLastRoute(location.pathname);
    const focus = focusHeading.current;
    if (focus.path !== location.pathname) {
      focus.path = location.pathname;
      focus.due = focus.loaded || navigation !== 'REPLACE'; // a redirect before the first page has shown (`/`) is still the first load
    }
    if (arrivalsSeen.current !== arrivals) {
      arrivalsSeen.current = arrivals;
      const at = document.activeElement; // the keyboard is taken to the heading from the message, never from a dialog or the search box
      focus.due = at === null || at === document.body || mainRef.current?.contains(at) === true;
    }
    let stopWaiting: () => void = () => undefined;
    const timer = setTimeout(() => {
      const main = mainRef.current;
      setHasFilters(Boolean(main?.querySelector('#filters')));
      // UC-39: a page that reads its data first has no <h1> yet (the project page opened from the Roadmap): the title, the announcement and
      // the focus are set when the heading appears, in place of keeping the previous page's title and leaving focus on a link that is gone.
      stopWaiting = whenHeading<HTMLHeadingElement>(main, (heading) => {
        setHasFilters(Boolean(main?.querySelector('#filters')));
        setAnnouncement(heading.textContent ?? '');
        document.title = tabTitle(heading.textContent ?? '', appTitleWith(settings.data?.installationName));
        // OWN-D19: a link to a row of a project page (`#project-row-...`) lets the page put focus on that row; the heading must not take it back
        const rowJump = location.pathname.startsWith('/projects/') && rowHashTarget(window.location.hash) !== null;
        // S06-4: Back to the Roadmap puts the keyboard on the mark the page was left from; it may be there already, or come with the data
        const markReturn = location.pathname === '/roadmap' && (heldMark(window.history.state) !== null || document.activeElement?.closest('.gantt-scroll') != null);
        if (focus.due && !rowJump && !markReturn) heading.focus({ preventScroll: false });
        focus.due = false;
        focus.loaded = true;
      }, (onChange) => {
        if (!main || typeof MutationObserver === 'undefined') return () => undefined;
        const observer = new MutationObserver(onChange);
        observer.observe(main, { childList: true, subtree: true });
        return () => observer.disconnect();
      });
    }, 0);
    return () => { clearTimeout(timer); stopWaiting(); };
  }, [location.pathname, navigation, settings.data?.installationName, arrivals]);

  const name = session.data?.user?.name ?? 'Owner';
  const installationName = settings.data?.installationName?.trim() || null;
  const unitDisplay = settings.data?.unitDisplay === 'hours' ? 'hours' : 'days';

  return (
    <div className="app">
      <div className="skip-links">
        <a href="#main" data-testid="shell-link-skip-main" onClick={(event) => { event.preventDefault(); mainRef.current?.focus(); }}>Skip to main content</a>
        {hasFilters ? (
          <a href="#filters" data-testid="shell-link-skip-filters" onClick={(event) => { event.preventDefault(); document.getElementById('filters')?.focus(); }}>Skip to filters</a>
        ) : null}
      </div>
      <Rail />
      <header className={location.pathname === '/search' ? 'app-header app-header-search' : 'app-header'} data-testid="shell-header">
        <div className="app-title" data-testid="shell-title">
          {APP_NAME}
          {installationName ? <span className="app-installation" data-testid="shell-installation"><span className="app-installation-dot"> {'\u00b7'} </span>{installationName}</span> : null}
        </div>
        <SearchBox />
        {writer ? (
          <Button ref={addButton} size="sm" testId="shell-button-add" aria-keyshortcuts="n" title="Add a project, a milestone or a task" onClick={startAdding}>
            <NavIcon name="add" /><span className="app-add-label">Add</span>
          </Button>
        ) : null}
        <div className="app-today">
          <span className="app-today-word">Today </span><span className="num" data-testid="shell-today">{today.data ? weekdayDate(today.data) : '—'}</span>
        </div>
        <UserMenu name={name} defaultUnits={unitDisplay} onShortcuts={() => setShortcuts(true)} />
        {writer ? <NavLink to="/history" className="btn btn-ghost btn-sm app-history" title="Undo history" aria-label="Undo history" data-testid="shell-link-history"><NavIcon name="history" /></NavLink> : null}
      </header>
      <main id="main" ref={mainRef} className="app-main" tabIndex={-1} data-testid="shell-main">
        {offline ? <Banner tone="warn" testId="shell-banner-offline">You&apos;re offline or the server isn&apos;t reachable.</Banner> : null}
        <ErrorBoundary area="shell" key={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
      <ShortcutsDialog open={shortcuts} writer={writer} onClose={() => setShortcuts(false)} />
      {writer ? <QuickAdd open={adding} onClose={() => setAdding(false)} /> : null}
      <div role="status" aria-live="polite" className="sr-only" data-testid="shell-live">{announcement}</div>
    </div>
  );
}
