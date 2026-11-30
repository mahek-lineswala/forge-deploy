# Backend (API)

The HTTP API of ForgeDeploy. It owns accounts, projects, deployments, environment variables and the GitHub
integration. It **never builds anything itself**: it writes to MongoDB and puts a job on a queue, and the
[deployment worker](../deployment-worker/README.md) does the work.

Fastify 5 + TypeScript (ES modules), Prisma (MongoDB), BullMQ + ioredis, Zod validation, argon2id password
hashing, AES-256-GCM encryption for stored secrets.

## What it does

| Area | What the API provides |
|---|---|
| Accounts | Register, log in, refresh, log out, "who am I". Short-lived access token plus a rotating refresh token in an HTTP-only cookie |
| Projects | Create, list, read, update and delete projects. Includes the custom subdomain. Deleting removes **all** the project's data |
| Deployments | Create (manual deploy), list, read, read logs (cursor paging), cancel, delete |
| Environment variables | Encrypted at rest. Values are never returned |
| GitHub | OAuth connect and disconnect, list repositories, create or remove the push webhook, receive push events |
| Platform | `/api/health` (checks MongoDB and Redis), `/api/config` (public settings for the dashboard) |

## Folder structure

```text
backend/
├── Dockerfile                    production image (multi-stage, runs as the "node" user)
├── package.json                  scripts and dependencies
├── tsconfig.json                 TypeScript settings
├── .env.example                  development settings template
├── .env.production.example       production secrets template
├── prisma/
│   └── schema.prisma             the database model (see "Database model" below)
└── src/
    ├── server.ts                 process entry: connects, starts the API and the reconciler, graceful shutdown
    ├── app.ts                    builds the Fastify app: plugins, security, route registration
    ├── config/env.ts             validated environment variables (Zod)
    ├── lib/                      shared helpers: Prisma client, Redis client, encryption, AppError
    ├── plugins/auth.plugin.ts    JWT verification, the app.authenticate guard
    ├── types/fastify.d.ts        type additions for Fastify (request.user)
    └── modules/                  one folder per feature (see "API endpoints" below)
```


## How a request flows

```mermaid
flowchart LR
    C([Client]) --> H["helmet, CORS, rate limit<br/>100 requests per minute"]
    H --> A{"Needs login?"}
    A -->|yes| J["app.authenticate<br/>verify access token"]
    A -->|no| V
    J --> V["Zod validation<br/>of params, query, body"]
    V --> R["route handler"]
    R --> S["service<br/>business rules, ownership check"]
    S --> P[(MongoDB via Prisma)]
    S --> Q[(Redis queues)]
    S --> E["AppError with status code<br/>becomes the JSON error response"]
```

Conventions used in every module:

- **routes** only parse the request and call a service. **services** hold the rules. **schemas** hold Zod
  validators and the JSON schemas Fastify uses for responses and Swagger.
- Every project or deployment lookup is scoped to the logged-in owner. Someone else's project looks exactly
  like one that does not exist (404).
- Success responses look like `{ "success": true, "data": { ... } }`. Errors look like
  `{ "success": false, "message": "..." }`, with an `errors` list for validation problems.
- Response JSON schemas are strict. A field missing from a schema is dropped from the response, so new
  fields must be added to the schema too.

## Authentication

```mermaid
sequenceDiagram
    participant FE as Dashboard
    participant API as Backend
    participant DB as MongoDB
    FE->>API: POST /api/auth/login (email, password)
    API->>DB: verify argon2id hash
    API-->>FE: access token (15 min) and refresh_token cookie (7 days, HTTP-only)
    FE->>API: any request with Authorization Bearer token
    API-->>FE: 401 when the token expired
    FE->>API: POST /api/auth/refresh (cookie)
    API->>DB: look up hashed refresh token, rotate it
    API-->>FE: new access token and new cookie
```

The refresh token is stored only as a hash. The cookie is scoped to `/api/auth`, `SameSite=Lax`.

## Deployment queues

| Queue | Producer (this service) | Consumer |
|---|---|---|
| `deployments` | `modules/deployments/deployments.queue.ts` (job id = deployment id, so duplicates are impossible) | worker `src/worker.ts` |
| `maintenance` | `modules/maintenance/maintenance.queue.ts` (`remove-deployments`, `sync-alias`) | worker `src/maintenance.worker.ts` |

**Reconciler** (`deployments.reconciler.ts`): every 60 seconds it finds `QUEUED` deployments older than
60 seconds that have no queue job (crash after the database write, Redis outage) and queues them. MongoDB is
the outbox, so nothing is lost.

## Environment variables

Read through `src/config/env.ts` (validated at start-up) and, for a few, directly from `process.env`.

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | MongoDB Atlas connection string |
| `JWT_SECRET` | yes | At least 32 characters. Signs access tokens |
| `ENCRYPTION_KEY` | yes | 64 hex characters (`openssl rand -hex 32`). **Must equal the worker's key** |
| `REDIS_URL` | no | Default `redis://127.0.0.1:6379` |
| `FRONTEND_URL` | no | Allowed origin for CORS and cookies. Default `http://localhost:5173` |
| `PORT`, `HOST` | no | Default `5000`, `0.0.0.0` |
| `NODE_ENV` | no | `development`, `production` or `test` |
| `TRUST_PROXY` | no | `true` behind Nginx, so client IPs and rate limits use `X-Forwarded-For` |
| `API_DOCS_ENABLED` | no | Swagger UI at `/documentation`. Turn off on public servers |
| `DEPLOYMENT_DOMAIN` | no | Host that deployments live under, for example `shipnest.dpdns.org`. Enables the Domain settings card |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | for GitHub | OAuth app credentials |
| `GITHUB_CALLBACK_URL` | for GitHub | `https://app.<domain>/api/github/callback` |
| `GITHUB_WEBHOOK_URL` | for auto-deploy | `https://app.<domain>/api/github/webhook`, a public address GitHub can reach |

In production most of these are set by `infra/docker-compose.*.yml`. Only secrets live in `.env.production`.

## Commands

```bash
npm install
npm run db:generate      # prisma generate (after install and after schema changes)
npm run db:push          # apply the schema and indexes to MongoDB
npm run dev              # tsx watch src/server.ts, port 5000
npm run build            # tsc, output in dist/
npm start                # node dist/server.js
npx tsc --noEmit         # typecheck (what CI runs)
```

Swagger UI: `http://localhost:5000/documentation` while `API_DOCS_ENABLED=true`.

## Security notes

- Passwords: argon2id. Login runs a dummy hash for unknown emails, so timing does not reveal accounts.
- Secrets at rest (GitHub tokens, environment variable values, webhook secrets): AES-256-GCM.
- Webhooks: the payload's HMAC-SHA256 signature is verified with a constant-time comparison. Deliveries are
  de-duplicated by GitHub's delivery id. Only pushes to the project's configured branch on its repository create a deployment.
- OAuth `state` values are stored only as hashes, are single-use, and expire.
- Helmet headers, CORS limited to `FRONTEND_URL`, global rate limit.

## Docker

`Dockerfile`: stage 1 installs, runs `prisma generate`, compiles TypeScript and prunes dev dependencies;
stage 2 copies only what is needed and runs as the unprivileged `node` user on port 5000. Production
Compose files build it from here.

---

## Source code guide

Application code. Features live in `modules/` (every endpoint is listed under "API endpoints" below). Everything else is shared plumbing.

```text
src/
├── server.ts          entry point
├── app.ts             builds the Fastify instance
├── config/env.ts      validated settings
├── lib/               shared helpers
├── plugins/           Fastify plugins
├── types/             type declarations
└── modules/           features: auth, projects, deployments, ...
```

### Files

#### `server.ts`
Process entry. In order: connect Prisma, ping Redis, wait for both BullMQ queues, start Fastify, start the
**reconciler** timer, and register `SIGINT` and `SIGTERM` handlers that stop the timer, close the app (which
closes the queues and Redis) and disconnect Prisma. A failure during start-up cleans up and exits with an error.

#### `app.ts`
`buildApp()` creates the Fastify instance and registers, in this order: raw-body support (webhooks need the
exact bytes for signature checks), Swagger and Swagger UI (when enabled), helmet, CORS (only `FRONTEND_URL`,
with credentials), cookies, the rate limiter (100 requests per minute), the auth plugin, and then every
module's routes under `/api`. It also owns the **error handler**: `AppError` becomes
`{ success: false, message }` with its status code, a Zod validation error becomes a 400 with an `errors` list
(`path` and `message`), and anything unexpected becomes a generic 500 so internals never leak.

#### `config/env.ts`
A Zod schema over `process.env`. The process exits at start-up with a clear message if a required value is
missing or malformed, instead of failing later in a request.

### Folders

#### `lib/`

| File | Purpose |
|---|---|
| `prisma.ts` | The single `PrismaClient` instance |
| `redis.ts` | The ioredis connection BullMQ uses (`maxRetriesPerRequest: null` as BullMQ requires) |
| `encryption.ts` | `encrypt` and `decrypt` with AES-256-GCM, using `ENCRYPTION_KEY`. Stored as `v1:<iv>:<authTag>:<ciphertext>` (hex). The worker's `src/lib/encryption.ts` reads the same format |
| `app-error.ts` | `AppError(statusCode, message)`. Throw it anywhere; the error handler turns it into the JSON response |

#### `plugins/`

`auth.plugin.ts` registers `@fastify/jwt` and `@fastify/cookie` and adds `app.authenticate`, a guard routes
use as `preHandler` (or as an `onRequest` hook for a whole module). After it runs, `request.user.sub` is the
logged-in user's id.

#### `types/`

`fastify.d.ts` teaches TypeScript about `app.authenticate` and the shape of `request.user`.

#### `modules/`

One folder per feature. Every endpoint is listed in the next section.

---

## API endpoints

One folder per feature. Each module follows the same pattern:

| File | Role |
|---|---|
| `<name>.routes.ts` | Registers the endpoints. Parses input, calls the service, shapes the reply. No business rules |
| `<name>.service.ts` | The rules: ownership checks, database access, queue calls |
| `<name>.schema.ts` | Zod validators (runtime) and JSON schemas (response filtering and Swagger) |

All routes are mounted under `/api`. "Auth" means a valid `Authorization: Bearer <access token>`.

### `auth/`

Accounts and sessions. Passwords use argon2id. Access tokens last 15 minutes. The refresh token is a random
value stored only as a hash and rotated on every refresh, sent as the `refresh_token` HTTP-only cookie on path `/api/auth`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | no | Create an account |
| POST | `/api/auth/login` | no | Log in, receive an access token and the cookie |
| POST | `/api/auth/refresh` | cookie | Rotate the refresh session, issue a new access token |
| POST | `/api/auth/logout` | cookie | Revoke the session, clear the cookie |
| GET | `/api/auth/me` | yes | The current user |

### `projects/`

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/projects` | List the user's projects (up to 100) |
| POST | `/api/projects` | Create a project |
| GET | `/api/projects/:id` | One project |
| PATCH | `/api/projects/:id` | Update settings. `subdomain` sets or (`null`) removes the custom name |
| DELETE | `/api/projects/:id` | Delete the project **and all its data** |

`subdomain.ts` holds the naming rules (3 to 40 characters, lowercase letters, digits, single hyphens; reserved
and id-lookalike names refused). A name already used by another project returns 409.

**Deleting a project** (in `projects.service.ts`): removes the GitHub webhook (best effort), drops queued jobs,
marks running deployments `CANCELLED`, deletes logs, deployments, environment variables, webhook records, the
subdomain and the project in one transaction, then queues the worker cleanup (containers, images, routes, files).

### `deployments/`

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects/:projectId/deployments` | Start a deployment. One at a time per project (409 otherwise) |
| GET | `/api/projects/:projectId/deployments` | List (newest first, up to 100) |
| GET | `/api/deployments/:id` | One deployment |
| GET | `/api/deployments/:id/logs?after=<cursor>&limit=` | Log lines with cursor paging. `finished` is true when the deployment is done and the page is not full |
| POST | `/api/deployments/:id/cancel` | Cancel a queued or running deployment |
| DELETE | `/api/deployments/:id` | Delete a finished deployment and take its URL offline. Running ones must be cancelled first |

Extra files: `deployments.queue.ts` (the `deployments` BullMQ queue; 3 attempts, exponential backoff) and
`deployments.reconciler.ts` (re-queues `QUEUED` deployments whose job is missing, every 60 s).

### `environment-variables/`

Secrets for a project, injected into builds (shell exports, redacted in logs) and runtime containers.
Values are encrypted with AES-256-GCM before storage and are **never returned** by the API.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/projects/:projectId/environment-variables` | Create a variable |
| GET | `/api/projects/:projectId/environment-variables` | List keys (no values) |
| PATCH | `/api/projects/:projectId/environment-variables/:key` | Replace the value |
| DELETE | `/api/projects/:projectId/environment-variables/:key` | Remove |

Keys are up to 128 characters, values up to 10,000.

### `github/`

OAuth to read repositories, and the push webhook for auto-deploy.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/github/connect` | yes | Returns the GitHub authorization URL |
| GET | `/api/github/callback` | no (state) | OAuth return. Stores the encrypted token, redirects to the dashboard |
| GET | `/api/github/account` | yes | The connected account (404 when not connected) |
| GET | `/api/github/repositories?page=&perPage=` | yes | The user's repositories |
| DELETE | `/api/github/connection` | yes | Disconnect |
| GET | `/api/github/projects/:projectId/webhook` | yes | `{ enabled, available }` for the Auto-deploy card |
| POST | `/api/github/projects/:projectId/webhook` | yes | Create the webhook on the repository (**turn on auto-deploy**) |
| DELETE | `/api/github/projects/:projectId/webhook` | yes | Remove it (**turn off**) |
| POST | `/api/github/webhook/:projectId` | signature | GitHub's push events. Verified, de-duplicated, creates a deployment |

A GitHub account can be linked to one ForgeDeploy user only. The OAuth scope is `read:user,user:email,repo`.

### `maintenance/`

`maintenance.queue.ts` is the producer side of the `maintenance` queue the worker consumes:

- `remove-deployments`: release files, containers, images and routes of deleted deployments.
- `sync-alias`: point a project's custom name at its latest live deployment.

Enqueue helpers never throw. The database change has already happened, and the worker's janitor repairs a
lost job.

### `config/`

`GET /api/config` returns `{ deploymentDomain, autoDeployAvailable }`, public settings the dashboard needs to
show custom-name URLs and the auto-deploy switch.

### `health/`

`GET /api/health` pings MongoDB and Redis and reports status. Docker health checks and monitors use it.

---

## Database model

`schema.prisma` is the database model. The database is **MongoDB Atlas**; Prisma generates the typed client the
API uses, and creates the collections' indexes. The [deployment worker](../deployment-worker/README.md)
reads and writes the same collections with the plain MongoDB driver, using the collection names below.

### Commands

```bash
npx prisma generate     # build the typed client (after install and after every schema change)
npx prisma db push      # create indexes and unique constraints in MongoDB (no migration files on MongoDB)
```

Run `db push` from your own machine against the production `DATABASE_URL` when the schema changed. Docker
images run `prisma generate` during the build.

### Relationships

```mermaid
erDiagram
    User ||--o{ RefreshSession : "login sessions"
    User ||--o| GitHubConnection : "linked account"
    User ||--o{ GitHubOAuthState : "pending connects"
    User ||--o{ Project : owns
    Project ||--o{ Deployment : has
    Project ||--o{ EnvironmentVariable : has
    Project ||--o| GitHubWebhook : "auto-deploy"
    Project ||--o| ProjectSubdomain : "custom name"
    Deployment ||--o{ DeploymentLog : "log lines"
    Project ||--o{ GitHubWebhookDelivery : "received pushes"
```

### Models

| Model (collection) | Purpose | Important fields |
|---|---|---|
| `User` | An account | `email` (unique), `passwordHash` (argon2id) |
| `RefreshSession` | One logged-in browser | `tokenHash` (unique, the raw token is never stored), `expiresAt`, `revokedAt` |
| `GitHubConnection` | A user's linked GitHub account | `githubUserId` (unique, one GitHub account per user), `encryptedAccessToken`, `scopes` |
| `GitHubOAuthState` | One pending "Connect GitHub" attempt | `stateHash` (unique), `expiresAt`. Single-use |
| `Project` | A repository to deploy | `repository` (`owner/repo`), `branch`, `framework`, `buildCommand`, `startCommand`, `outputDir`, `rootDir` |
| `ProjectSubdomain` | The project's custom name | `name` (unique), `projectId` (unique). One row per project that has a name |
| `Deployment` | One build and its result | `status`, `commitSha`, `deploymentUrl`, lease fields (`workerId`, `claimedAt`, `leaseExpiresAt`, `attempts`), build metadata, `deploymentType`, `runtimeContainerId`, `runtimePort`, `errorMessage` |
| `DeploymentLog` | One log line | `deploymentId`, `stage`, `level`, `message`, `createdAt` |
| `EnvironmentVariable` | A project secret | `key`, `encryptedValue`. Unique per project and key |
| `GitHubWebhook` | The push hook on a project's repository | `webhookId`, `encryptedSecret`, `active`. One per project |
| `GitHubWebhookDelivery` | A webhook delivery that was handled | `deliveryId` (unique). Makes webhook processing idempotent |

#### `DeploymentStatus`

`QUEUED` → `CLONING` → `BUILDING` → `DEPLOYING` → `HEALTH_CHECK` → `READY`, or `FAILED`, `CANCELLED`,
`SUPERSEDED` (a newer deployment became `READY`).

### Why `ProjectSubdomain` is its own model

MongoDB's unique index treats a missing value as `null`, and allows only one `null`. A unique optional
`subdomain` field on `Project` would therefore allow only one project without a custom name. A separate
collection holds a row only for projects that have one, so the unique index works as intended.

### Deleting

Project and deployment deletes remove their rows explicitly (logs, environment variables, webhook records,
subdomain) instead of relying only on emulated cascades. The files, containers and routes that belong to the
deleted deployments are removed afterwards by the worker (see the maintenance queue in the backend README).
