import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const HistoryPage = lazyPage('history', () => import('./History.tsx').then((page) => page.HistoryPage));
const route: RouteDef = { path: '/history', element: <HistoryPage /> };
export default route;
