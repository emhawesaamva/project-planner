// R3-NAV (OWN-D147, UI-140): the search results at `/search?q=…`.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const SearchPage = lazyPage('search', () => import('./Search.tsx').then((page) => page.SearchPage));
const route: RouteDef = { path: '/search', element: <SearchPage /> };
export default route;
