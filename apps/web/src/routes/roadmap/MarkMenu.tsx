// OWN-D125 (UI §3.4, UI-237, the Entry clause of P06-AC-12): Enter on a focused milestone diamond or deadline flag opens its action menu: Open for
// every role; for the owner and a planner also Edit date… and Mark done or Mark upcoming (a milestone), Edit deadline… (a deadline). A click on the
// mark still follows its link (OWN-D19). The keys and the focus return are those of the status menus (`StatusMenu`).
// It is drawn beside the chart, never inside it: the chart's own key and pointer handlers (`+` and `-` zoom, a press pans) must not see the form.
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useNavigate } from 'react-router';
import { Chip, Dialog } from '../../components/index.ts';
import { isShortcut } from '../../components/shortcuts.ts';
import { useFloating } from '../../components/useFloating.ts';
import { EntryForm, UnsavedGuard, entryFailure, failureLine, useEntryWrite } from '../../components/entry/index.ts';
import type { FormField, useQuickWrite } from '../../components/entry/index.ts';
import { formatDate } from '../../dates.ts';
import { setMilestoneStatus, updateMilestone } from '../project/entryWrites.ts';
import { milestoneFailure, milestonePreview, milestoneStatusSaid, readDate, valuesOf } from '../project/milestoneForm.ts';
import type { MilestoneRules, MilestoneValues } from '../project/milestoneForm.ts';
import { projectRowHref } from '../project/project.ts';
import { FollowUpDialog } from '../fluent/FollowUpDialog.tsx';
import { hasFollowUps } from '../fluent/followUps.ts';
import type { FollowUps } from '../fluent/followUps.ts';
import { readFollowUps } from '../fluent/reads.ts';
import type { Roadmap } from './gantt.ts';
import { keepMark } from './returnMark.ts';
import { findMark, markCanUnpin, markItems, markPatch, rulesOf, validateMark } from './markEntry.ts';
import type { Mark, MarkAction, MarkRef } from './markEntry.ts';

/** The mark whose menu is open, and its element: the menu hangs on it and focus goes back to it. */
export interface OpenMark extends MarkRef { element: HTMLElement }

/** The refusal of a status write as one line above the chart; the chart has been read again when it was behind. */
export const markStatusFailure = (error: unknown): string => {
  const failure = entryFailure(error, { noun: 'milestone', action: 'save' });
  return failure.conflict ? `${failure.message} The page shows the latest version now; try again.` : failureLine(failure);
};

interface Props {
  data: Roadmap;
  open: OpenMark | null;
  onClose: () => void;
  canWrite: boolean;
  dates: MilestoneRules['dates'];
  status: ReturnType<typeof useQuickWrite>;
  scrollerRef: RefObject<HTMLDivElement | null>;
}

export function MarkMenu({ data, open, onClose, canWrite, dates, status, scrollerRef }: Props) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState<{ mark: Mark; element: HTMLElement } | null>(null); // the record as it was when the form opened: a change made since is a conflict
  const [followUps, setFollowUps] = useState<{ mark: Mark; element: HTMLElement; found: FollowUps } | null>(null); // R3-FLUENT (UI-706)
  const panel = useRef<HTMLDivElement>(null);
  const mark = open ? findMark(data, open) : null; // read live, so that the next write carries the version the chart shows
  const element = open?.element ?? null;
  const shown = mark !== null;
  useFloating(shown, panel, () => (element?.isConnected ? element.getBoundingClientRect() : null));

  /** Puts the keyboard back on the mark once the chart is drawn again; on the project's row when the new date took the mark out of the loaded months. Never takes it from a control the user has moved to. */
  const settle = (from: HTMLElement, projectKey: string) => {
    setTimeout(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body && active !== from) return;
      if (from.isConnected) {
        from.focus();
        from.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // a changed date may have moved it off the screen
        return;
      }
      const label = scrollerRef.current?.querySelector<HTMLElement>(`[data-testid="roadmap-label-${projectKey}"]`);
      (label ?? scrollerRef.current)?.focus();
    }, 0);
  };

  useEffect(() => {
    if (!shown) return undefined;
    panel.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointer = (event: PointerEvent) => { if (event.target instanceof Node && !panel.current?.contains(event.target)) onClose(); };
    const scroller = scrollerRef.current;
    const onScroll = () => { if (!element?.isConnected) { onClose(); scroller?.focus({ preventScroll: true }); } }; // its row was scrolled away and is no longer drawn
    document.addEventListener('pointerdown', onPointer);
    scroller?.addEventListener('scroll', onScroll);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      scroller?.removeEventListener('scroll', onScroll);
    };
    // `onClose` is a new function on every draw: the listeners belong to one opening of the menu
  }, [shown, element]);

  // the record went away under the open menu (deleted by someone else): there is nothing left to act on
  useEffect(() => { if (open && !shown) onClose(); }, [open, shown]);

  const wasEditing = useRef<{ mark: Mark; element: HTMLElement } | null>(null);
  useEffect(() => {
    const before = wasEditing.current;
    wasEditing.current = editing;
    if (before && !editing) settle(before.element, before.mark.projectKey);
  }, [editing]);

  const move = (to: (at: number, count: number) => number) => {
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    items[to(items.findIndex((item) => item === document.activeElement), items.length)]?.focus();
  };

  const choose = (action: MarkAction) => {
    if (!mark || !element) return;
    onClose();
    if (action === 'open') { keepMark(`roadmap-${mark.kind}-${mark.id}`); void navigate(projectRowHref(mark.projectKey, mark.kind, mark.id)); return; }
    element.focus();
    if (action === 'edit') { setEditing({ mark, element }); return; }
    let asks = false;
    void status.run(mark.id, async () => {
      const found = action === 'done' ? await readFollowUps({ kind: 'milestone', id: mark.id, projectId: mark.projectId }) : null;
      if (found && hasFollowUps(found)) { asks = true; setFollowUps({ mark, element, found }); return null; }
      const written = await setMilestoneStatus(mark, action);
      return { ...written, ...milestoneStatusSaid(mark, action, written.dateSet) };
    }, `"${mark.name}" saved.`).then(() => { if (!asks) settle(element, mark.projectKey); });
  };

  return (
    <>
      {mark ? (
        <div
          ref={panel}
          popover="manual"
          role="menu"
          tabIndex={-1}
          aria-label={`Actions for ${mark.kind} ${mark.name}`}
          className="floating entry-menu"
          data-testid="roadmap-markmenu"
          onKeyDown={(event) => {
            if (isShortcut('menu.close', event)) { event.stopPropagation(); event.preventDefault(); onClose(); element?.focus(); }
            else if (isShortcut('menu.next', event)) { event.preventDefault(); move((at, count) => (at + 1) % count); }
            else if (isShortcut('menu.previous', event)) { event.preventDefault(); move((at, count) => (at - 1 + count) % count); }
            else if (event.key === 'Tab') { element?.focus(); onClose(); } // Tab then goes on from the mark, not from this place in the page
            else if (event.key === 'Enter' && event.repeat) event.preventDefault(); // the key that opened the menu is still down: it chooses nothing
          }}
        >
          {markItems(mark, canWrite).map((item) => (
            <button key={item.action} type="button" role="menuitem" className="entry-menu-item" data-testid={`roadmap-markmenu-${item.action}`} onClick={() => choose(item.action)}>{item.label}</button>
          ))}
        </div>
      ) : null}
      {canWrite ? <MarkForm editing={editing?.mark ?? null} now={editing ? findMark(data, editing.mark) : null} dates={dates} onClose={() => setEditing(null)} /> : null}
      {canWrite && followUps ? (
        <FollowUpDialog
          item={followUps.mark}
          projectId={followUps.mark.projectId}
          found={followUps.found}
          live={findMark(data, followUps.mark)}
          onClose={() => { setFollowUps(null); settle(followUps.element, followUps.mark.projectKey); }}
        />
      ) : null}
      <UnsavedGuard />
    </>
  );
}

const DATE: FormField<MilestoneValues> = { name: 'date', label: 'Date', kind: 'date' };
const DEADLINE_FIELDS: readonly FormField<MilestoneValues>[] = [
  { name: 'name', label: 'Name' },
  DATE,
  { name: 'deadlineType', label: 'Type', kind: 'select', options: [{ value: '', label: 'Choose…' }, { value: 'hard', label: 'Hard' }, { value: 'soft', label: 'Soft' }] },
];

/** The date of a milestone, or the name, date and type of a deadline: the project page's form with the fields the chart shows. */
function MarkForm({ editing, now, dates, onClose }: { editing: Mark | null; /** The same record as the chart holds it now: a save after a version conflict names its version (OWN-D126). */ now: Mark | null; dates: MilestoneRules['dates']; onClose: () => void }) {
  const kind = editing?.kind ?? 'milestone';
  const write = useEntryWrite((error, action) => milestoneFailure(error, action, kind), onClose);
  const target = (opened: Mark): Mark => write.latest(opened, now ? [now] : []);
  const rules = editing ? rulesOf(editing, dates) : null;
  const dateField: FormField<MilestoneValues> = editing && !editing.event ? {
    ...DATE,
    optional: editing.status !== 'done' || editing.date === null, // a done milestone keeps its date
    ...(editing.date === null && editing.plannedDate !== null ? { hint: `No date entered. Calculated from the tasks: ${formatDate(editing.plannedDate)}. A date entered here pins it.` } : {}),
    ...(markCanUnpin(editing) ? { action: { label: 'Unpin', text: '', testId: 'roadmap-markform-unpin' } } : {}),
  } : DATE;
  return (
    <Dialog open={editing !== null} title={editing === null ? '' : kind === 'deadline' ? 'Edit deadline' : `Edit date of ${editing.name}`} testId="dialog-mark-form" onClose={write.close}>
      {editing && rules ? (
        <EntryForm<MilestoneValues>
          key={editing.id}
          testId="roadmap-markform"
          today={dates.today}
          fields={kind === 'deadline' ? DEADLINE_FIELDS : [dateField]}
          initial={valuesOf(editing as Parameters<typeof valuesOf>[0])}
          validate={(values) => validateMark(values, rules)}
          read={(field, values) => (field === 'date' ? readDate(values, rules) : null)}
          preview={{ projectId: editing.projectId, operations: (values) => milestonePreview({ kind: 'edit', milestone: target(editing), patch: markPatch(editing, values, rules) }) }}
          pending={write.pending}
          failure={write.failure}
          onCancel={write.close}
          onSubmit={(values) => {
            const patch = markPatch(editing, values, rules);
            if (Object.keys(patch).length === 0) { write.close(); return; }
            void write.run('save', () => updateMilestone(target(editing), patch), `${kind === 'deadline' ? 'Deadline' : 'Milestone'} "${patch.name ?? editing.name}" saved.`, 'toast-milestone');
          }}
        >
          {kind === 'deadline' ? <p className="entry-line"><Chip variant="warn" testId="roadmap-markform-warning">Changing a real deadline</Chip></p> : null}
        </EntryForm>
      ) : null}
    </Dialog>
  );
}
