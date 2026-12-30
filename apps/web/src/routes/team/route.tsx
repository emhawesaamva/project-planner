// OWN-D54, OWN-D56: the Team screen (`/team`); `/people` is the load screen, labelled People.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const TeamPage = lazyPage('team', () => import('./Team.tsx').then((page) => page.TeamPage));
const route: RouteDef = { path: '/team', element: <TeamPage /> };
export default route;
