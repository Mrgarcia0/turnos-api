import type { FastifyInstance } from 'fastify';
import { DEFAULT_RATE_LIMIT, type RateLimitRule } from '../../config/rate-limit.js';
import { UnauthorizedError } from '../../lib/errors.js';
import { loginBodySchema, registerBodySchema } from './schemas.js';
import { authenticateBusiness, findBusinessById, registerBusiness } from './service.js';

export async function registerAuthRoutes(
  app: FastifyInstance,
  loginLimit: RateLimitRule = DEFAULT_RATE_LIMIT.login,
): Promise<void> {
  app.post('/auth/register', async (request, reply) => {
    const body = registerBodySchema.parse(request.body);
    const business = await registerBusiness(body);

    return reply.code(201).send(business);
  });

  // A tight limit here slows down password brute-force attempts.
  app.post('/auth/login', { config: { rateLimit: loginLimit } }, async (request, reply) => {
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
