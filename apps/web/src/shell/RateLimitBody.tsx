// UI-909 (Read): "Too many requests — you can retry in N s" with a live countdown and a Retry now button that is enabled at zero.
import { useEffect, useState } from 'react';
import { Button } from '../components/index.ts';

export function RateLimitBody({ seconds, onRetry }: { seconds: number; onRetry: () => void }) {
  const [remaining, setRemaining] = useState(Math.max(0, Math.ceil(seconds)));
  useEffect(() => {
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setRemaining((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);
  return (
    <div>
      <p data-testid="toast-rate-limited-text">Too many requests — you can retry in {remaining} s.</p>
      <Button size="sm" disabled={remaining > 0} onClick={onRetry} testId="toast-button-retry">Retry now</Button>
    </div>
  );
}
