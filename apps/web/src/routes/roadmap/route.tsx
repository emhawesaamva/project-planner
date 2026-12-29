// R1-SHELL D4: a screen lane adds `routes/<name>/route.tsx`; it replaces the placeholder of the same path without editing the shell.
import type { RouteDef } from '../../shell/routes.tsx';
import { RoadmapPage } from './Roadmap.tsx';

const route: RouteDef = { path: '/roadmap', element: <RoadmapPage /> };
export default route;
