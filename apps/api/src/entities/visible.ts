// OWN-D67 (review of cascades): a warning or refusal that names another project never names one the caller may not see (SEC-119). A restricted
// project the caller is not entitled to reads "Restricted project", as it does in the read models (API-070).
import type { AccessContext } from '../services/context.ts';

export const RESTRICTED_NAME = 'Restricted project';

export const seesProject = (access: AccessContext, project: { _id?: unknown; visibility?: unknown }): boolean =>
  project.visibility !== 'restricted' || access.role === 'owner' || access.restrictedProjectIds === 'all' || access.restrictedProjectIds.has(String(project._id));
