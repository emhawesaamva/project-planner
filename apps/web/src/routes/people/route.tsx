// R1-SHELL D4: replaces the `/people` placeholder without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { LoadPage } from './Load.tsx';

const route: RouteDef = { path: '/people', element: <LoadPage /> };
export default route;
