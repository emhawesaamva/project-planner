import type { ReactNode } from 'react';

/** The page's one `<h1>`. A route change moves focus here and announces it (UI-051); `tabIndex=-1` makes it focusable by script. */
export function PageTitle({ children, testId, visuallyHidden = false }: { children: ReactNode; testId?: string; /** OWN-D18: the Roadmap keeps its `<h1>` for assistive technology and focus on navigation, but shows no title. */ visuallyHidden?: boolean }) {
  return <h1 className={visuallyHidden ? 'page-title sr-only' : 'page-title'} tabIndex={-1} data-testid={testId}>{children}</h1>;
}

/** `Projects › Alpha Upgrade` on child pages (UI-102). */
export function Breadcrumbs({ trail }: { trail: { label: string; to?: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      {trail.map((item, i) => (
        <span key={i}>
          {i > 0 ? ' › ' : ''}
          {item.href ? <a href={item.href}>{item.label}</a> : item.label}
        </span>
      ))}
    </nav>
  );
}
