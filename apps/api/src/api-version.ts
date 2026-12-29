// API-120: `1.<minor>`; the minor is the number committed in openapi/api-version.json, which `pnpm api:openapi`
// increases whenever the OpenAPI document changes (so `info.version`, `X-API-Version` and `system.version` agree).
import versionFile from '../openapi/api-version.json' with { type: 'json' };

export const API_MINOR: number = versionFile.minor;
export const API_VERSION = `1.${API_MINOR}`;
