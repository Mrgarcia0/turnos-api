// A single rate-limit rule: at most `max` requests per `timeWindow` (in ms),
// counted per client IP. `groupId` keeps a route's counter separate from the
// others, so the strict limits do not share the general bucket (see app.ts).
export type RateLimitRule = {
  max: number;
  timeWindow: number;
  groupId?: string;
};

export type RateLimitConfig = {
  global: RateLimitRule;
  createTicket: RateLimitRule;
  login: RateLimitRule;
  publicQueue: RateLimitRule;
};

// Callers (mainly the tests) may override any rule, in whole or in part.
export type RateLimitOverride = Partial<{
  global: Partial<RateLimitRule>;
  createTicket: Partial<RateLimitRule>;
  login: Partial<RateLimitRule>;
  publicQueue: Partial<RateLimitRule>;
}>;

const ONE_MINUTE = 60_000;

// Production limits. The two sensitive routes (taking a ticket and logging in)
// get a tighter budget than the rest of the API; the distinct `groupId`s keep
// their counters independent from the general one.
export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  global: { max: 100, timeWindow: ONE_MINUTE },
  createTicket: { max: 10, timeWindow: ONE_MINUTE, groupId: 'create-ticket' },
  login: { max: 10, timeWindow: ONE_MINUTE, groupId: 'login' },
  // The customer page polls this read-only route every 5 s (12 req/min), so the
  // budget allows ten such pages per IP before it throttles. Its own `groupId`
  // keeps that traffic from eating the general limit.
  publicQueue: { max: 120, timeWindow: ONE_MINUTE, groupId: 'public-queue' },
};

// Merges caller overrides with the defaults, rule by rule.
export function resolveRateLimit(overrides?: RateLimitOverride): RateLimitConfig {
  return {
    global: { ...DEFAULT_RATE_LIMIT.global, ...overrides?.global },
    createTicket: { ...DEFAULT_RATE_LIMIT.createTicket, ...overrides?.createTicket },
    login: { ...DEFAULT_RATE_LIMIT.login, ...overrides?.login },
    publicQueue: { ...DEFAULT_RATE_LIMIT.publicQueue, ...overrides?.publicQueue },
  };
}
