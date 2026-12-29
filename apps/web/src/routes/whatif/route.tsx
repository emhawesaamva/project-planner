// R3-WHATIF (OWN-D138): the start-date What if screen.
import type { RouteDef } from '../../shell/routes.tsx';
import { WhatIfPage } from './WhatIf.tsx';

const route: RouteDef = { path: '/what-if', element: <WhatIfPage /> };
export default route;
