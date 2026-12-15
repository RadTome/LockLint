import type { Env } from './types.js';
import { handleRequest } from './router.js';

export { handleRequest };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
