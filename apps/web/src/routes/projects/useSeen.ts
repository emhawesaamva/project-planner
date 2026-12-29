// UC-44: an expanded card reads its body when it comes near the viewport, not when it is expanded: "Expand all" on a long plan would
// otherwise send two requests per project at once and run into the rate limit.
import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/** How far outside the viewport a card body starts loading, so it is ready when it scrolls in. */
export const SEEN_MARGIN = '300px 0px';

/** Whether any observed entry has come into view. */
export const cameIntoView = (entries: readonly { isIntersecting: boolean }[]): boolean => entries.some((entry) => entry.isIntersecting);

/** True from the first moment the element is in or near the viewport while `active`; it never goes back to false. Without `IntersectionObserver` it is true at once. */
export function useSeen(ref: RefObject<Element | null>, active: boolean): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!active || seen) return undefined;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      const timer = setTimeout(() => setSeen(true), 0);
      return () => clearTimeout(timer);
    }
    const observer = new IntersectionObserver((entries) => { if (cameIntoView(entries)) setSeen(true); }, { rootMargin: SEEN_MARGIN });
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, seen, ref]);
  return seen;
}
