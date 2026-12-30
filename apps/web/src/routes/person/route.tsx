// OWN-D141 (UI-500): the Person page at `/people/:id`; `/people` itself is the Load screen.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const PersonPage = lazyPage('person', () => import('./Person.tsx').then((page) => page.PersonPage));
const route: RouteDef = { path: '/people/:id', element: <PersonPage /> };
export default route;
