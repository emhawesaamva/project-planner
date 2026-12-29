import type { ReactNode } from 'react';

/** A card (legacy `.card`, radius lg, border only). `accent` is the goal colour of UI-032 (a CSS value). */
export function Card({ title, children, accent, testId, headingLevel = 2 }: { title?: ReactNode; children: ReactNode; accent?: string; testId?: string; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={accent ? 'card card-accent' : 'card'} style={accent ? { ['--card-accent' as string]: accent } : undefined} data-testid={testId}>
      {title ? <Heading className="card-title">{title}</Heading> : null}
      {children}
    </section>
  );
}

export function CardGrid({ children }: { children: ReactNode }) {
  return <div className="card-grid">{children}</div>;
}
