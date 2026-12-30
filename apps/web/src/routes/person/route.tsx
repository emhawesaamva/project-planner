// OWN-D141 (UI-500): the Person page. Owner 2026-12-30: at `/team/:id`, under Team as its breadcrumb says.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const PersonPage = lazyPage('person', () => import('./Person.tsx').then((page) => page.PersonPage));
const route: RouteDef = { path: '/team/:id', element: <PersonPage /> };
export default route;
