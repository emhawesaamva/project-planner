// R3-FLUENT (OWN-D138, UI-706): a milestone or a deadline marked done while something still waits on it. The dialog lists the follow-ups; one Save writes the
// status and what is ticked as one change set. It opens only when there is something to list: otherwise marking done is one click, as it was.
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../components/index.ts';
import { EntryForm, useEntryWrite } from '../../components/entry/index.ts';
import { staleAfterRefusal } from '../../components/entry/failure.ts';
import { applyOperations } from './changes.ts';
import { pinLine, doneOperations, doneSaid, followFailure, followFields, followInitial } from './followUps.ts';
import type { DoneItem, FollowUps, FollowValues } from './followUps.ts';
import { useFollowUps } from './reads.ts';

/** `live` is the record as the page holds it now: a save after a version conflict names its version (OWN-D126). */
export function FollowUpDialog({ item, projectId, found, live, onClose }: { item: DoneItem; projectId: string; found: FollowUps; live: DoneItem | null; onClose: () => void }) {
  const query = useFollowUps({ kind: 'milestone', id: item.id, projectId }, found);
  const [rebased, setRebased] = useState(false);
  const rows = rebased ? query.data ?? found : found;
  const write = useEntryWrite<string>((error) => { if (staleAfterRefusal(error)) setRebased(true); return followFailure(error, item.kind); }, onClose);
  const operations = (values: FollowValues) => doneOperations({ ...item, version: rebased && live ? live.version : item.version }, rows, values);
  const pin = pinLine(item);
  // the keyboard starts on the first box, not on the group around it: Space ticks, Enter confirms
  const about = useRef<HTMLParagraphElement>(null);
  useEffect(() => { about.current?.closest('dialog')?.querySelector<HTMLElement>('input[type="checkbox"]')?.focus(); }, []);
  return (
    <Dialog open title={`Mark ${item.kind} done`} testId="dialog-followups" onClose={write.close}>
      <p ref={about} className="entry-line" data-testid="project-followups-item"><strong>{item.name}</strong> is marked done.{pin ? ` ${pin}` : ''}</p>
      <EntryForm<FollowValues>
        testId="project-followups"
        fields={followFields<FollowValues>(rows, true)}
        initial={followInitial(found, true)}
        validate={() => ({})}
        preview={{ projectId, operations }}
        saveLabel="Mark done"
        pending={write.pending}
        failure={write.failure}
        onCancel={write.close}
        onSubmit={(values) => {
          const sent = operations(values);
          void write.run('save', async () => { const written = await applyOperations(sent); return { ...written, ...doneSaid(item, sent, written.sideEffects) }; }, `"${item.name}" marked done.`);
        }}
      />
    </Dialog>
  );
}
