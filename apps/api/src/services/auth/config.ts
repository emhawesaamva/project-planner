import type { Env } from '../../config/env.ts';
import { readBuild } from '../../config/build.ts';
import type { ServiceConfig } from '../services.ts';
import type { AuthConfig } from './access-control.ts';

/** SEC-021: the cookie name and `Secure` follow the protocol of `PP_PUBLIC_BASE_URL` (http is development and test only). */
export function authConfigFromEnv(env: Env): AuthConfig {
  const secure = env.publicBaseUrl.startsWith('https://');
  return {
    appPassword: env.appPassword,
    apiToken: env.apiToken,
    sessionSecret: env.sessionSecret,
    cookieName: secure ? '__Host-pp_session' : 'pp_session',
    cookieSecure: secure,
    globalPerMin: env.rateGlobalPerMin,
    rateLimits: env.rateLimits,
  };
}

/** What the service layer is told about the deployment (OPS-410): switches and levels, and whether a token is set; never the value of a secret. */
export function serviceConfigFromEnv(env: Env): Partial<ServiceConfig> {
  return {
    nodeEnv: env.nodeEnv,
    statusDir: env.statusDir,
    build: readBuild(),
    logLevel: env.logLevel,
    mcpEnabled: env.mcpEnabled,
    mcpReadonly: env.mcpReadonly,
    apiToken: env.apiToken !== null,
    globalPerMin: env.rateGlobalPerMin,
  };
}
