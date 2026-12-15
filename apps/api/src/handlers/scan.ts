import { analyzeSql, MAX_SQL_BYTES, RULE_BY_ID } from '@migrasafe/engine';
import type { AnalyzeOptions, PolicyConfig, Severity, TableSizeHint } from '@migrasafe/engine';
import type { Env } from '../types.js';
import { authenticate } from './auth.js';
import { ApiError, allowedMethods, isRecord, json, readJson } from '../lib/http.js';
import { incrementUsage, quotaResetAt, readUsage } from '../lib/licenses.js';
import { PLAN_LIMITS } from '../lib/plans.js';

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const SIZES: TableSizeHint[] = ['small', 'medium', 'large', 'huge'];
const BODY_LIMIT = MAX_SQL_BYTES + 8192;

function parseOptions(raw: unknown): AnalyzeOptions {
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new ApiError(400, 'BAD_REQUEST', 'options must be an object.');
  const options: AnalyzeOptions = {};

  if (raw.postgresVersion !== undefined) {
    const pg = raw.postgresVersion;
    if (typeof pg !== 'number' || !Number.isInteger(pg) || pg < 9 || pg > 18) {
      throw new ApiError(400, 'BAD_REQUEST', 'options.postgresVersion must be an integer between 9 and 18.');
    }
    options.postgresVersion = pg;
  }
  if (raw.tableSizeHint !== undefined) {
    if (!SIZES.includes(raw.tableSizeHint as TableSizeHint)) {
      throw new ApiError(400, 'BAD_REQUEST', 'options.tableSizeHint must be small, medium, large or huge.');
    }
    options.tableSizeHint = raw.tableSizeHint as TableSizeHint;
  }
  if (raw.includeInfo !== undefined) {
    if (typeof raw.includeInfo !== 'boolean') {
      throw new ApiError(400, 'BAD_REQUEST', 'options.includeInfo must be a boolean.');
    }
    options.includeInfo = raw.includeInfo;
  }
  if (raw.policy !== undefined) {
    if (!isRecord(raw.policy)) throw new ApiError(400, 'BAD_REQUEST', 'options.policy must be an object.');
    const policy: PolicyConfig = {};
    if (raw.policy.failOn !== undefined) {
      const failOn = raw.policy.failOn;
      if (failOn !== 'never' && !SEVERITIES.includes(failOn as Severity)) {
        throw new ApiError(400, 'BAD_REQUEST', 'options.policy.failOn must be a severity or never.');
      }
      policy.failOn = failOn as Severity | 'never';
    }
    if (raw.policy.rules !== undefined) {
      if (!isRecord(raw.policy.rules)) {
        throw new ApiError(400, 'BAD_REQUEST', 'options.policy.rules must be an object.');
      }
      const entries = Object.entries(raw.policy.rules);
      if (entries.length > 50) throw new ApiError(400, 'BAD_REQUEST', 'Too many policy overrides.');
      policy.rules = {};
      for (const [ruleId, action] of entries) {
        if (!RULE_BY_ID.has(ruleId)) throw new ApiError(400, 'BAD_REQUEST', `Unknown rule: ${ruleId}.`);
        if (action !== 'off' && action !== 'warn' && action !== 'error') {
          throw new ApiError(400, 'BAD_REQUEST', `Invalid action for ${ruleId}: use off, warn or error.`);
        }
        policy.rules[ruleId] = action;
      }
    }
    options.policy = policy;
  }
  return options;
}

function rateHeaders(limit: number, used: number): Record<string, string> {
  return {
    'x-ratelimit-limit': String(limit),
    'x-ratelimit-remaining': String(Math.max(0, limit - used)),
    'x-ratelimit-reset': String(Math.floor(quotaResetAt().getTime() / 1000)),
  };
}

/**
 * POST /api/scan
 * Authenticated, quota-limited analysis. Customer SQL is never persisted.
 */
export async function handleScan(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['POST']);
  const license = await authenticate(request, env);
  const body = await readJson(request, BODY_LIMIT);
  if (!isRecord(body)) throw new ApiError(400, 'BAD_REQUEST', 'Body must be a JSON object.');
  if (typeof body.sql !== 'string' || body.sql.trim().length === 0) {
    throw new ApiError(400, 'BAD_REQUEST', 'sql must be a non-empty string.');
  }
  if (new TextEncoder().encode(body.sql).length > MAX_SQL_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `sql must be at most ${MAX_SQL_BYTES} bytes.`);
  }
  const options = parseOptions(body.options);
  const limit = PLAN_LIMITS[license.plan];
  const used = await readUsage(env.LICENSES, license.id);
  if (used >= limit) {
    throw new ApiError(429, 'QUOTA_EXCEEDED', `Monthly scan limit reached (${limit}).`, rateHeaders(limit, used));
  }

  const report = analyzeSql(body.sql, options);
  const scansUsed = await incrementUsage(env.LICENSES, license.id);

  return json(
    {
      ...report,
      meta: {
        plan: license.plan,
        scansUsed,
        scansLimit: limit,
        resetsAt: quotaResetAt().toISOString(),
      },
    },
    200,
    rateHeaders(limit, scansUsed),
  );
}
