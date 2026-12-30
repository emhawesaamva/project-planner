// UI-100 (Read), OWN-D100, OWN-D120, OWN-D131: the left rail lists Home first, then Goals, Projects, Roadmap, What if (R3-WHATIF: the owner and a planner only), Quarters, Workload, Team, Dependencies,
// then Settings (OWN-D111): a fixed list. Every entry opens its route: a screen lane's page when its route file exists, otherwise the
// placeholder page (R1S-D4).
import { useLayoutEffect } from 'react';
import { NavLink } from 'react-router';
import { Popover, usePopoverClose } from '../components/index.ts';
import { useGoalOptions, useSession } from '../api/queries.ts';
import { applyGoalColours } from '../styles/tokens.ts';
import { canPlan } from '../routes/settings/settings.ts';
import { setRail, usePrefs } from './prefs.ts';
import { NavIcon } from './icons.tsx';
import type { NavIconName } from './icons.tsx';

export interface RailEntry { slug: string; label: string; to: string; /** OWN-D13: the entry's own icon. */ icon: NavIconName; /** Not one of the five phone-bar items (UI-060). */ extra: boolean; /** Only for a reader who may write the plan. */ planner?: true }

export const RAIL_ENTRIES: readonly RailEntry[] = [
  // OWN-D100: Home is `/`, the first entry and one of the phone-bar items
  { slug: 'home', icon: 'home', label: 'Home', to: '/', extra: false },
  { slug: 'goals', icon: 'goals', label: 'Goals', to: '/goals', extra: false },
  // OWN-D131: directly below Goals
  { slug: 'projects', icon: 'projects', label: 'Projects', to: '/projects', extra: false },
  { slug: 'roadmap', icon: 'roadmap', label: 'Roadmap', to: '/roadmap', extra: false },
  // R3-WHATIF (OWN-D138, OWN-D144): directly after Roadmap; under More on a phone
  { slug: 'what-if', icon: 'whatif', label: 'What if', to: '/what-if', extra: true, planner: true },
  { slug: 'quarters', icon: 'quarters', label: 'Quarters', to: '/quarters', extra: true },
  // owner 2026-12-30: the page of everyone's load is called Workload (OWN-D56: People); its own test ids are `load-*`; its icon is a gauge
  { slug: 'workload', icon: 'workload', label: 'Workload', to: '/workload', extra: false },
  // OWN-D54, OWN-D56: the Team screen (everyone with their capacity), next to Workload; its icon is two people (owner 2026-12-30); not one of the five phone-bar items
  { slug: 'team', icon: 'team', label: 'Team', to: '/team', extra: true },
  { slug: 'dependencies', icon: 'dependencies', label: 'Dependencies', to: '/dependencies', extra: false },
  // OWN-D111: the last entry; under More on a phone
  { slug: 'settings', icon: 'settings', label: 'Settings', to: '/settings', extra: true },
];

function RailLink({ entry, onClick }: { entry: RailEntry; onClick?: () => void }) {
  return (
    <NavLink to={entry.to} end={entry.to === '/'} className="rail-link" title={entry.label} data-testid={`nav-link-${entry.slug}`} onClick={onClick}>
      <NavIcon name={entry.icon} />
      <span className="rail-label">{entry.label}</span>
    </NavLink>
  );
}

/** OWN-D168: a page chosen from More closes it: the panel would cover the page. */
function MoreLink({ entry }: { entry: RailEntry }) {
  return <RailLink entry={entry} onClick={usePopoverClose()} />;
}

/** OWN-D20: switches the full rail (icon + label) and the icon-only rail; CSS shows it at >= 1280 px only. The state is `data-rail` on <html>. */
function RailToggle() {
  const { rail } = usePrefs();
  const expanded = rail === 'expanded';
  const label = expanded ? 'Collapse navigation' : 'Expand navigation';
  return (
    <div className="rail-toggle-wrap">
      <button type="button" className="rail-link rail-toggle" title={label} aria-label={label} aria-expanded={expanded} aria-controls="main-nav" data-testid="nav-button-collapse" onClick={() => setRail(expanded ? 'collapsed' : 'expanded')}>
        <NavIcon name={expanded ? 'collapse' : 'expand'} />
        <span className="rail-label">{expanded ? 'Collapse' : 'Expand'}</span>
      </button>
    </div>
  );
}

/**
 * OWN-D168 (UI-032): the colours chosen for the goals, for every screen. Here because the rail is on every page. Owner 2026-12-30: it reads the goals itself. A
 * query that is only watched is not read again after a write, so a colour just chosen in Settings stayed the default until a page that reads the goals was opened.
 */
function useGoalColours(): void {
  const { data } = useGoalOptions();
  useLayoutEffect(() => { if (data) applyGoalColours(data); }, [data]);
}

export function Rail() {
  useGoalColours();
  const writer = canPlan(useSession().data);
  const entries = RAIL_ENTRIES.filter((entry) => writer || !entry.planner);
  const extras = entries.filter((entry) => entry.extra);
  return (
    <nav id="main-nav" className="app-rail" aria-label="Main" data-testid="nav-rail">
      <ul className="rail-list">
        {entries.map((entry) => (
          <li key={entry.slug} className={entry.extra ? 'rail-item-extra' : undefined}>
            <RailLink entry={entry} />
          </li>
        ))}
        <li className="rail-more">
          <Popover align="end" side="above" trigger={<NavIcon name="more" />} triggerLabel="More pages" triggerTestId="nav-button-more" panelClass="rail-more-panel" wrapClass="popover" panelLabel="More pages">
            <ul>
              {extras.map((entry) => (
                <li key={entry.slug} className="rail-item-extra"><MoreLink entry={entry} /></li>
              ))}
            </ul>
          </Popover>
        </li>
      </ul>
      <RailToggle />
    </nav>
  );
}
