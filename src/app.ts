import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { env } from './config/env.js';
import { resolveRateLimit, type RateLimitOverride } from './config/rate-limit.js';
import { registerErrorHandler } from './lib/error-handler.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerQueueRoutes } from './modules/queues/routes.js';
import { registerTicketRoutes } from './modules/tickets/routes.js';
import authenticatePlugin from './plugins/authenticate.js';

export type BuildAppOptions = {
  // Lets the tests raise the limits (or lower them to exercise the 429) without
  // touching the routes. Defaults to the production values.
  rateLimit?: RateLimitOverride;
};

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const limits = resolveRateLimit(options.rateLimit);

  // trustProxy makes request.ip read the real client IP from X-Forwarded-For
  // when the API runs behind a proxy; it is off by default (see config/env.ts).
  // Fastify's type omits the numeric "number of hops" form even though its
  // runtime (proxy-addr) supports it, so we widen just this option.
  const trustProxy = env.TRUST_PROXY as FastifyServerOptions['trustProxy'];
  const app = Fastify({ logger: true, trustProxy });

  registerErrorHandler(app);

  // Helmet's default Content-Security-Policy is fine for a JSON API, but it will
  // block Swagger UI once we serve it at /docs: relax or disable the CSP for
  // that route in the Swagger step.
  await app.register(helmet);

  // Only the origins listed in CORS_ORIGIN (comma-separated) may call the API
  // from a browser.
  await app.register(cors, { origin: env.CORS_ORIGIN });

  // Coarse limit for the whole API. The sensitive routes below override it with
  // a tighter, independent limit of their own.
  await app.register(rateLimit, {
    max: limits.global.max,
    timeWindow: limits.global.timeWindow,
  });

  app.get('/health', async () => ({ status: 'ok' }));

  // Registered before the modules so `app.authenticate` and the jwt helpers are
  // already available to every route, with no dependency on registration order.
  await app.register(authenticatePlugin);

  await registerAuthRoutes(app, limits.login);
  await registerQueueRoutes(app);
  await registerTicketRoutes(app, limits.createTicket);

  return app;
}
