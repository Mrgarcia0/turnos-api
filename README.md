# Turnos API

[![CI](https://github.com/Mrgarcia0/turnos-api/actions/workflows/ci.yml/badge.svg)](https://github.com/Mrgarcia0/turnos-api/actions/workflows/ci.yml)

A REST API that lets small businesses run a walk-in queue — register, create queues, and call the next customer — while customers take a ticket and check their position without creating an account.

## Live demo

- App: <https://turnos-web-257g.onrender.com>
- API docs: <https://turnos-api-toxt.onrender.com/docs>

Hosted on Render's free plan: the API sleeps after 15 minutes of inactivity, so the first request can take up to a minute.

## The problem

Small businesses (barbershops, clinics, repair shops) manage walk-in lines with paper or by shouting a name. That gives the customer no way to know how many people are ahead, and the staff no reliable record of who was served or missed. Turnos API replaces the paper list with a queue a customer can join from their phone in one call, and that the business can serve from a dashboard.

## Features

- **Business auth** — register and log in with email and password; access the API with a JWT (1 h expiry).
- **Queues** — create, list (with live waiting counts), rename and pause/resume. A paused queue rejects new tickets.
- **Tickets** — a customer takes the next number with a name and no account, and can check the number, status and how many people are ahead.
- **Call next** — claims the oldest waiting ticket for a business; two employees calling at once never get the same ticket.
- **Serve / absent** — a called ticket can only be completed once; a second attempt gets a `409`.
- **Hardened by default** — Argon2id passwords, per-route rate limits, `helmet`, CORS allow-list, and resource ownership checks on every protected route.
- **Documented** — an interactive OpenAPI UI at `/docs` with request/response examples and a "Authorize" dialog to try the protected routes.

## Stack

| Layer          | Technology                                                           |
| -------------- | -------------------------------------------------------------------- |
| Runtime        | Node.js 26                                                           |
| Language       | TypeScript 7 (native compiler) + TypeScript 6 API alias              |
| HTTP framework | Fastify 5.12                                                         |
| Validation     | Zod 4.6 via `fastify-type-provider-zod` 7                            |
| Database       | PostgreSQL 17                                                        |
| ORM            | Prisma 7.10 (`@prisma/adapter-pg`)                                   |
| Auth           | `@fastify/jwt` 10 · `@node-rs/argon2` 2                              |
| Security       | `@fastify/helmet` 13 · `@fastify/cors` 11 · `@fastify/rate-limit` 11 |
| Docs           | `@fastify/swagger` 9 · `@fastify/swagger-ui` 6                       |
| Testing        | Vitest 5                                                             |
| Tooling        | ESLint 10 · Prettier 3 · tsx 4                                       |

## Data model

```mermaid
erDiagram
    Business ||--o{ Queue : owns
    Queue    ||--o{ Ticket : has

    Business {
        string   id           PK "uuid v7"
        string   name
        string   email        UK
        string   passwordHash "argon2id"
        datetime createdAt
    }
    Queue {
        string   id               PK "uuid v7"
        string   businessId       FK
        string   name
        boolean  isPaused
        int      lastTicketNumber "atomic counter per queue"
        datetime createdAt
    }
    Ticket {
        string   id           PK "uuid v7"
        string   queueId      FK
        int      number       "unique per queue"
        string   customerName
        enum     status       "WAITING | CALLED | SERVED | ABSENT"
        datetime takenAt
        datetime calledAt
        datetime finishedAt
    }
```

A business owns many queues; a queue issues tickets numbered from 1. `number` is unique within its queue (`@@unique([queueId, number])`) and every ticket moves through `WAITING → CALLED → SERVED | ABSENT`.

## Technical decisions

**Atomic counter for ticket numbers.** A queue keeps `lastTicketNumber` and each ticket takes it with a single `UPDATE ... SET lastTicketNumber = lastTicketNumber + 1 RETURNING lastTicketNumber`. PostgreSQL holds a row lock for the duration of the update, so concurrent requests on the same queue are serialized and each reads back a distinct number; different queues are different rows and never block each other. This replaced an earlier "read the max number, add 1, retry on conflict" approach: under load that version needed retry loops and still produced gaps and lock contention. One `UPDATE` is both simpler and correct.

**`SELECT ... FOR UPDATE SKIP LOCKED` in call-next.** Claiming the next ticket is a single query that locks the oldest `WAITING` row until the transaction commits. `SKIP LOCKED` makes a second concurrent call skip that locked row and take the next free one instead of waiting. Two employees pressing "next" at the same time get two different tickets, each on the first try, with no retries and no duplicate calls.

**The unique constraint as a safety net.** The `number` uniqueness and the unique business email are enforced by the database, not just by application checks. Registration lets the insert fail and translates the Prisma `P2002` error into `EMAIL_ALREADY_IN_USE`, which removes the race between "does this exist?" and "create it" when two requests arrive together. The counter in SQL and the unique index together mean a duplicate can never be committed, even if the logic above them were wrong.

**Argon2id with a dummy hash.** Passwords are hashed with Argon2id (OWASP parameters: 19 MiB memory, 2 iterations, 1 lane) — the memory cost is what makes GPU/ASIC brute force expensive. On login, when the email does not exist the API still verifies the supplied password against a precomputed dummy hash, so the response takes the same time whether the account exists or not and the timing cannot be used to enumerate registered users.

**Separate rate-limit counters.** The global limit is 100 req/min per IP, but `POST /auth/login` and `POST /queues/:queueId/tickets` get a tighter 10 req/min budget under their own `groupId`. The distinct groups keep these strict counters independent: hitting the login limit does not consume the general bucket, and vice versa.

**404s that do not reveal foreign resources.** Every protected query filters by the authenticated `businessId` (`where: { id, businessId }`), so a queue or ticket that exists but belongs to another business is indistinguishable from one that does not exist — both produce the same `404`. The API never confirms the existence of resources the caller does not own.

**TypeScript 6 and 7 side by side.** TypeScript 7 compiles the project through its native `tsc` (aliased as `@typescript/native`). `typescript-eslint` still reads code through the TypeScript compiler API, which TS 7.0 does not ship yet, so the `typescript` name is aliased to `@typescript/typescript6`. The alias is documented in `package.json` and can be dropped once TypeScript 7.1 ships the API.

**`effect` override.** `@prisma/config` pins `effect@3.20.0`, which is affected by a ReDoS advisory (`GHSA-7589-6fvf-x4pw`, fixed in `>3.22.0`). The `overrides` block forces `effect@3.22.6`; it can be removed once Prisma depends on a version of `effect` greater than `3.22.0`.

## Getting started

**Requirements**

- Node.js 26 and npm 11+
- Docker (for the bundled PostgreSQL 17) or a local PostgreSQL 17 instance

**Setup**

```bash
# 1. Install dependencies
npm ci

# 2. Create your env file and fill in the values (see the table below)
cp .env.example .env           # bash
Copy-Item .env.example .env    # PowerShell

# 3. Start PostgreSQL 17 (reads the POSTGRES_* values from the .env you just created)
docker compose up -d db

# 4. Generate the Prisma client and apply the migrations
npm run db:generate
npx prisma migrate deploy

# 5. Run the API
npm run dev
```

`DATABASE_URL` must match the `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` and `POSTGRES_PORT` set in the same `.env`: `docker compose` uses those values to create the container, and the API connects to it through `DATABASE_URL`.

The API listens on `http://localhost:3000` and the interactive docs are at `http://localhost:3000/docs`.

**Environment variables**

| Variable                | Required    | Default                 | Description                                                                                                                          |
| ----------------------- | ----------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POSTGRES_USER`         | Yes         | —                       | PostgreSQL user, used by `docker compose`.                                                                                           |
| `POSTGRES_PASSWORD`     | Yes         | —                       | PostgreSQL password, used by `docker compose`.                                                                                       |
| `POSTGRES_DB`           | Yes         | —                       | Database created by `docker compose`.                                                                                                |
| `POSTGRES_PORT`         | No          | `5432`                  | Host port mapped to PostgreSQL.                                                                                                      |
| `DATABASE_URL`          | Yes         | —                       | Connection string the API queries with. On Neon, the pooled one.                                                                     |
| `DATABASE_URL_UNPOOLED` | Yes         | —                       | Direct connection string used by the Prisma CLI for migrations. On Neon, the one without `-pooler`. Locally, same as `DATABASE_URL`. |
| `TEST_DATABASE_URL`     | Yes (tests) | —                       | Separate database for the test suite; its name must end in `_test`.                                                                  |
| `JWT_SECRET`            | Yes         | —                       | JWT signing secret, at least 32 characters.                                                                                          |
| `PORT`                  | No          | `3000`                  | Port the API listens on.                                                                                                             |
| `NODE_ENV`              | No          | `development`           | `development`, `test` or `production`.                                                                                               |
| `CORS_ORIGIN`           | Prod        | `http://localhost:5173` | Comma-separated browser origins. Required when `NODE_ENV=production`.                                                                |
| `TRUST_PROXY`           | No          | off                     | Trust `X-Forwarded-For` behind a proxy. A number of hops or an IP/CIDR; not `true`.                                                  |
| `DOCS_ENABLED`          | No          | `true`                  | Serve the OpenAPI UI at `/docs`. Set to `false` to turn it off.                                                                      |

Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## Deployment

The API is deployed on [Render](https://render.com) as a **free web service** and the
database lives on [Neon](https://neon.com) as **free PostgreSQL**. [`render.yaml`](render.yaml)
is a [Blueprint](https://render.com/docs/blueprint-spec): point Render at this repository,
choose _New → Blueprint_, and the service is created with the build command, start command,
health check and environment variables described below. The interactive docs stay enabled
(`DOCS_ENABLED=true`) so the deployed API can be tried from the browser.

**One database, two connection strings.** Neon hands out two URLs for the same database, and
they have different jobs:

| Variable                | Goes through          | Used by                                      |
| ----------------------- | --------------------- | -------------------------------------------- |
| `DATABASE_URL`          | PgBouncer (`-pooler`) | The API at runtime                           |
| `DATABASE_URL_UNPOOLED` | Direct connection     | The Prisma CLI inside the build (migrations) |

The API queries the pooled URL because a connection pooler recycles server connections across
short-lived sessions, which is what a web process wants. Migrations go straight to the
database instead: `prisma migrate deploy` needs one session it can keep open (that is how it
takes the advisory lock that serializes concurrent migrations and how it runs multi-statement
DDL), while PgBouncer in _transaction mode_ only guarantees a server connection for the length
of a transaction. A migration through the pooler can leave that lock held and make the next
deploy die on a timeout (`P1002`). Missing the direct URL fails the build with
`Cannot resolve environment variable: DATABASE_URL_UNPOOLED`.

Prisma 7 removed `datasource.directUrl`, so there is no second URL in `schema.prisma`: the
Prisma CLI uses `datasource.url` from [`prisma.config.ts`](prisma.config.ts), which is where
the direct URL is wired in. Both Neon strings must keep `?sslmode=require`.

**Migrations run on every deploy.** Free services have no _pre-deploy command_ — that option
only exists on paid plans — so `prisma migrate deploy` is chained at the end of the build
command, which runs on every deploy:

```bash
npm ci --include=dev && npm run db:generate && npm run build && npx prisma migrate deploy
```

- `npm ci --include=dev` — see _devDependencies_ below.
- `npm run db:generate` — the Prisma client is generated into `src/generated/prisma` and is
  git-ignored, so `tsc` cannot compile `src/` until it exists.
- `npm run build` — type-check and emit `dist/`.
- `npx prisma migrate deploy` — applies the pending migrations. It never resets data and is
  idempotent, so a redeploy with nothing pending is a no-op. It runs after the compile step so
  a broken build cannot touch the database, and the service starts only once it succeeds;
  Render keeps the previous version serving if the build fails.

**Node 26.** `engines.node` in `package.json` is `>=26 <27`, and `render.yaml` also sets
`NODE_VERSION=26`. The upper bound matters: Render resolves a range to its latest matching
release, so an open range such as `>=26` would silently move the service to the next major
version once it ships. `NODE_VERSION` takes precedence over `engines`, and is what actually
pins the runtime.

**The build needs devDependencies.** Render applies the environment variables of the service
during the build too, so `NODE_ENV=production` reaches `npm ci`, which reads it as "skip
devDependencies" — and TypeScript (the compiler), the Prisma CLI and `tsx` all live there.
`--include=dev` installs them anyway. Without it the build fails on a missing `tsc`.

**Health check and proxy.** Render polls `GET /health` (which answers `{"status":"ok"}`) until
it returns `200` before routing traffic to a new instance. `TRUST_PROXY=1` makes Fastify read
the client IP from `X-Forwarded-For`; Render terminates TLS in front of the service, so
without it every request looks like it comes from the same address and the per-IP rate limits
would throttle all users together. `'true'` is rejected by the config on purpose, because
trusting every proxy would let a client spoof that header.

**Free plan caveats.** A free web service spins down after 15 minutes without inbound traffic,
and the next request has to wait for it to boot again — around a minute, sometimes more. The
first request after an idle period may look like a timeout; reload it. Each workspace gets 750
instance-hours of free service per month, which covers a single always-on service, so this API
only consumes hours while it is awake.

**Deploy steps**

1. Create a Neon project and copy both connection strings (pooled and direct).
2. In Render: _New → Blueprint_, pick this repository; Render reads `render.yaml`. Give it a
   region close to the Neon project.
3. Render asks for the values marked `sync: false` (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`,
   `CORS_ORIGIN`). `JWT_SECRET` is generated by Render, not by you.
4. Trigger the deploy. The build applies the migrations, and the service comes up when
   `/health` answers.
5. Set `CORS_ORIGIN` to the deployed frontend origin, e.g. `https://turnos-web.vercel.app`.

## Scripts

| Script                    | What it does                                             |
| ------------------------- | -------------------------------------------------------- |
| `npm run dev`             | Start the API in watch mode.                             |
| `npm run build`           | Compile to `dist/` with `tsc`.                           |
| `npm start`               | Run the compiled server (`dist/server.js`).              |
| `npm run typecheck`       | Type-check without emitting.                             |
| `npm run lint`            | Run ESLint.                                              |
| `npm run format`          | Format with Prettier.                                    |
| `npm test`                | Run the Vitest suite once.                               |
| `npm run test:watch`      | Run Vitest in watch mode.                                |
| `npm run db:generate`     | Generate the Prisma client.                              |
| `npm run db:test:prepare` | Create the test database and apply the migrations to it. |

## Trying it out

Open `http://localhost:3000/docs`. Register with `POST /auth/register` or log in with `POST /auth/login`, paste the returned token into the **Authorize** dialog, and the protected routes become callable from the browser. The public routes (taking a ticket, checking a ticket) need no token.

Full flow from the command line:

```bash
# 1. Register a business
curl -s -X POST http://localhost:3000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"Barberia Ana","email":"ana@example.com","password":"super-secret"}'

# 2. Log in and keep the token
TOKEN=$(curl -s -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"ana@example.com","password":"super-secret"}' | jq -r .token)

# 3. Create a queue
QUEUE_ID=$(curl -s -X POST http://localhost:3000/queues \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Counter"}' | jq -r .id)

# 4. A customer takes a ticket (no account required)
curl -s -X POST http://localhost:3000/queues/$QUEUE_ID/tickets \
  -H 'Content-Type: application/json' -d '{"customerName":"Ana"}'
# -> {"id":"...","number":1,"status":"WAITING","position":0}

# 5. The business calls the next customer
curl -s -X POST http://localhost:3000/queues/$QUEUE_ID/call-next \
  -H "Authorization: Bearer $TOKEN"

# 6. ...and marks the ticket as served
curl -s -X PATCH http://localhost:3000/tickets/<ticketId>/serve \
  -H "Authorization: Bearer $TOKEN"

# 7. Or, instead of serving it, marks the called ticket as absent
curl -s -X PATCH http://localhost:3000/tickets/<ticketId>/absent \
  -H "Authorization: Bearer $TOKEN"
```

## Project structure

```
src/
  app.ts             # builds the Fastify instance (plugins, routes, docs)
  server.ts          # entry point: buildApp() + listen()
  config/            # env parsing (Zod) and rate-limit rules
  lib/               # cross-cutting code: errors, Prisma client, error handler
  modules/           # one folder per domain, each with routes + schemas + service
    auth/
    queues/
    tickets/
  plugins/           # Fastify plugins (JWT authentication)
  generated/prisma/  # Prisma client (generated, git-ignored)
prisma/
  schema.prisma      # data model
  migrations/        # SQL migrations
scripts/             # prepare-test-db.ts
test/                # Vitest suites and helpers
```

Each module separates concerns: `schemas.ts` declares the Zod schemas used for validation, serialization and docs; `routes.ts` wires the routes and their responses; `service.ts` holds the database logic.

## Roadmap

- **Refresh tokens** — short-lived access tokens plus a rotating refresh token, so sessions survive the 1 h expiry.
- **Real-time updates** — WebSockets so a customer's position updates live instead of polling.
- **Wait-time estimation** — average service time per queue to estimate how long a ticket will take.
- **Frontend with QR** — a small app where each queue shows a QR code that opens the "take a ticket" page directly.

## Related

- [turnos-web](https://github.com/Mrgarcia0/turnos-web) — the frontend for this API. In development.

## License

[MIT](LICENSE) © Mrgarcia0
