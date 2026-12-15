import type { Env } from './types.js';
import { ApiError, corsHeaders, errorResponse, json } from './lib/http.js';
import { handleCheckout, handlePortal } from './handlers/checkout.js';
import { handleHealth } from './handlers/health.js';
import { handleClaim, handleLicense, handleRotate } from './handlers/license.js';
import { handleScan } from './handlers/scan.js';
import { handleWebhook } from './handlers/webhook.js';

type Handler = (request: Request, env: Env) => Promise<Response> | Response;

interface Route {
  methods: string[];
  handler: Handler;
}

const ROUTES: Record<string, Route> = {
  '/api/health': { methods: ['GET'], handler: (_request, _env) => handleHealth() },
  '/api/scan': { methods: ['POST'], handler: handleScan },
  '/api/license': { methods: ['GET'], handler: handleLicense },
  '/api/license/rotate': { methods: ['POST'], handler: handleRotate },
  '/api/license/claim': { methods: ['POST'], handler: handleClaim },
  '/api/checkout': { methods: ['POST'], handler: handleCheckout },
  '/api/checkout/portal': { methods: ['POST'], handler: handlePortal },
  '/api/stripe/webhook': { methods: ['POST'], handler: handleWebhook },
};

function withCors(response: Response, cors: Record<string, string>): Response {
  if (Object.keys(cors).length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

/** Main Worker request handler. Also exported for integration tests. */
export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const cors = corsHeaders(request, env.APP_URL);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'access-control-max-age': '86400',
      },
    });
  }

  try {
    const route = ROUTES[url.pathname];
    if (route) {
      if (!route.methods.includes(request.method)) {
        throw new ApiError(405, 'METHOD_NOT_ALLOWED', `Use ${route.methods.join(', ')}.`, {
          allow: [...route.methods, 'OPTIONS'].join(', '),
        });
      }
      return withCors(await route.handler(request, env), cors);
    }

    if (url.pathname.startsWith('/api/')) {
      return withCors(json({ error: { code: 'NOT_FOUND', message: 'Unknown API endpoint.' } }, 404), cors);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  } catch (error) {
    if (error instanceof ApiError) return withCors(errorResponse(error), cors);
    console.error('Unhandled API error', error);
    return withCors(
      errorResponse(new ApiError(500, 'INTERNAL', 'Unexpected server error.')),
      cors,
    );
  }
}
