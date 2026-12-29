// UI 2.5 Tabs: `role="tablist"`, arrows move, Home and End jump (roving tabindex). The state belongs to the caller, because
// tab state is a URL segment or query (UI-341, from Release 3).
import { useId, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

export interface TabSpec { id: string; label: string; content: ReactNode; testId?: string }

export function Tabs({ tabs, value, onChange, label, testId }: { tabs: TabSpec[]; value: string; onChange: (id: string) => void; label: string; testId?: string }) {
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === value));
  const move = (next: number) => {
    const target = tabs[(next + tabs.length) % tabs.length];
    if (!target) return;
    onChange(target.id);
    refs.current[(next + tabs.length) % tabs.length]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowRight') move(index + 1);
    else if (event.key === 'ArrowLeft') move(index - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(tabs.length - 1);
    else return;
    event.preventDefault();
  };
  const active = tabs[index];
  return (
    <div className="tabs" data-testid={testId}>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            ref={(node) => { refs.current[i] = node; }}
            type="button"
            role="tab"
            id={`${base}-tab-${tab.id}`}
            aria-selected={i === index}
            aria-controls={`${base}-panel-${tab.id}`}
            tabIndex={i === index ? 0 : -1}
            data-testid={tab.testId}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {active ? (
        <div role="tabpanel" id={`${base}-panel-${active.id}`} aria-labelledby={`${base}-tab-${active.id}`} tabIndex={0}>
          {active.content}
        </div>
      ) : null}
    </div>
  );
}
