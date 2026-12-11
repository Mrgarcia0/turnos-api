import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { DEFAULT_RATE_LIMIT, type RateLimitRule } from '../../config/rate-limit.js';
import {
  emailAlreadyInUseResponse,
  errorResponseSchema,
  rateLimitedResponse,
  unauthorizedResponse,
  validationErrorResponse,
} from '../../lib/error-handler.js';
import { UnauthorizedError } from '../../lib/errors.js';
import {
  businessProfileSchema,
  loginBodySchema,
  loginResponseSchema,
  registerBodySchema,
} from './schemas.js';
import { authenticateBusiness, findBusinessById, registerBusiness } from './service.js';

// Login is the only route that answers 401 with a specific reason, so it gets
// its own documented example instead of the shared "Unauthorized" one.
const invalidCredentialsResponse = errorResponseSchema({
  description: 'Invalid credentials',
  code: 'UNAUTHORIZED',
  message: 'Invalid email or password',
});

export async function registerAuthRoutes(
  app: FastifyInstance,
  loginLimit: RateLimitRule = DEFAULT_RATE_LIMIT.login,
): Promise<void> {
  // Typed view of the same instance: it lets each route declare its Zod schemas
  // so Fastify validates the input and serializes the output through them.
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.post(
    '/auth/register',
    {
      schema: {
        operationId: 'registerBusiness',
        summary: 'Register a business',
        description: 'Creates a business account and returns its public profile.',
        tags: ['auth'],
        body: registerBodySchema,
        response: {
          201: businessProfileSchema.meta({ description: 'Business registered' }),
          400: validationErrorResponse('email', 'Invalid email address'),
          409: emailAlreadyInUseResponse,
        },
      },
    },
    async (request, reply) => {
      const business = await registerBusiness(request.body);

      return reply.code(201).send(business);
    },
  );

  // A tight limit here slows down password brute-force attempts.
  routes.post(
    '/auth/login',
    {
      config: { rateLimit: loginLimit },
      schema: {
        operationId: 'loginBusiness',
        summary: 'Log in',
        description: 'Exchanges email and password for a JWT access token.',
        tags: ['auth'],
        body: loginBodySchema,
        response: {
          200: loginResponseSchema.meta({ description: 'Logged in' }),
          400: validationErrorResponse(
            'password',
            'Too small: expected string to have >=1 characters',
          ),
          401: invalidCredentialsResponse,
          429: rateLimitedResponse,
        },
      },
    },
    async (request, reply) => {
      const business = await authenticateBusiness(request.body.email, request.body.password);

      // Deliberately generic: never reveals whether the email or the password was wrong.
      if (!business) {
        throw new UnauthorizedError('Invalid email or password');
      }

      const token = app.jwt.sign({ businessId: business.id }, { expiresIn: '1h' });

      return reply.send({ token, business });
    },
  );

  routes.get(
    '/auth/me',
    {
      preHandler: app.authenticate,
      schema: {
        operationId: 'getCurrentBusiness',
        summary: 'Get the authenticated business',
        description: 'Returns the profile of the business the token belongs to.',
        tags: ['auth'],
        security: [{ bearerAuth: [] }],
        response: {
          200: businessProfileSchema.meta({ description: 'Authenticated business profile' }),
          401: unauthorizedResponse,
        },
      },
    },
    async (request, reply) => {
      const business = await findBusinessById(request.user.businessId);

      if (!business) {
        throw new UnauthorizedError();
      }

      return reply.send(business);
    },
  );
}
