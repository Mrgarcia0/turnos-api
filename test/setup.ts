import { config } from 'dotenv';

// Runs before any test file is imported, so the app and Prisma pick up the test
// database instead of the development one.

config();

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
}

// Safety rail: never let the suite run against the development database.
if (!new URL(testDatabaseUrl).pathname.endsWith('_test')) {
  throw new Error(
    `Refusing to run tests against "${testDatabaseUrl}": the database name must end with "_test".`,
  );
}

// dotenv does not overwrite variables that are already set, so this value wins
// over DATABASE_URL from .env.
process.env.DATABASE_URL = testDatabaseUrl;
