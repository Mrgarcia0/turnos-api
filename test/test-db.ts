import { config } from 'dotenv';

// Loaded here so both the vitest setup file and the test-database script read
// the environment in exactly the same way.
config();

export type TestDatabase = {
  url: string;
  name: string;
};

// Single guard shared by every tool that touches the test database: it refuses
// to continue unless TEST_DATABASE_URL points at a database whose name ends with
// "_test", so the development database is never used by accident.
export function resolveTestDatabase(): TestDatabase {
  const url = process.env.TEST_DATABASE_URL;

  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  }

  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));

  if (!name.endsWith('_test')) {
    throw new Error(`Refusing to use "${url}": the test database name must end with "_test".`);
  }

  return { url, name };
}
