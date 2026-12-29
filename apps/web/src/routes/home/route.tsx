// OWN-D100: Home at `/`, the first rail entry: the Projects screen with the `home` differences (OWN-D101: no grouping by default;
// Goal, Group and the People rate are inside the expanded card).
import type { RouteDef } from '../../shell/routes.tsx';
import { ProjectsPage } from '../projects/Projects.tsx';

const route: RouteDef = { path: '/', element: <ProjectsPage home /> };
export default route;
