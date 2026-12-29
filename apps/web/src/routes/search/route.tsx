// R3-NAV (OWN-D147, UI-140): the search results at `/search?q=…`.
import type { RouteDef } from '../../shell/routes.tsx';
import { SearchPage } from './Search.tsx';

const route: RouteDef = { path: '/search', element: <SearchPage /> };
export default route;
