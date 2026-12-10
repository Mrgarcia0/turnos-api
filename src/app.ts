import Fastify, { type FastifyInstance } from 'fastify';
import { registerErrorHandler } from './lib/error-handler.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerQueueRoutes } from './modules/queues/routes.js';
import { registerTicketRoutes } from './modules/tickets/routes.js';
import authenticatePlugin from './plugins/authenticate.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  registerErrorHandler(app);

  app.get('/health', async () => ({ status: 'ok' }));

  // Registered before the modules so `app.authenticate` and the jwt helpers are
  // already available to every route, with no dependency on registration order.
  await app.register(authenticatePlugin);

  await registerAuthRoutes(app);
  await registerQueueRoutes(app);
  await registerTicketRoutes(app);

  return app;
}
