// R3-WHATIF (OWN-D138): the start-date What if screen.
import type { RouteDef } from '../../shell/routes.tsx';
import { lazyPage } from '../../shell/lazyPage.tsx';

const WhatIfPage = lazyPage('what-if', () => import('./WhatIf.tsx').then((page) => page.WhatIfPage));
const route: RouteDef = { path: '/what-if', element: <WhatIfPage /> };
export default route;
