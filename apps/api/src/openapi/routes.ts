// API-004, API-110, API-112, SEC-061: the two routes that are not registry operations. `GET /api/v1/openapi.json` serves
// the committed-equivalent document; `GET /api/docs` serves the interactive reference reading it. Both require a
// principal (the root access hook of `http/access.ts`); an unauthenticated browser request to the reference is sent to `/`.
import type { FastifyInstance } from 'fastify';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { APP_NAME } from '@pp/schema';
import { API_MINOR } from '../api-version.ts';
import type { OperationDef } from '../registry/types.ts';
import { generateOpenApi, serialiseOpenApi } from './generate.ts';

export const OPENAPI_URL = '/api/v1/openapi.json';
export const DOCS_URL = '/api/docs';

export async function registerDocumentation(app: FastifyInstance, operations: readonly OperationDef[]): Promise<void> {
  // The title is the default one so the served bytes equal the committed file (API-113); renaming the application does
  // not change the contract.
  const document = generateOpenApi(operations, { productName: APP_NAME, minor: API_MINOR });
  const text = serialiseOpenApi(document);

  // Both routes sit behind the root access hook (SEC-060, SEC-061): no per-route authentication here.
  app.get(OPENAPI_URL, async (_request, reply) =>
    reply.header('content-type', 'application/json; charset=utf-8').send(text),
  );

  // Static mode: the plugin serves the document it is given and reads nothing else. Every route it registers (the page,
  // its assets, /json, /yaml) is covered by the same root hook.
  await app.register(fastifySwagger, { mode: 'static', specification: { document: document as never } });
  await app.register(fastifySwaggerUi, {
    routePrefix: DOCS_URL,
    // The global SEC-340 policy stays in force; the plugin's own CSP is not enabled (it would allow https: styles).
    staticCSP: false,
    uiConfig: { url: OPENAPI_URL, deepLinking: false, tryItOutEnabled: false, supportedSubmitMethods: [] },
  });
}
