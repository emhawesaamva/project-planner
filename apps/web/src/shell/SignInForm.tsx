// UI-901, REL-111, REL-119: the one-password sign-in form, shared by the in-place sign-in view (UI-900) and the dialog a 401
// opens mid-session (UI-906). Messages are exact: "Password is incorrect." for 401, "Too many attempts. Try again in N
// minutes." for 429 (the button stays disabled until the wait is over). The CSRF token is read from `auth.session` after
// sign-in and held in memory only.
import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { APP_NAME } from '@pp/schema/app-name';
import { Button } from '../components/index.ts';
import { signIn } from '../api/queries.ts';
import { ApiError } from '../api/errors.ts';

export function SignInForm({ onSuccess, autoFocus = false }: { onSuccess: () => void; autoFocus?: boolean }) {
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const fieldId = useId();
  const errorId = useId();

  useEffect(() => {
    if (lockedUntil === null) return undefined;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= lockedUntil) {
        setLockedUntil(null);
        setError(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockedUntil]);

  const locked = lockedUntil !== null && now < lockedUntil;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || locked) return;
    setPending(true);
    setError(null);
    try {
      await signIn(password);
      setPassword('');
      onSuccess();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 429) {
        const seconds = failure.retryAfterSeconds ?? 60;
        const minutes = Math.max(1, Math.ceil(seconds / 60));
        setLockedUntil(Date.now() + seconds * 1000);
        setNow(Date.now());
        setError(`Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`);
      } else if (failure instanceof ApiError && failure.status === 401) {
        setError('Password is incorrect.');
      } else if (failure instanceof ApiError && failure.status === 0) {
        setError("Can't reach the server. Check the connection and try again.");
      } else {
        setError("Couldn't sign in. The server answered with an error. Try again.");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <div className="signin-row">
        <div className="field">
          <label htmlFor={fieldId}>Password</label>
          <input
            id={fieldId}
            type={reveal ? 'text' : 'password'}
            autoComplete="current-password"
            autoFocus={autoFocus}
            value={password}
            data-testid="auth-input-password"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <Button aria-pressed={reveal} aria-label={reveal ? 'Hide password' : 'Show password'} testId="auth-toggle-reveal" onClick={() => setReveal((value) => !value)}>
          {reveal ? 'Hide' : 'Show'}
        </Button>
      </div>
      {error ? <p id={errorId} role="alert" className="field-error" data-testid="auth-error">{error}</p> : null}
      <Button type="submit" variant="primary" testId="auth-button-submit" disabled={pending || locked || password === ''}>
        Sign in
      </Button>
      <p className="notice" data-testid="auth-notice">
        <strong>Keep {APP_NAME} to project planning.</strong> Do not enter member or driver personal data (SSN, licence numbers, dates of birth, addresses, plates), passwords or keys, pay figures, or HR case details. Restricted projects hide a project; they are not a place for sensitive details.
      </p>
    </form>
  );
}
