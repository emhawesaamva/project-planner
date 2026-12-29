// R1-SHELL: the entry point. Providers, then the shell. No inline script or style anywhere (UI-916); the stylesheets are
// bundled as files by Vite, and every request is same-origin through `api/client.ts`.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import './styles/tokens.css';
import './styles/base.css';
import { createQueryClient } from './api/queries.ts';
import { ToastProvider, UndoProvider } from './components/index.ts';
import { App } from './shell/App.tsx';
import { applyPrefs } from './shell/prefs.ts';

applyPrefs();
const queryClient = createQueryClient();
// OWN-D67: a data router with the whole app as its one route (the routes stay in `App.tsx`), because the unsaved-edit guard of the project
// page needs the router's blocker (`useBlocker`), which a plain `BrowserRouter` does not have.
const router = createBrowserRouter([{ path: '*', element: <App /> }]);

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <UndoProvider>
            <RouterProvider router={router} />
          </UndoProvider>
        </ToastProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
