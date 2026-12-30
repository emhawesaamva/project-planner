// OWN-D111: Settings, Goals: the order, name and outcome in place, the colour in a dialog, add, archive and delete.
import { useRef, useState } from 'react';
import { Button, Chip, DataTable, Dialog, EmptyState, ErrorState, LoadingState, Markdown } from '../../components/index.ts';
import type { Column } from '../../components/index.ts';
import { EditGroup, EntryForm, InlineEdit, useEntryWrite, useOpenerFocus, useQuickWrite } from '../../components/entry/index.ts';
import type { FormField } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { ColourField, Swatch } from './ColourField.tsx';
import { DeleteDialog } from './DeleteDialog.tsx';
import { useGoalRecords } from './queries.ts';
import { clickFailure, colourName, dialogFailure, goalOrder, movedOrder, nextGoalColour, parseColour, parseName, parseOutcome, parsePlace, referenceFailure, validateGoal } from './reference.ts';
import type { Goal, GoalValues } from './reference.ts';
import { canPlan } from './settings.ts';
import { createGoal, deleteGoal, reorderGoals, updateGoal, useThenReread } from './writes.ts';

type Open = { kind: 'add'; color: string } | { kind: 'colour'; goal: Goal } | { kind: 'delete'; goal: Goal } | null;

const COLOUR: FormField<GoalValues> = { name: 'color', label: 'Colour', kind: 'custom', render: (control) => <ColourField {...control} /> };
const FIELDS: readonly FormField<GoalValues>[] = [{ name: 'name', label: 'Name' }, { name: 'outcome', label: 'Outcome', kind: 'markdown', optional: true }, COLOUR];
const cleaned = (text: string): string => { const parsed = parseColour(text); return parsed.ok ? parsed.value : text; };

export function GoalsSection() {
  const goals = useGoalRecords();
  const session = useSession();
  const thenReread = useThenReread();
  const [open, setOpen] = useState<Open>(null);
  const add = useRef<HTMLButtonElement>(null);
  const remember = useOpenerFocus(open !== null, add);
  const quick = useQuickWrite((error) => clickFailure(error, 'goal'));
  const close = () => setOpen(null);
  const write = useEntryWrite((error, action) => dialogFailure(error, 'goal', action, ['name', 'outcome', 'color']), close);
  if (goals.isPending) return <LoadingState area="settings" label="Loading the goals" />;
  if (!goals.data) return <ErrorState area="settings" error={goals.error} onRetry={() => void goals.refetch()} />;

  const rows = goalOrder(goals.data);
  const writer = canPlan(session.data);
  const live = (goal: Goal): Goal => rows.find((row) => row.id === goal.id) ?? goal;
  const failure = (error: unknown) => referenceFailure(error, 'goal', 'save', ['name', 'outcome']);
  const columns: Column<Goal>[] = [
    {
      key: 'order', header: 'Order',
      render: (goal) => { const place = rows.indexOf(goal) + 1; return writer ? (
        <InlineEdit<number> name={`order-${goal.id}`} label={`order of ${goal.name}`} testId={`settings-goal-${goal.id}-order`} width="short" display={place} initial={String(place)} hint="1 is first. The others move to make room." parse={(text) => parsePlace(text, rows.length)} same={(value) => value === place} save={(value) => thenReread(reorderGoals(rows, movedOrder(rows, goal.id, value)), 'filter-options')} failure={failure} />
      ) : place; },
    },
    {
      key: 'colour', header: 'Colour',
      render: (goal) => { const shown = <><Swatch color={goal.color} /> {colourName(goal.color)}</>; return writer ? (
        <button type="button" className="entry-value" title={`Edit colour of ${goal.name}`} data-testid={`settings-goal-${goal.id}-colour`} onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'colour', goal }); }}>{shown}</button>
      ) : <span className="settings-colour" data-testid={`settings-goal-${goal.id}-colour`}>{shown}</span>; },
    },
    {
      key: 'name', header: 'Name',
      render: (goal) => <>{writer ? (
        <InlineEdit<string> name={`name-${goal.id}`} holds="name" label={`name of ${goal.name}`} testId={`settings-goal-${goal.id}-name`} display={goal.name} initial={goal.name} parse={parseName} same={(value) => value === goal.name} save={(value) => thenReread(updateGoal(goal, { name: value }), 'filter-options')} failure={failure} currentText={(current) => String(current.name ?? '')} keepMine />
      ) : <span data-testid={`settings-goal-${goal.id}-name`}>{goal.name}</span>}{goal.archived ? <> <Chip>Archived</Chip></> : null}</>,
    },
    {
      key: 'outcome', header: 'Outcome',
      render: (goal) => { const shown = goal.outcome ? <Markdown source={goal.outcome} testId={`settings-goal-${goal.id}-outcome-text`} /> : <span className="muted">None</span>; return writer ? (
        <InlineEdit<string> name={`outcome-${goal.id}`} label={`outcome of ${goal.name}`} testId={`settings-goal-${goal.id}-outcome`} affordance="text" editor="markdown" width="wide" display={shown} initial={goal.outcome} parse={parseOutcome} same={(value) => value === goal.outcome} save={(value) => thenReread(updateGoal(goal, { outcome: value }), 'filter-options')} failure={failure} currentText={(current) => String(current.outcome ?? '')} keepMine />
      ) : shown; },
    },
    ...(writer ? [{
      key: 'actions', header: 'Actions',
      render: (goal: Goal) => (
        <span className="settings-actions">
          <Button size="sm" disabled={quick.isBusy(goal.id)} aria-label={`${goal.archived ? 'Unarchive' : 'Archive'} ${goal.name}`} testId={`settings-goal-${goal.id}-archive`} onClick={() => void quick.run(goal.id, () => thenReread(updateGoal(goal, { archived: !goal.archived }), 'filter-options'), `Goal "${goal.name}" ${goal.archived ? 'unarchived' : 'archived'}.`)}>{goal.archived ? 'Unarchive' : 'Archive'}</Button>
          <Button size="sm" aria-label={`Delete ${goal.name}`} testId={`settings-goal-${goal.id}-delete`} onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'delete', goal }); }}>Delete</Button>
        </span>
      ),
    }] : []),
  ];

  return (
    <>
      <p className="muted">An archived goal stays on its projects and is no longer offered for others.{rows.length > 7 ? ' From the eighth goal on, the Roadmap draws a pattern in place of the colour.' : ''}</p>
      {writer ? <p><Button ref={add} variant="primary" testId="settings-goal-add" onClick={(event) => { remember(event.currentTarget); setOpen({ kind: 'add', color: nextGoalColour(rows) }); }}>Add goal</Button></p> : null}
      {quick.error ? <p role="alert" className="field-error" data-testid="settings-error-quick">{quick.error}</p> : null}
      {rows.length === 0 ? <EmptyState area="settings" title="No goals yet" /> : (
        <div className="settings-table"><EditGroup><DataTable columns={columns} rows={rows} rowKey={(goal) => goal.id} caption="Goals" testId="settings-goals-table" rowTestId={(goal) => `settings-goal-${goal.id}`} regionLabel="Goals table" /></EditGroup></div>
      )}
      <Dialog open={open?.kind === 'add' || open?.kind === 'colour'} title={open?.kind === 'colour' ? `Colour of ${open.goal.name}` : 'Add goal'} testId="dialog-settings-goal" onClose={write.close}>
        {open?.kind === 'add' || open?.kind === 'colour' ? (
          <EntryForm<GoalValues>
            testId="settings-goalform"
            fields={open.kind === 'add' ? FIELDS : [COLOUR]}
            initial={open.kind === 'add' ? { name: '', outcome: '', color: open.color } : { name: open.goal.name, outcome: open.goal.outcome, color: open.goal.color.toLowerCase() }}
            validate={validateGoal}
            pending={write.pending}
            failure={write.failure}
            onCancel={write.close}
            onSubmit={(values) => {
              const color = cleaned(values.color);
              if (open.kind === 'add') {
                const name = values.name.normalize('NFC').trim();
                void write.run('save', () => thenReread(createGoal({ name, outcome: values.outcome.trim() === '' ? '' : values.outcome.trimEnd(), color }), 'filter-options'), `Goal "${name}" added.`, 'toast-settings');
                return;
              }
              if (color === open.goal.color.toLowerCase()) { close(); return; }
              const goal = write.failure?.conflict ? live(open.goal) : open.goal;
              void write.run('save', () => thenReread(updateGoal(goal, { color }), 'filter-options'), `Goal "${goal.name}" saved.`, 'toast-settings');
            }}
          />
        ) : null}
      </Dialog>
      <DeleteDialog noun="goal" record={open?.kind === 'delete' ? live(open.goal) : null} remove={(goal) => thenReread(deleteGoal(goal), 'filter-options')} archive={(goal) => thenReread(updateGoal(goal, { archived: true }), 'filter-options')} onClose={close} />
      <span className="sr-only" data-testid="settings-ready" />
    </>
  );
}
