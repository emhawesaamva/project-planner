import type { ReactNode } from 'react';

export interface ChipProps {
  children: ReactNode;
  variant?: 'neutral' | 'goal' | 'crit' | 'warn' | 'info';
  /** Goal chips carry a leading dot in the goal colour (a CSS value such as `var(--pp-s1)`). */
  dotColor?: string;
  /** Removable chips show an x with `aria-label="Remove <label>"`. */
  onRemove?: () => void;
  removeLabel?: string;
  testId?: string;
  title?: string;
}

/** The plain text of children that are only strings and numbers (what a chip's tooltip can say); undefined when anything else is inside. */
function plainText(children: ReactNode): string | undefined {
  const parts = Array.isArray(children) ? children : [children];
  if (!parts.every((part) => typeof part === 'string' || typeof part === 'number')) return undefined;
  const text = parts.join('');
  return text === '' ? undefined : text;
}

/** UI 2.5 Chip. Long text is one line with an ellipsis and the full text in `title` (UI-925). */
export function Chip({ children, variant = 'neutral', dotColor, onRemove, removeLabel, testId, title }: ChipProps) {
  const cls = variant === 'neutral' || variant === 'goal' ? 'chip' : `chip chip-${variant}`;
  return (
    <span className={cls} data-testid={testId} title={title ?? plainText(children)}>
      {variant === 'goal' && dotColor ? <span className="chip-dot" style={{ background: dotColor }} aria-hidden="true" /> : null}
      <span>{children}</span>
      {onRemove ? (
        <button type="button" className="chip-remove" aria-label={`Remove ${removeLabel ?? ''}`.trim()} onClick={onRemove}>
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
    </span>
  );
}
