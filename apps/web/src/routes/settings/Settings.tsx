// OWN-D111 (UI 4.14, UI-100 Entry, REL-120): the Settings screen: General, Goals, Projects (OWN-D119, OWN-D131), Groups, Calendar windows and Trash, one section per path. People
// are not edited here: the Workload and Team pages show them. A reader who may not write a section sees its values with no controls.
// OWN-D158 (OPS-410): System, the state of the server, for the owner.
import { NavLink, Link } from 'react-router';
import { PageTitle } from '../../components/index.ts';
import { UnsavedGuard } from '../../components/entry/index.ts';
import { useSession } from '../../api/queries.ts';
import { OWNER_SECTIONS, SECTIONS, isOwner } from './settings.ts';
import type { SectionId } from './settings.ts';
import { GeneralSection } from './General.tsx';
import { GoalsSection } from './GoalsSection.tsx';
import { GroupsSection } from './GroupsSection.tsx';
import { WindowsSection } from './WindowsSection.tsx';
import { ProjectsSection } from './ProjectsSection.tsx';
import { TrashSection } from './TrashSection.tsx';
import { SystemSection } from './SystemSection.tsx';
import './settings.css';

const CONTENT = { general: GeneralSection, goals: GoalsSection, groups: GroupsSection, events: WindowsSection, projects: ProjectsSection, trash: TrashSection, system: SystemSection } as const;

export function SettingsPage({ section }: { section: SectionId }) {
  const Content = CONTENT[section];
  const owner = isOwner(useSession().data);
  const tabs = SECTIONS.filter((item) => owner || !OWNER_SECTIONS.includes(item.id)); // OWN-D158: System has a tab for the owner only
  return (
    <section data-testid="settings-section-page">
      <PageTitle>Settings: {SECTIONS.find((item) => item.id === section)?.label}</PageTitle>
      <nav className="settings-nav" aria-label="Settings sections" data-testid="settings-nav">
        {tabs.map((item) => <NavLink key={item.id} to={`/settings/${item.id}`} className="settings-tab" data-testid={`settings-link-${item.id}`}>{item.label}</NavLink>)}
      </nav>
      <Content />
      <p className="muted settings-people" data-testid="settings-people">People are not edited here. See <Link to="/workload">Workload</Link> for their load and <Link to="/team">Team</Link> for their capacity.</p>
      <UnsavedGuard />
    </section>
  );
}
