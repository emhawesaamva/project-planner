// OWN-D54, OWN-D56: the Team screen (`/team`); `/people` is the load screen, labelled People.
import type { RouteDef } from '../../shell/routes.tsx';
import { TeamPage } from './Team.tsx';
import './team.css';

const route: RouteDef = { path: '/team', element: <TeamPage /> };
export default route;
