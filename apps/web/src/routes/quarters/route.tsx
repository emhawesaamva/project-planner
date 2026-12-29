// R1-SHELL D4: replaces the `/quarters` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { QuartersPage } from './Quarters.tsx';

const route: RouteDef = { path: '/quarters', element: <QuartersPage /> };
export default route;
