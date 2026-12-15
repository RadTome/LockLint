import type { Env, LicenseRecord } from '../types.js';
import { getLicenseByKey } from '../lib/licenses.js';
import { ApiError, bearerToken } from '../lib/http.js';

/** Authenticate an `Authorization: Bearer msafe_...` request. */
export async function authenticate(request: Request, env: Env): Promise<LicenseRecord> {
  const token = bearerToken(request);
  if (!token) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Provide an API key: Authorization: Bearer msafe_...');
  }
  const license = await getLicenseByKey(env.LICENSES, token);
  if (!license) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Invalid API key.');
  }
  if (license.status === 'pending' || license.status === 'canceled') {
    throw new ApiError(402, 'PAYMENT_REQUIRED', 'This subscription is not active. Visit migrasafe.dev/pricing to subscribe.');
  }
  return license;
}
