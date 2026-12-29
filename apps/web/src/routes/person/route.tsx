// OWN-D141 (UI-500): the Person page at `/people/:id`; `/people` itself is the Load screen.
import type { RouteDef } from '../../shell/routes.tsx';
import { PersonPage } from './Person.tsx';
import './person.css';

const route: RouteDef = { path: '/people/:id', element: <PersonPage /> };
export default route;
