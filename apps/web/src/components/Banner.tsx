import type { ReactNode } from 'react';

/** UI 2.5 Banner: full width below the header (draft, as-of, read-only, session). `error` banners are announced at once. */
export function Banner({ children, tone = 'info', testId }: { children: ReactNode; tone?: 'info' | 'warn' | 'error'; testId?: string }) {
  return (
    <div className={tone === 'info' ? 'banner' : `banner banner-${tone}`} role={tone === 'error' ? 'alert' : 'status'} data-testid={testId}>
      {children}
    </div>
  );
}
