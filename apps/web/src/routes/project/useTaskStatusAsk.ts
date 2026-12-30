// Owner 2026-12-30: asks what a quick status click on a task does to the End dates before it is saved, and holds the one question that is open.
import { useEffect, useRef, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { failedBehind } from '../../api/heavy-calls.ts';
import type { Sizing, Task } from './project.ts';
import type { ProjectBundle } from './queries.ts';
import { askTaskStatus, heldBy, keepsEnd, mayMoveEnd, movesEndDate } from './taskStatus.ts';
import type { Held, TaskStatus } from './taskStatus.ts';
import type { TaskStatusAsk } from './TaskStatusDialog.tsx';

/** A dry run that answers sooner than this is not mentioned: the pill shows busy, and a screen reader is not told of each click. */
export const SLOW_MS = 1000;

export function useTaskStatusAsk(bundle: ProjectBundle, sizing: UseQueryResult<Sizing>) {
  const projectId = bundle.project.id;
  const [ask, setAsk] = useState<TaskStatusAsk | null>(null);
  const [slow, setSlow] = useState<'working' | 'limited' | null>(null);
  // the project on screen; null once the page was left: the question of a click made before that is not put to a reader of another page
  const shown = useRef<string | null>(null);
  // a click made while the question is open (two quick clicks in a row) is asked after it: the first one's save changes what the second does
  const open = useRef<{ over: Promise<void>; end: () => void } | null>(null);
  const plan = useRef(bundle);
  const held = useRef<Held | null>(null);
  const [finished] = useState(() => new Map<string, number>()); // tasks saved as Done that the page does not show yet, with the version the save named
  const fresh = sizing.fetchStatus === 'idle' && !failedBehind(sizing) ? sizing.data : undefined;
  useEffect(() => {
    plan.current = bundle;
    // once the page has read a task again it counts as it reads: an Undo, or somebody else, may have opened it again
    for (const task of bundle.tasks) if (finished.has(task.id) && finished.get(task.id) !== task.version) finished.delete(task.id);
    if (fresh) held.current = heldBy(bundle, fresh.schedule); // while the figures are read again, those before them count
  }, [bundle, fresh, finished]);
  const close = (): void => {
    open.current?.end();
    open.current = null;
    setAsk(null);
  };
  useEffect(() => {
    shown.current = projectId;
    return () => {
      shown.current = null;
      open.current?.end(); // else the clicks behind it would wait for ever, and hold ⌘Z
      open.current = null;
      setAsk(null);
    };
  }, [projectId]);

  /** Resolves with true when the status may be saved at once; else the question is open (`opening` is called just before), or the page was left. */
  async function clear(task: Task, to: TaskStatus, opening: () => void): Promise<boolean> {
    await open.current?.over;
    if (!mayMoveEnd(task.status, to) || (to === 'done' && keepsEnd(task, plan.current, new Set(finished.keys()), held.current))) return true;
    const timer = setTimeout(() => setSlow('working'), SLOW_MS);
    try {
      const asked = await askTaskStatus(task, to, () => { clearTimeout(timer); setSlow('limited'); });
      if (!movesEndDate(asked)) return true;
      if (shown.current !== projectId) return false;
      let end = (): void => undefined;
      const over = new Promise<void>((resolve) => { end = resolve; });
      open.current = { over, end };
      opening();
      setAsk({ task, to, asked });
      return false;
    } finally {
      clearTimeout(timer);
      setSlow(null);
    }
  }
  /** Told of each accepted save, of a click or of the dialog. */
  const saved = (task: Pick<Task, 'id' | 'version'>, to: TaskStatus): void => { if (to === 'done') finished.set(task.id, task.version); };
  return { ask, slow, close, clear, saved };
}
