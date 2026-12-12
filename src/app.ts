import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { env } from './config/env.js';
import { resolveRateLimit, type RateLimitOverride } from './config/rate-limit.js';
import { registerErrorHandler } from './lib/error-handler.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerQueueRoutes } from './modules/queues/routes.js';
import { registerTicketRoutes } from './modules/tickets/routes.js';
import authenticatePlugin from './plugins/authenticate.js';

// Mirrors the version in package.json. Kept as a constant because the build is a
// plain `tsc` run (no bundler), so importing package.json would need extra
// compiler flags just to read one string.
const API_VERSION = '1.0.0';

// Documented shape of the health response: it exists so the 200 gets a real
// description in the docs instead of the generic "Default Response".
const healthResponseSchema = z.object({
  status: z.string().meta({ description: 'Always "ok" while the service is up', examples: ['ok'] }),
});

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

  // Zod is the single source of truth for validation and serialization: each
  // route declares its params, body and responses as Zod schemas, and these two
  // compilers turn them into the validator and serializer Fastify runs. Setting
  // them on the root instance is what makes the modules' `withTypeProvider`
  // work, so a bad request is rejected before the handler and a response is
  // trimmed to exactly the declared fields.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerErrorHandler(app);

  // Helmet's default Content-Security-Policy is right for a JSON API, but
  // Swagger UI is an HTML page that relies on inline scripts and styles, so the
  // strict policy would leave it blank. Instead of weakening the policy for the
  // whole API, we mark only the /docs routes with a route-scoped helmet config;
  // everything else keeps the strict default. This hook must be added before
  // helmet's own onRoute hook (below) so the flag is picked up.
  if (env.DOCS_ENABLED) {
    app.addHook('onRoute', (routeOptions) => {
      if (routeOptions.url.startsWith('/docs')) {
        routeOptions.helmet = { contentSecurityPolicy: false };
      }
    });
  }

  await app.register(helmet);

  // Only the origins listed in CORS_ORIGIN (comma-separated) may call the API
  // from a browser. `methods` and `allowedHeaders` are set explicitly because
  // the defaults (`GET, HEAD, POST` and no request headers) reject the API's
  // real verbs: a browser preflight for PATCH /queues/:id came back without
  // PATCH, so the request was blocked before it left the page.
  await app.register(cors, {
    origin: env.CORS_ORIGIN,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  // Coarse limit for the whole API. The sensitive routes below override it with
  // a tighter, independent limit of their own.
  await app.register(rateLimit, {
    max: limits.global.max,
    timeWindow: limits.global.timeWindow,
  });

  // Registered before the routes so its onRoute hook records every one of them
  // and the JSON Schema produced by the Zod transform ends up in the document.
  if (env.DOCS_ENABLED) {
    await app.register(swagger, {
      openapi: {
        openapi: '3.0.3',
        info: {
          title: 'Turnos API',
          description:
            'REST API for small businesses to manage their customer queues. A business registers and creates queues; customers take a ticket without an account and check how many are ahead; the business calls the next customer and marks them served or absent.',
          version: API_VERSION,
        },
        tags: [
          { name: 'auth', description: 'Register a business, log in and read its profile.' },
          { name: 'queues', description: 'Create and manage the queues of a business.' },
          {
            name: 'tickets',
            description: 'Take a ticket, check the queue and call or complete a ticket.',
          },
          { name: 'system', description: 'Service status endpoints.' },
        ],
        components: {
          securitySchemes: {
            // Lets you paste a token from /auth/login and call the protected
            // routes straight from the Swagger UI.
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT',
              description: 'JWT obtained from POST /auth/login.',
            },
          },
        },
      },
      // The Zod transform rewrites each route's Zod schemas into the JSON Schema
      // @fastify/swagger documents.
      transform: jsonSchemaTransform,
      transformObject: jsonSchemaTransformObject,
    });
  }

  // Tagged "system" so it sits in its own group in the docs instead of the
  // generic "default" one. The typed provider is used only so the Zod response
  // schema below is accepted and serialized.
  app.withTypeProvider<ZodTypeProvider>().get(
    '/health',
    {
      schema: {
        operationId: 'healthCheck',
        summary: 'Health check',
        description: 'Returns 200 when the API is up. Meant for uptime checks.',
        tags: ['system'],
        response: {
          200: healthResponseSchema.meta({ description: 'Service is healthy' }),
        },
      },
    },
    async () => ({ status: 'ok' }),
  );

  // Registered before the modules so `app.authenticate` and the jwt helpers are
  // already available to every route, with no dependency on registration order.
  await app.register(authenticatePlugin);

  await registerAuthRoutes(app, limits.login);
  await registerQueueRoutes(app, limits.publicQueue);
  await registerTicketRoutes(app, limits.createTicket);

  // Registered last: it reads the document built from the routes above and
  // serves the interactive UI (plus /docs/json) under /docs.
  if (env.DOCS_ENABLED) {
    await app.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: true,
        // Keeps the token you paste in the "Authorize" dialog across reloads, so
        // you can log in once and try the protected routes.
        persistAuthorization: true,
      },
    });
  }

  return app;
}
