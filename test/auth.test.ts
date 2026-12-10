import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';

const VALID_PASSWORD = 'correct-horse-battery';

type JwtPayload = {
  businessId: string;
  iat: number;
  exp: number;
};

function decodeJwtPayload(token: string): JwtPayload {
  const [, payload] = token.split('.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

describe('auth module', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  // Start every test from an empty database.
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "businesses", "queues", "tickets" RESTART IDENTITY CASCADE',
    );
  });

  describe('POST /auth/register', () => {
    it('creates the business and stores the email lowercased', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { name: 'Barberia Ana', email: '  Ana@Mail.com  ', password: VALID_PASSWORD },
      });

      expect(response.statusCode).toBe(201);

      const body = response.json();
      expect(body.email).toBe('ana@mail.com');
      expect(body).not.toHaveProperty('passwordHash');

      const stored = await prisma.business.findUnique({ where: { email: 'ana@mail.com' } });
      expect(stored?.email).toBe('ana@mail.com');
    });

    it('returns 409 when the email is already registered', async () => {
      const payload = { name: 'Ana', email: 'ana@mail.com', password: VALID_PASSWORD };

      await app.inject({ method: 'POST', url: '/auth/register', payload });
      const response = await app.inject({ method: 'POST', url: '/auth/register', payload });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: { code: 'EMAIL_ALREADY_IN_USE', message: 'Email is already registered' },
      });
    });

    it('returns 400 for an invalid email', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { name: 'Ana', email: 'not-an-email', password: VALID_PASSWORD },
      });

      expect(response.statusCode).toBe(400);

      const body = response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      // The failing field is named in the response, not buried in a log.
      expect(body.error.details).toContainEqual(
        expect.objectContaining({ path: 'email' }),
      );
    });

    it('returns 400 for a password that is too short', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { name: 'Ana', email: 'ana@mail.com', password: 'short' },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('POST /auth/login', () => {
    beforeEach(async () => {
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { name: 'Ana', email: 'ana@mail.com', password: VALID_PASSWORD },
      });
    });

    it('returns 200 with a token whose payload expires in 1 hour', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'ana@mail.com', password: VALID_PASSWORD },
      });

      expect(response.statusCode).toBe(200);

      const body = response.json();
      expect(typeof body.token).toBe('string');
      expect(body).not.toHaveProperty('passwordHash');

      const payload = decodeJwtPayload(body.token);
      expect(payload.exp - payload.iat).toBe(60 * 60);
    });

    it('returns 401 for a wrong password', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'ana@mail.com', password: 'wrong-password' },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' },
      });
    });

    it('returns 401 for an unknown email, with the same message as a wrong password', async () => {
      const wrongPassword = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'ana@mail.com', password: 'wrong-password' },
      });
      const unknownEmail = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'nobody@mail.com', password: VALID_PASSWORD },
      });

      expect(unknownEmail.statusCode).toBe(401);
      expect(unknownEmail.json()).toEqual(wrongPassword.json());
    });
  });

  describe('GET /auth/me', () => {
    let token: string;

    beforeEach(async () => {
      await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { name: 'Ana', email: 'ana@mail.com', password: VALID_PASSWORD },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { email: 'ana@mail.com', password: VALID_PASSWORD },
      });

      token = response.json().token;
    });

    it('returns 401 without a token', async () => {
      const response = await app.inject({ method: 'GET', url: '/auth/me' });

      expect(response.statusCode).toBe(401);
    });

    it('returns 401 with an invalid token', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { authorization: 'Bearer not-a-real-token' },
      });

      expect(response.statusCode).toBe(401);
    });

    it('returns 401 with an expired token', async () => {
      const expiredToken = app.jwt.sign({ businessId: 'any-id' }, { expiresIn: '-1s' });

      const response = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { authorization: `Bearer ${expiredToken}` },
      });

      expect(response.statusCode).toBe(401);
    });

    it('returns 200 with a valid token', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(200);

      const body = response.json();
      expect(body.email).toBe('ana@mail.com');
      expect(body).not.toHaveProperty('passwordHash');
    });
  });
});
