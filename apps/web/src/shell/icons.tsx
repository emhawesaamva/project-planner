// OWN-D13 (2026-12-15): the navigation icons, original line drawings kept in this one file (no icon library, no data URL, no external fetch, so
// the CSP is unchanged). 24x24 box, `currentColor` stroke (the icon follows the link's text colour, in forced-colours too), no fill, round
// caps and joins, hidden from assistive technology: the link's own text (visible, or visually hidden when the rail is collapsed) is its name.
import type { ReactNode } from 'react';

export type NavIconName = 'home' | 'goals' | 'roadmap' | 'quarters' | 'workload' | 'team' | 'dependencies' | 'projects' | 'settings' | 'more' | 'collapse' | 'expand' | 'history' | 'whatif' | 'search' | 'add';

const DRAWINGS: Record<NavIconName, ReactNode> = {
  // a magnifying glass (R3-NAV)
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </>
  ),
  // a plus sign (R3-NAV: quick add)
  add: <path d="M12 5v14M5 12h14" />,
  // an arrow back around a clock face (R3-UNDO)
  history: <path d="M4 5v4.5h4.5M4.6 9.5A8 8 0 1 1 4 13M12 8.5V13l3 2" />,
  // one line that forks into the plan as it is and a dashed one (R3-WHATIF)
  whatif: <path d="M3.5 12H8c5 0 4-6 9-6h3.5M8 12c5 0 4 6 9 6M19.5 18h1" />,
  // a house (OWN-D100)
  home: <path d="M4 11.5 12 4.5l8 7M6 10v9.5h4.5v-5.5h3v5.5H18V10" />,
  // a target: two rings and the centre
  goals: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  // staggered horizontal bars, as on a Gantt chart
  roadmap: (
    <>
      <rect x="3.5" y="4.5" width="9" height="4" rx="1.25" />
      <rect x="8" y="10" width="12.5" height="4" rx="1.25" />
      <rect x="5.5" y="15.5" width="9" height="4" rx="1.25" />
    </>
  ),
  // a calendar with a four-cell grid
  quarters: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M12 10v10.5M3.5 15.25h17M8 3v3.5M16 3v3.5" />
    </>
  ),
  // a gauge: a half-circle dial, its needle a little past the middle (owner 2026-12-30: how full everyone's time is)
  workload: (
    <>
      <path d="M5.25 16.5H3a9 9 0 0 1 18 0h-2.25" />
      <circle cx="12" cy="16.5" r="1.5" />
      <path d="M12.75 15.2l2.75-4.75" />
    </>
  ),
  // two people (owner 2026-12-30: the drawing the People page had before it became Workload; it takes the place of the person beside a list of OWN-D54)
  team: (
    <>
      <circle cx="9" cy="8" r="3.25" />
      <path d="M3 20c0-3.6 2.7-6 6-6s6 2.4 6 6" />
      <path d="M15.5 4.9a3.1 3.1 0 0 1 0 6.2M17.5 14.3c2 .7 3.5 2.6 3.5 5.7" />
    </>
  ),
  // two nodes joined by an elbow connector, each with a stub for what it depends on
  dependencies: (
    <>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M15 6h6M3 18h6" />
      <path d="M8.5 6H14a4 4 0 0 1 4 4v5.5" />
    </>
  ),
  // a folder
  projects: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />,
  // OWN-D111: three sliders
  settings: (
    <>
      <path d="M3.5 6.5h9M17.5 6.5h3M3.5 12h3M11.5 12h9M3.5 17.5h8M16.5 17.5h4" />
      <circle cx="15" cy="6.5" r="2.25" />
      <circle cx="9" cy="12" r="2.25" />
      <circle cx="14" cy="17.5" r="2.25" />
    </>
  ),
  // OWN-D20: double chevrons, pointing at the left edge to collapse the rail and away from it to expand
  collapse: <path d="M11 7l-5 5 5 5M18 7l-5 5 5 5" />,
  expand: <path d="M6 7l5 5-5 5M13 7l5 5-5 5" />,
  // three dots
  more: (
    <>
      <circle cx="5" cy="12" r="0.9" />
      <circle cx="12" cy="12" r="0.9" />
      <circle cx="19" cy="12" r="0.9" />
    </>
  ),
};

export const NAV_ICON_NAMES = Object.keys(DRAWINGS) as NavIconName[];

export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg className="rail-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {DRAWINGS[name]}
    </svg>
  );
}
