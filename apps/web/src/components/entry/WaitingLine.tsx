// P1 (OWN-D68): the line of a form or field whose save was refused with a 429 and is about to be sent again. The countdown is for the eye; a screen
// reader hears one sentence, not a number every second.
import { waitingText } from '../../api/rate-limit.ts';

export function WaitingLine({ seconds, testId }: { seconds: number; testId: string }) {
  return (
    <p className="entry-line" data-testid={testId}>
      <span aria-hidden="true">{waitingText(seconds)}</span>
      <span role="status" className="sr-only">Too many requests. Your input is kept and the save is tried again by itself.</span>
    </p>
  );
}
