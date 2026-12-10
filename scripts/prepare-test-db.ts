import 'dotenv/config';
import { execSync } from 'node:child_process';
import { Client } from 'pg';

// Creates the test database (if missing) and applies the Prisma migrations to it.
// It never touches the development database: it only reads TEST_DATABASE_URL.

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
}

const databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\//, ''));

if (!databaseName) {
  throw new Error(`Could not read a database name from TEST_DATABASE_URL: ${testDatabaseUrl}`);
}

if (!databaseName.endsWith('_test')) {
  throw new Error(
    `Refusing to prepare "${databaseName}": the test database name must end with "_test".`,
  );
}

// PostgreSQL cannot create a database from a connection to itself, so we connect
// to the always-present "postgres" maintenance database to run CREATE DATABASE.
const adminUrl = new URL(testDatabaseUrl);
adminUrl.pathname = '/postgres';

const admin = new Client({ connectionString: adminUrl.toString() });

try {
  await admin.connect();

  try {
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    console.log(`Created database "${databaseName}".`);
  } catch (error) {
    // 42P04 = duplicate_database. Running the script twice is fine.
    if ((error as { code?: string }).code === '42P04') {
      console.log(`Database "${databaseName}" already exists, skipping creation.`);
    } else {
      throw error;
    }
  }
} finally {
  await admin.end();
}

// prisma.config.ts reads DATABASE_URL from the environment, so we override it here
// to point the migrations at the test database instead of the development one.
console.log(`Applying migrations to "${databaseName}"...`);
execSync('npx prisma migrate deploy', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: testDatabaseUrl },
});

console.log('Test database is ready.');
