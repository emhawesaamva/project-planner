// R1-SHELL D4: replaces the `/goals` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { GoalsPage } from './Goals.tsx';

const route: RouteDef = { path: '/goals', element: <GoalsPage /> };
export default route;
