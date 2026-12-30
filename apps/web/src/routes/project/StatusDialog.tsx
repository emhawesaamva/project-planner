// OWN-D84 (owner, 2026-12-22): the status pill opens this dialog. It explains the six statuses and says what each allowed one would do to this
// project, from the server's dry run. OWN-D115 (2026-12-26): each allowed status has a button, and a closed project one for its closure. Nothing is
// written here: a choice is handed to the page, which opens the dialogs of `StatusChange.tsx`, the same ones as on Projects.
import { useEffect, useState } from 'react';
import { Button, Chip, Dialog } from '../../components/index.ts';
import { LIMITED_TEXT, usePreviewAnswer } from '../../components/entry/usePreview.ts';
import { formatDate, serverText } from '../../dates.ts';
import { isClosedLifecycle } from '@pp/engine/internal';
import type { ProjectBundle } from './queries.ts';
import type { Sizing } from './project.ts';
import { CHOOSE, NOT_READ, STATUSES, WORKING, closureSentence, dryRun, endSentences, loadSentence, meaning, pendingText, reach, statusName, warningSentences } from './statusInfo.ts';
import type { Status } from './statusInfo.ts';
import { statusWords } from './statusForm.ts';

/** `failed`: the figures of the project, or today, could not be read. */
interface Props { bundle: ProjectBundle; sizing: Sizing | undefined; today: string; failed: boolean }
interface Choices { onChoose: (to: Status) => void; onClosure: () => void }

/** What the status would do to this project now. */
function Effect({ to, bundle, sizing, today, failed, onLimited }: Props & { to: Status; onLimited: (change: 1 | -1) => void }) {
  const { project } = bundle;
  const answer = usePreviewAnswer(dryRun(project, to, today));
  const limited = answer.state === 'failed' && answer.limited;
  useEffect(() => { if (!limited) return undefined; onLimited(1); return () => onLimited(-1); }, [limited, onLimited]);
  const data = answer.state === 'ready' ? answer.data : null;
  const closure = closureSentence(project, to);
  const lines = data?.valid && data.impact && sizing ? [ // without the figures of the project it would read as one with no End date
    ...endSentences(data.impact, project, to, sizing),
    loadSentence(data.impact.load.changedCells),
    ...(closure === null ? [] : [closure]),
    ...warningSentences(data.warnings, bundle, today),
  ] : null;
  return (
    <div className="project-status-effect" data-testid={`project-status-effect-${to}`}>
      <h4>For this project now{isClosedLifecycle(to) && today !== '' ? `, if the closure date were today (${formatDate(today)})` : ''}</h4>
      {lines ? <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul>
        : data !== null && !data.valid ? <p>The rules would refuse it: {[...new Set(data.errors.map((error) => serverText(error.message)))].join(' ')}</p>
          : <p className="muted">{failed || (data !== null && data.impact === null) ? NOT_READ : data !== null ? WORKING : pendingText(answer)}</p>}
    </div>
  );
}

function Statuses({ bundle, sizing, today, failed, onChoose, onClosure }: Props & Choices) {
  const { project } = bundle;
  // owner 2026-12-30: several dry runs may wait for the end of one 429; a screen reader hears it once
  const [limited, setLimited] = useState(0);
  const [onLimited] = useState(() => (change: 1 | -1) => setLimited((now) => now + change));
  return (
    <>
    <span role="status" className="sr-only" data-testid="project-status-limited">{limited > 0 ? LIMITED_TEXT : ''}</span>
    <ul className="project-status-list">
      {STATUSES.map((status) => {
        const allowed = reach(project.lifecycle, status);
        return (
          <li key={status} className="project-status-item" data-testid={`project-status-item-${status}`}>
            <h3>{statusName(status)}</h3>
            <p className="project-status-reach" data-testid={`project-status-reach-${status}`}>{allowed.state === 'current' ? <Chip variant="info">{allowed.text}</Chip> : allowed.text}</p>
            <p data-testid={`project-status-meaning-${status}`}>{meaning(status, project.type).join(' ')}</p>
            {allowed.state === 'allowed' ? <Effect to={status} bundle={bundle} sizing={sizing} today={today} failed={failed} onLimited={onLimited} /> : null}
            {/* also when today's dry run is refused: another closure date may be allowed */}
            {allowed.state === 'allowed' ? <div className="project-status-choose"><Button testId={`project-status-choose-${status}`} onClick={() => onChoose(status)}>{statusWords(project.lifecycle, status).title}…</Button></div> : null}
            {allowed.state === 'current' && isClosedLifecycle(status) ? <div className="project-status-choose"><Button testId="project-status-closure" onClick={onClosure}>{project.closure ? 'Edit closure' : 'Record closure'}…</Button></div> : null}
          </li>
        );
      })}
    </ul>
    </>
  );
}

/** Close comes first and stays at the top, so it has the keyboard when the dialog opens and the arrow keys scroll the text from there. */
export function StatusDialog({ open, onClose, ...props }: Props & Choices & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} title="Project status" testId="dialog-project-status" onClose={onClose}>
      <div className="project-status-close"><Button testId="project-status-close" onClick={onClose}>Close</Button></div>
      <p data-testid="project-status-notice"><strong>{CHOOSE}</strong></p>
      <p data-testid="project-status-current">{props.bundle.project.title} is now {statusName(props.bundle.project.lifecycle)}.</p>
      <Statuses {...props} />
    </Dialog>
  );
}
