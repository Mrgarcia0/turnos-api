import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../lib/errors.js';
import { loginBodySchema, registerBodySchema } from './schemas.js';
import { authenticateBusiness, findBusinessById, registerBusiness } from './service.js';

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

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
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

  app.post('/auth/register', async (request, reply) => {
    const body = registerBodySchema.parse(request.body);
    const business = await registerBusiness(body);

    return reply.code(201).send(business);
  });

  app.post('/auth/login', async (request, reply) => {
    const body = loginBodySchema.parse(request.body);
    const business = await authenticateBusiness(body.email, body.password);

    // Deliberately generic: never reveals whether the email or the password was wrong.
    if (!business) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const token = app.jwt.sign({ businessId: business.id }, { expiresIn: '1h' });

    return reply.send({ token, business });
  });

  app.get('/auth/me', { preHandler: app.authenticate }, async (request, reply) => {
    const business = await findBusinessById(request.user.businessId);

    if (!business) {
      throw new UnauthorizedError();
    }

    return reply.send(business);
  });
}
