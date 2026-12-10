import fastifyJwt from '@fastify/jwt';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../config/env.js';
import { UnauthorizedError } from '../lib/errors.js';

// Shape of the JWT: available as `request.user` once the token is verified.
declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { businessId: string };
    user: { businessId: string };
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

// Wrapped in fastify-plugin so encapsulation is skipped: `app.jwt`,
// `request.jwtVerify` and `app.authenticate` are added to the root scope and are
// therefore visible to every route regardless of registration order.
export default fp(async function authenticatePlugin(app: FastifyInstance): Promise<void> {
  // Validated at startup by src/config/env.ts, so a missing JWT_SECRET never
  // reaches this point.
  await app.register(fastifyJwt, { secret: env.JWT_SECRET });

  // Reusable guard: use it as `{ preHandler: app.authenticate }` on any route.
  // On success it leaves the decoded businessId in `request.user.businessId`.
  app.decorate('authenticate', async function authenticate(request) {
    try {
      await request.jwtVerify();
    } catch {
      throw new UnauthorizedError();
    }
  });
});
