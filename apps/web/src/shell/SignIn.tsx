// UI-900, REL-119: the sign-in view replaces the page at the requested URL (there is no /login route), and the dialog
// (UI-906) opens in place over the page when a request answers 401 mid-session.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { APP_NAME } from '@pp/schema/app-name';
import { Button, Dialog } from '../components/index.ts';
import { invalidatePageQueries } from '../api/auto-refresh.ts';
import { sessionRestored } from '../api/events.ts';
import { SignInForm } from './SignInForm.tsx';

const SESSION_KEY = ['session'];

export function SignInView() {
  const queryClient = useQueryClient();
  return (
    <main id="main" className="signin" data-testid="auth-gate">
      <h1>Sign in</h1>
      <p className="muted">{APP_NAME}</p>
      <SignInForm autoFocus onSuccess={() => void queryClient.invalidateQueries({ queryKey: ['session'] })} />
    </main>
  );
}

/** Reads the session the sign-in has opened, with its CSRF token. False when that did not come through; the read itself resolves then too, and at once with no connection. */
async function readSession(queryClient: QueryClient): Promise<boolean> {
  await queryClient.invalidateQueries({ queryKey: SESSION_KEY });
  const state = queryClient.getQueryState(SESSION_KEY);
  return state?.status === 'success' && state.fetchStatus === 'idle' && !state.isInvalidated;
}

/**
 * OWN-D170: the dialog stays until the new session has been read. Until then the page holds the CSRF token of the session that ended, and the server refuses
 * a save that carries it. When it cannot be read, Try again reads it once more: the password was right and is not asked for again.
 */
export function SignInDialog({ open, onDone }: { open: boolean; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<'password' | 'reading' | 'failed'>('password');
  const signedIn = async () => {
    setStep('reading');
    if (!await readSession(queryClient)) { setStep('failed'); return; }
    setStep('password');
    onDone();
    sessionRestored.emit();
    invalidatePageQueries(queryClient); // everything that failed with 401 reads again (UI-906)
  };
  return (
    <Dialog open={open} title="Sign in again" testId="dialog-signin">
      {step === 'password' ? (
        <>
          <p>Your session ended. Sign in to continue where you were.</p>
          <SignInForm autoFocus onSuccess={() => void signedIn()} />
        </>
      ) : null}
      {step === 'reading' ? <p role="status" data-testid="auth-reading">Signed in. One moment…</p> : null}
      {step === 'failed' ? (
        <>
          <p role="alert" className="field-error" data-testid="auth-reading-error">You are signed in, but the page can't continue yet: it could not read your new session. What you typed is kept. Check the connection and try again.</p>
          <div className="dialog-actions"><Button autoFocus variant="primary" testId="auth-button-retry" onClick={() => void signedIn()}>Try again</Button></div>
        </>
      ) : null}
    </Dialog>
  );
}
