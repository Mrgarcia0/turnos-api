import 'dotenv/config';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerQueueRoutes } from './modules/queues/routes.js';
import { registerTicketRoutes } from './modules/tickets/routes.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  app.get('/health', async () => ({ status: 'ok' }));

  await registerAuthRoutes(app);
  await registerQueueRoutes(app);
  await registerTicketRoutes(app);

  return app;
}
