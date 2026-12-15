import { ENGINE_VERSION } from '@migrasafe/engine';
import { json } from '../lib/http.js';

/** GET /api/health */
export function handleHealth(): Response {
  return json({
    ok: true,
    service: 'migrasafe-api',
    engineVersion: ENGINE_VERSION,
    schemaVersion: 1,
  });
}
