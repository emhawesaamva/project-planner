// R3-POLISH (P14a, OWN-D150): the routes of the app as the router has them, for the sweeps of this folder: each with the marker that says its page has read its
// data, and one overlay of its own (a dialog, a drawer, a menu or a strip) with the way to open it. `plan` routes need the plan fixture; the others are the
// same on any site. Synthetic data only.
import type { Page } from '@playwright/test';
import { expect } from '../support/screens.ts';
import type { Site } from '../support/site.ts';

export interface Walked {
  name: string;
  /** The path on a site that holds the plan fixture; `(ids)` for a path with a record's id. */
  path: string | ((ids: Ids) => string);
  ready: string;
  /** Opens one overlay of the screen and waits until it is there. */
  overlay: (page: Page) => Promise<void>;
  /** Whether the route exists without the plan fixture (on an empty plan). */
  onEmpty: boolean;
}
export interface Ids { person: string }

const filter = (kind: string) => async (page: Page): Promise<void> => {
  await page.getByTestId(`filter-button-${kind}`).click();
  await expect(page.getByTestId(`filter-menu-${kind}`)).toBeVisible();
};
const dialogBy = (testId: string, dialog: string) => async (page: Page): Promise<void> => {
  await page.getByTestId(testId).first().click();
  await expect(page.getByTestId(dialog)).toBeVisible();
};
/** The quick add dialog of the header: the overlay of a screen that has none of its own. */
const quickAdd = async (page: Page): Promise<void> => {
  await page.getByTestId('shell-button-add').click();
  await expect(page.getByTestId('dialog-quickadd')).toBeVisible();
};

export const ROUTES: Walked[] = [
  { name: 'Home', path: '/', ready: 'projects-ready', overlay: filter('lifecycle'), onEmpty: true },
  { name: 'Goals', path: '/goals', ready: 'goals-ready', overlay: filter('person'), onEmpty: true },
  { name: 'Projects, cards', path: '/projects', ready: 'projects-ready', overlay: async (page) => { await page.getByRole('button', { name: 'New project' }).first().click(); await page.getByTestId('project-newform-title').fill('Axe Walk'); await expect(page.getByTestId('project-newform-line')).toContainText('added to the plan'); }, onEmpty: true },
  { name: 'Projects, table', path: '/projects?view=table', ready: 'projects-ready', overlay: async (page) => { await page.getByTestId('projects-select-all').check(); await page.getByTestId('projects-bulkbar-shift').click(); await expect(page.getByRole('dialog', { name: 'Shift dates' })).toBeVisible(); }, onEmpty: false },
  { name: 'Project page', path: '/projects/alpha-upgrade', ready: 'project-ready', overlay: async (page) => { await page.getByRole('button', { name: 'Finish by…' }).click(); await expect(page.getByTestId('drawer-finishby')).toBeVisible(); }, onEmpty: false },
  { name: 'Roadmap', path: '/roadmap', ready: 'roadmap-ready', overlay: async (page) => { await page.getByTestId('roadmap-bar-alpha-upgrade').focus(); await page.keyboard.press('m'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); await expect(page.getByTestId('roadmap-move')).toBeVisible(); await expect(page.getByTestId('roadmap-move-effect')).toHaveAttribute('data-state', /ready|refused/); }, onEmpty: true },
  { name: 'What if', path: '/what-if', ready: 'whatif-ready', overlay: async (page) => { await page.getByTestId('whatif-start-alpha-upgrade').fill('3/1/27'); await page.getByTestId('whatif-start-alpha-upgrade').press('Enter'); await expect(page.getByTestId('whatif-result')).toHaveAttribute('data-state', 'ready'); await page.getByTestId('whatif-button-discard').click(); await expect(page.getByRole('dialog')).toBeVisible(); }, onEmpty: true },
  { name: 'Quarters', path: '/quarters', ready: 'quarters-ready', overlay: filter('goal'), onEmpty: true },
  { name: 'Workload', path: '/workload', ready: 'load-ready', overlay: async (page) => { await page.locator('[data-testid^="load-cell-"]').first().click(); await expect(page.getByTestId('load-popover')).toBeVisible(); }, onEmpty: true },
  { name: 'Person page', path: (ids) => `/team/${ids.person}`, ready: 'person-ready', overlay: quickAdd, onEmpty: false },
  { name: 'Team', path: '/team', ready: 'team-table', overlay: dialogBy('team-button-add', 'dialog-person-add'), onEmpty: true },
  { name: 'Dependencies', path: '/dependencies', ready: 'deps-ready', overlay: filter('person'), onEmpty: true },
  { name: 'Undo history', path: '/history', ready: 'history-ready', overlay: async (page) => { await page.getByRole('heading', { level: 1 }).focus(); await page.keyboard.press('?'); await expect(page.getByTestId('dialog-shortcuts')).toBeVisible(); }, onEmpty: true },
  { name: 'Search', path: '/search?q=vendor', ready: 'search-ready', overlay: quickAdd, onEmpty: true },
  { name: 'Settings, General', path: '/settings/general', ready: 'settings-ready', overlay: quickAdd, onEmpty: true },
  { name: 'Settings, Goals', path: '/settings/goals', ready: 'settings-ready', overlay: async (page) => { await page.getByTestId('settings-goal-add').click(); await expect(page.getByRole('dialog')).toBeVisible(); }, onEmpty: true },
  { name: 'Settings, Projects', path: '/settings/projects', ready: 'settings-ready', overlay: async (page) => { await page.locator('[data-testid$="-archive"]').first().click(); await expect(page.getByTestId('dialog-project-archive')).toBeVisible(); await expect(page.getByTestId('dialog-project-archive').getByRole('button', { name: /Archive/ })).toBeVisible(); }, onEmpty: true },
  { name: 'Settings, Groups', path: '/settings/groups', ready: 'settings-ready', overlay: async (page) => { await page.getByTestId('settings-group-add').click(); await expect(page.getByRole('dialog')).toBeVisible(); }, onEmpty: true },
  { name: 'Settings, Calendar windows', path: '/settings/events', ready: 'settings-ready', overlay: async (page) => { await page.getByTestId('settings-window-add').click(); await expect(page.getByRole('dialog')).toBeVisible(); }, onEmpty: true },
  { name: 'Settings, Trash', path: '/settings/trash', ready: 'settings-ready', overlay: quickAdd, onEmpty: true },
  { name: 'Settings, System', path: '/settings/system', ready: 'settings-ready', overlay: quickAdd, onEmpty: true }, // OWN-D158
];

export const pathOf = (route: Walked, ids: Ids): string => (typeof route.path === 'string' ? route.path : route.path(ids));

/** The first person of the site, for the Person page. */
export async function idsOf(page: Page, site: Site): Promise<Ids> {
  const people = (await (await page.request.get(`${site.api.baseUrl}/api/v1/people`)).json()) as { data: { id: string }[] };
  return { person: people.data[0]?.id ?? 'per_none' };
}

/** The page does not scroll sideways: what is wider than the window scrolls inside a region of its own. */
export async function expectNoSidewaysScroll(page: Page, width: number, what: string): Promise<void> {
  expect(await page.evaluate<number>('document.documentElement.scrollWidth'), `${what}: the page is wider than ${width} px`).toBeLessThanOrEqual(width);
}
