import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { loginBodySchema, registerBodySchema } from './schemas.js';
import {
  EmailAlreadyInUseError,
  authenticateBusiness,
  findBusinessById,
  getJwtSecret,
  registerBusiness,
} from './service.js';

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
  // Fails fast at startup if JWT_SECRET is missing.
  await app.register(fastifyJwt, { secret: getJwtSecret() });

  // Reusable guard: use it as `{ preHandler: app.authenticate }` on any route.
  // On success it leaves the decoded businessId in `request.user.businessId`.
  app.decorate('authenticate', async function authenticate(request, reply) {
    try {
      await request.jwtVerify();
    } catch {
      await reply.code(401).send({ message: 'Unauthorized' });
    }
  });

  app.post('/auth/register', async (request, reply) => {
    const body = registerBodySchema.safeParse(request.body);

    if (!body.success) {
      return reply.code(400).send({ message: 'Invalid request body', issues: body.error.issues });
    }

    try {
      const business = await registerBusiness(body.data);
      return reply.code(201).send(business);
    } catch (error) {
      if (error instanceof EmailAlreadyInUseError) {
        return reply.code(409).send({ message: error.message });
      }

      throw error;
    }
  });

  app.post('/auth/login', async (request, reply) => {
    const body = loginBodySchema.safeParse(request.body);

    if (!body.success) {
      return reply.code(400).send({ message: 'Invalid request body', issues: body.error.issues });
    }

    const business = await authenticateBusiness(body.data.email, body.data.password);

    // Deliberately generic: never reveals whether the email or the password was wrong.
    if (!business) {
      return reply.code(401).send({ message: 'Invalid email or password' });
    }

    const token = app.jwt.sign({ businessId: business.id }, { expiresIn: '1h' });

    return reply.send({ token, business });
  });

  app.get('/auth/me', { preHandler: app.authenticate }, async (request, reply) => {
    const business = await findBusinessById(request.user.businessId);

    if (!business) {
      return reply.code(401).send({ message: 'Unauthorized' });
    }

    return reply.send(business);
  });
}
