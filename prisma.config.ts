import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Every Prisma CLI command (migrate, db push, introspect) reads this file and
    // connects with this URL. Migrations must not go through a connection pooler,
    // so they use the direct URL: on Neon that is DATABASE_URL_UNPOOLED, the one
    // without "-pooler". Locally both variables point at the same database.
    url: env('DATABASE_URL_UNPOOLED'),
  },
});
