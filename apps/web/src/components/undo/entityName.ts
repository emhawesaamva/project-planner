// R3-UNDO: what a record of a change set is called on screen: `milestone "Design"`. The kinds are the API's entity names. Pure.
const NOUNS: Readonly<Record<string, string>> = {
  projects: 'project', milestones: 'milestone', tasks: 'task', waits: 'wait', assignments: 'allocation', dependencies: 'dependency', attachments: 'attachment',
  people: 'person', goals: 'goal', groups: 'group', events: 'calendar window', settings: 'the settings',
};
export const entityNoun = (entityType: string): string => NOUNS[entityType] ?? 'record';
export const entityName = (entityType: string, label: string | null): string => (entityType === 'settings' ? 'the settings' : label ? `${entityNoun(entityType)} "${label}"` : `a ${entityNoun(entityType)}`);
