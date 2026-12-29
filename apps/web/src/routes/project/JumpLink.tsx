// R1-PAGE: a link to a place on the same page (UI-367 "Scope →", "People →", "Start →"). Release 1 has one page of sections and no
// tab bar, so each target is a section or a header field of this page. The link scrolls to it and moves focus there; it does not
// touch the URL (no hash, no search parameter).
import type { ReactNode } from 'react';
import type { PanelTarget } from './project.ts';

export const TARGET_ID: Record<PanelTarget, string> = {
  scope: 'project-field-scope',
  tasks: 'project-section-tasks',
  people: 'project-section-people',
  start: 'project-field-start',
  milestones: 'project-section-milestones',
  dates: 'project-field-dates',
  waits: 'project-section-waits',
};

/** `onJump` (R3-ASSIST): runs first, for a link in a drawer that closes before the page moves. */
export function JumpLink({ target, testId, onJump, children }: { target: PanelTarget; testId: string; onJump?: () => void; children: ReactNode }) {
  const id = TARGET_ID[target];
  return (
    <a
      href={`#${id}`}
      data-testid={testId}
      onClick={(event) => {
        event.preventDefault();
        onJump?.();
        const element = document.getElementById(id);
        if (!element) return;
        element.scrollIntoView();
        element.focus();
      }}
    >
      {children}
    </a>
  );
}
