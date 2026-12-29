import { useEffect, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { APP_NAME } from '@pp/schema/app-name';
import { ErrorState, LoadingState, NotFoundState, PageTitle, useToasts } from '../components/index.ts';
import { useSession } from '../api/queries.ts';
import { invalidatePageQueries } from '../api/auto-refresh.ts';
import { rateLimited, sessionExpired } from '../api/events.ts';
import { SignInDialog, SignInView } from './SignIn.tsx';
import { Shell } from './Shell.tsx';
import { ROUTES } from './routes.tsx';
import { RateLimitBody } from './RateLimitBody.tsx';

const AREAS = ['shell', 'nav', 'filter', 'palette', 'search', 'auth', 'home', 'roadmap', 'projects', 'project', 'load', 'person', 'deps', 'quarters', 'goals', 'inbox', 'reports', 'settings', 'toast', 'dialog', 'impact', 'explain', 'reason', 'shortcut', 'history', 'draft', 'whatif', 'state'];

/** An unknown route, `/settings/users`, `/tokens` and `/system` included (REL-AC-15), shows the not-found state, never a blank page. */
function NotFoundPage() {
  const { pathname } = useLocation();
  const segment = pathname.split('/')[1] ?? '';
  const area = AREAS.includes(segment) ? segment : 'shell';
  return (
    <section>
      <PageTitle>Page not found</PageTitle>
      <NotFoundState area={area} />
    </section>
  );
}

/** Sign-in dialog on a 401 (UI-906) and the rate-limit toast on a 429 (UI-909), wherever they happen. */
function SessionEvents() {
  const [expired, setExpired] = useState(false);
  const toasts = useToasts();
  const queryClient = useQueryClient();
  const seen = useRef(0);
  useEffect(() => sessionExpired.subscribe(() => setExpired(true)), []);
  useEffect(
    () =>
      rateLimited.subscribe(({ retryAfterSeconds }) => {
        seen.current += 1;
        toasts.push({
          id: 'rate-limited',
          kind: 'error',
          testId: 'toast-rate-limited',
          durationMs: null,
          body: (
            <RateLimitBody
              key={seen.current} // a later refusal starts its own countdown
              seconds={retryAfterSeconds ?? 5}
              onRetry={() => {
                toasts.dismiss('rate-limited');
                invalidatePageQueries(queryClient); // P1 (OWN-D68): the session is not read again
              }}
            />
          ),
        });
      }),
    [toasts, queryClient],
  );
  return <SignInDialog open={expired} onDone={() => setExpired(false)} />;
}

export function App() {
  const session = useSession();
  if (session.isPending) {
    return <main id="main" className="app-main"><LoadingState area="shell" label="Loading the app" /></main>;
  }
  // P1 (OWN-D68): a failed re-read keeps the app on screen: replacing it would drop every open form and field
  if (session.isError && session.data === undefined) {
    return (
      <main id="main" className="app-main">
        <PageTitle>{APP_NAME}</PageTitle>
        <ErrorState area="auth" error={session.error} onRetry={() => void session.refetch()} />
      </main>
    );
  }
  // UI-900: not signed in shows the sign-in view in place of the page; the URL is kept and restored by staying put.
  if (!session.data.authenticated) return <SignInView />;
  return (
    <>
      <SessionEvents />
      <Routes>
        <Route element={<Shell />}>
          {/* OWN-D100: `/` is Home, a route file like every other page (`routes/home/route.tsx`) */}
          {ROUTES.map((route) => <Route key={route.path} path={route.path} element={route.element} />)}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </>
  );
}
