export interface LegendItem {
  key: string;
  label: string;
  /** A CSS value, normally `var(--pp-...)`. */
  color: string;
  /** UI-033: colour never carries meaning alone; a hatched swatch marks the "pattern" cue. */
  pattern?: boolean;
}

/** UI 2.5 Legend (legacy `.legend`): swatch and label per item. */
export function Legend({ items, label, testId }: { items: LegendItem[]; label: string; testId?: string }) {
  return (
    <ul className="legend" aria-label={label} data-testid={testId}>
      {items.map((item) => (
        <li key={item.key}>
          <span className={item.pattern ? 'swatch swatch-pattern' : 'swatch'} style={{ ['--swatch' as string]: item.color }} aria-hidden="true" />
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}
