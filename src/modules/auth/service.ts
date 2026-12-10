import { Algorithm, hash, verify, type Options } from '@node-rs/argon2';
import { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';

// Argon2id parameters recommended by OWASP: 19 MiB of memory, 2 iterations, 1 lane.
// The memory cost is what makes GPU/ASIC brute force expensive.
const ARGON2_OPTIONS: Options = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

// Digest checked against when the email does not exist, so login takes the same
// time whether the account exists or not. Computed once and reused.
let dummyPasswordHash: Promise<string> | undefined;

function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= hash('timing-equalization-dummy-password', ARGON2_OPTIONS);
  return dummyPasswordHash;
}

export class EmailAlreadyInUseError extends Error {
  constructor() {
    super('Email is already registered');
    this.name = 'EmailAlreadyInUseError';
  }
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password);
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error(
      'JWT_SECRET is not set. Add it to your .env file before starting the app.',
    );
  }

  return secret;
}

export type RegisterBusinessInput = {
  name: string;
  email: string;
  password: string;
};

export type BusinessProfile = {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
};

// `select` keeps passwordHash out of every response, by construction.
const businessProfileSelect = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
} as const;

export async function registerBusiness(input: RegisterBusinessInput): Promise<BusinessProfile> {
  const passwordHash = await hashPassword(input.password);

  try {
    return await prisma.business.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
      },
      select: businessProfileSelect,
    });
  } catch (error) {
    // The database is the authority on uniqueness: letting the insert fail avoids a
    // race between "does it exist?" and "create it" when two requests arrive together.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new EmailAlreadyInUseError();
    }

    throw error;
  }
}

export async function authenticateBusiness(
  email: string,
  password: string,
): Promise<BusinessProfile | null> {
  const business = await prisma.business.findUnique({ where: { email } });

  if (!business) {
    // Burn the same CPU time as a real check so the response time does not reveal
    // which emails are registered.
    await verifyPassword(await getDummyPasswordHash(), password);
    return null;
  }

  const isPasswordValid = await verifyPassword(business.passwordHash, password);

  if (!isPasswordValid) {
    return null;
  }

  return {
    id: business.id,
    name: business.name,
    email: business.email,
    createdAt: business.createdAt,
  };
}

export function findBusinessById(id: string): Promise<BusinessProfile | null> {
  return prisma.business.findUnique({
    where: { id },
    select: businessProfileSelect,
  });
}
