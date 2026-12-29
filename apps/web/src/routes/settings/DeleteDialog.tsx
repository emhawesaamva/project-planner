// OWN-D111: the delete confirmation of a goal or a group. While projects use the record the server refuses, says how many, and the dialog offers
// Archive in place of Delete (UI 4.14).
import { useState } from 'react';
import { Dialog } from '../../components/index.ts';
import { CONFLICT_MESSAGE, EntryConfirm, useEntryWrite } from '../../components/entry/index.ts';
import type { Written } from '../../api/writes.ts';
import { dialogFailure, inUseText } from './reference.ts';

export interface Deletable { id: string; version: number; name: string; archived: boolean }

interface Props<R extends Deletable> {
  noun: 'goal' | 'group';
  /** The record as the page holds it now; null keeps the dialog closed. */
  record: R | null;
  remove: (record: R) => Promise<Written>;
  archive: (record: R) => Promise<Written>;
  onClose: () => void;
}

export function DeleteDialog<R extends Deletable>({ noun, record, remove, archive, onClose }: Props<R>) {
  // OWN-D134: kept until the dialog closes: once the delete was refused the button is Archive, also when the archive fails in turn
  const [used, setUsed] = useState<string | null>(null);
  const write = useEntryWrite((error, action) => dialogFailure(error, noun, action, []), () => { setUsed(null); onClose(); });
  const refused = inUseText(write.error, noun);
  if (refused !== null && refused !== used) setUsed(refused);
  const instead = used !== null && record !== null && !record.archived;
  const failure = instead && write.failure?.conflict ? { ...write.failure, message: `${CONFLICT_MESSAGE}. Archive again to archive it as it is now, or Cancel.` } : write.failure;
  const title = noun === 'goal' ? 'Goal' : 'Group';
  return (
    <Dialog open={record !== null} title={`Delete ${noun}`} testId="dialog-settings-delete" onClose={write.close}>
      {record ? (
        <EntryConfirm
          testId="settings-delete"
          confirmLabel={instead ? `Archive ${noun}` : `Delete ${noun}`}
          pendingLabel={instead ? 'Saving…' : 'Deleting…'}
          confirmVariant={instead ? 'primary' : 'danger'}
          pending={write.pending}
          failure={refused === null ? failure : null}
          onCancel={write.close}
          onConfirm={() => void (instead
            ? write.run('save', () => archive(record), `${title} "${record.name}" archived.`, 'toast-settings')
            : write.run('delete', () => remove(record), `${title} "${record.name}" deleted.`, 'toast-settings'))}
        >
          <p>Delete the {noun} <strong>{record.name}</strong>?</p>
          {used ? <p role="alert" data-testid="settings-delete-used">{used}{instead ? ` Archive it instead: it is kept on its projects and no longer offered for others.` : ''}</p> : null}
        </EntryConfirm>
      ) : null}
    </Dialog>
  );
}
