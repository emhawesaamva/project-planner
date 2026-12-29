// A tiny publish/subscribe seam between the API layer (which sees every response) and the shell (which shows the
// consequences): a 401 mid-session opens the sign-in dialog (UI-906), a 429 raises the rate-limit toast (UI-909).
type Listener<T> = (value: T) => void;

function channel<T>() {
  const listeners = new Set<Listener<T>>();
  return {
    emit: (value: T) => listeners.forEach((listener) => listener(value)),
    subscribe: (listener: Listener<T>) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export interface RateLimited { retryAfterSeconds: number | null }

export const sessionExpired = channel<void>();
export const rateLimited = channel<RateLimited>();
/** Signed in again in the dialog after a 401: the auto-refresh poll (OWN-D17) that stopped on the 401 resumes. */
export const sessionRestored = channel<void>();
