import { resolveTestDatabase } from './test-db.js';

// Runs before any test file is imported, so the app and Prisma pick up the test
// database instead of the development one.
const { url } = resolveTestDatabase();

// dotenv does not overwrite variables that are already set, so this value wins
// over DATABASE_URL from .env.
process.env.DATABASE_URL = url;
