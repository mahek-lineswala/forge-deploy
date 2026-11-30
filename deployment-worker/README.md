# Deployment worker

The worker turns a queued deployment into a live site. It reads job ids from Redis (BullMQ), loads the deployment from MongoDB, clones the repo, builds it in a Docker sandbox, publishes it behind Nginx, health-checks it, and writes status and logs back to MongoDB. It has no HTTP API. The [backend](../backend/README.md) creates the work; the worker does it.

## Folder structure

```
deployment-worker/
├── Dockerfile               alpine + git + docker-cli; runs as root, uses /var/run/docker.sock
├── package.json
└── src/
    ├── main.ts              entry: connects Mongo/Redis, starts workers, janitor, graceful shutdown
    ├── worker.ts            BullMQ worker on the `deployments` queue (leases, cancel polling, reconciler)
    ├── maintenance.worker.ts BullMQ worker on the `maintenance` queue (teardown, alias sync)
    ├── config/env.ts        validated environment (zod)
    ├── constants/           collection names, deployment statuses
    ├── lib/                 docker CLI wrapper, AES-256-GCM decrypt, mongodb and redis clients
    ├── processors/
    │   ├── deployment.processor.ts     orchestrates the whole pipeline
    │   ├── clone.processor.ts          git clone of the chosen branch
    │   ├── build.processor.ts          install + build in the sandbox
    │   ├── static-deploy.processor.ts  publish static output
    │   └── runtime-deploy.processor.ts start a Node.js runtime container
    ├── services/
    │   ├── build/              framework detection, sandbox container runs
    │   ├── deployment/         status updates, logs, metadata (commit, url)
    │   ├── hosting/            static publish, runtime containers, Nginx routes, aliases, health checks
    │   ├── environment.service.ts  decrypts project env vars
    │   ├── github.service.ts       token lookup for private repos
    │   ├── teardown.service.ts     removes everything a deployment owns
    │   └── janitor.service.ts      periodic cleanup
    ├── types/ utils/        shared types, id helpers, error classes
```

## How a deployment runs

```
QUEUED → CLONING → BUILDING → DEPLOYING → READY
                      any step → FAILED | CANCELLED
```

1. **Claim.** The job id arrives from Redis. The worker takes a lease on the deployment in MongoDB (renewed every 30 s) so two workers never run the same one. Up to `MAX_CONCURRENT_DEPLOYMENTS` run at once.
2. **Clone.** `git clone` of the branch, using the user's GitHub token for private repos.
3. **Detect + build.** Framework is detected from `package.json` (Next.js, Vite, react-scripts, Astro, SvelteKit, Vue, Express/Fastify → Node.js runtime; anything else is treated as static). The install step runs in a container with network; the build step runs with `--network none` when `BUILD_NETWORK_ISOLATION=true` (default). Build containers run as `BUILD_USER` with CPU/memory limits. Static output is copied out by an export container (read-only, capabilities dropped).
4. **Publish.**
   - *Static:* files are copied to `DEPLOYMENTS_DIR/<id>`; Nginx serves them by deployment id.
   - *Node.js runtime:* a container `forgedeploy-runtime-<id>-…` is started (read-only, `RUNTIME_CONTAINER_MEMORY`/`CPUS`, `restart unless-stopped`, default `PORT` 3000) and a route file is written to `RUNTIME_NGINX_DIR`, then Nginx is reloaded.
5. **Health check.** Static: up to 10 attempts expecting 200 `text/html`. Runtime: up to 30 attempts expecting 2xx. Failure marks the deployment FAILED.
6. **Finish.** Older READY deployments of the project are superseded, the project's custom subdomain (if any) is pointed at this deployment, and the status becomes READY.

Every step appends to the deployment's logs in MongoDB, which the dashboard polls.

## Reliability

| Mechanism | What it does |
|---|---|
| Lease (30 s renew) | Detects a dead worker; another picks the job up |
| Cancel poll (5 s) | Stops a running build when the user cancels |
| Retries | `deployments` queue: 3 attempts, 95 s exponential backoff |
| Reconciler (60 s) | Re-queues QUEUED deployments that have no Redis job |
| Janitor (start + every 15 min) | Removes expired deployments (`DEPLOYMENT_RETENTION_DAYS`, default 7), orphaned containers, volumes, temp dirs; re-syncs subdomain aliases |

MongoDB is the source of truth; Redis only carries job ids.

## Custom subdomains (aliases)

`hosting/alias.service.ts` points a project's custom name at its newest READY deployment by writing `<RUNTIME_NGINX_DIR>/aliases/<name>.alias` containing `"<name>.<domain>" <deploymentId>;`. Nginx includes `aliases/*.alias` into its `$host → $deployment_id` map, so the id URL keeps working and the name follows the latest deployment. `syncProjectAlias` removes the file when the project has no READY deployment or the name was changed or deleted. `reconcileSubdomainAliases` repairs drift every janitor cycle.

## Maintenance queue

The backend enqueues jobs on `maintenance`:

- `remove-deployments` (project or deployment deleted) → `teardown.service.ts` removes the Nginx route, published files, runtime containers and images, temp workspace, and workspace volumes. Failures are collected and thrown so BullMQ retries (5 attempts, 10 s backoff).
- `sync-alias` → `syncProjectAlias` for a project.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | | `development` / `production` |
| `MAX_CONCURRENT_DEPLOYMENTS` | 2 | Parallel deployments |
| `REDIS_URL` | | BullMQ connection |
| `DATABASE_URL`, `MONGODB_DATABASE` | | MongoDB connection and database name |
| `ENCRYPTION_KEY` | | 64 hex chars; must match the backend |
| `TEMP_DIR`, `LOG_DIR`, `DEPLOYMENTS_DIR` | | Working dirs, logs, published static sites |
| `BUILD_USER` | `1000:1000` | User inside build containers |
| `BUILD_CPUS`, `BUILD_MEMORY` | 2, 4g | Build limits |
| `BUILD_NETWORK_ISOLATION` | true | Build step without network (breaks `next/font/google`) |
| `BUILD_CACHE_VOLUME` | | Shared package cache volume |
| `DEPLOYMENT_BASE_URL` | | Base domain for deployment URLs |
| `HEALTH_CHECK_ENABLED`, `HEALTH_CHECK_URL` | | Health check toggle and target |
| `NGINX_CONTAINER_NAME` | | Container to reload |
| `DEPLOYMENT_RETENTION_DAYS` | 7 | Janitor retention |
| `RUNTIME_NGINX_DIR`, `RUNTIME_DOCKER_NETWORK` | | Route/alias files and network for runtime containers |
| `RUNTIME_CONTAINER_MEMORY`, `RUNTIME_CONTAINER_CPUS` | 512m, 1 | Runtime limits |

## Commands

```bash
npm run dev         # tsx watch
npm start           # tsx src/main.ts
npm run typecheck
npm run build       # tsc → dist/
npm run start:prod  # node dist/main.js
```

## Security notes

The worker mounts the Docker socket, so it is effectively root on the host: keep it off any public network. User code only ever runs inside the sandbox or runtime containers, never in the worker process.
