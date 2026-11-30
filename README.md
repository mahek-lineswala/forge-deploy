# ForgeDeploy

A self-hosted deployment platform in the style of Vercel, Render and Railway. Connect a GitHub
repository, press **Deploy**, and get a live HTTPS URL. Pushes to the repository can redeploy
automatically.

- **Static sites** (Vite, Create React App, plain HTML builds) are built once and served from disk by Nginx.
- **Server apps** (Next.js, Express and other Node.js apps) are built into a Docker image, started as a
  container and reverse-proxied by Nginx.
- **Every deployment gets its own permanent URL**, `https://<deploymentId>.<domain>`. A project can also
  claim a custom name, `https://<name>.<domain>`, that always points at its latest successful deployment.
- **Builds run in a sandbox**: a throwaway Docker volume, a non-root user, dropped capabilities, resource
  limits, and no network during the build step.

Stack: Node.js 22 + TypeScript, Fastify + Prisma (API), BullMQ + Redis (queue), MongoDB Atlas (database),
Docker (builds and runtime), Nginx (routing), React 19 + Vite + TanStack + Tailwind v4 (dashboard),
Cloudflare Tunnel or Let's Encrypt (HTTPS).

---

## Contents

1. [Repository map](#1-repository-map)
2. [System at a glance](#2-system-at-a-glance)
3. [Local development workflow](#3-local-development-workflow)
4. [Production workflow](#4-production-workflow)
5. [Life of a deployment](#5-life-of-a-deployment)
6. [Deleting, unpublishing and custom names](#6-deleting-unpublishing-and-custom-names)
7. [Local vs production](#7-local-vs-production)
8. [Continuous integration](#8-continuous-integration)
9. [Rules that keep it working](#9-rules-that-keep-it-working)

---

## 1. Repository map

| Folder | What it is | Details |
|---|---|---|
| [`backend/`](backend/README.md) | The HTTP API: accounts, projects, deployments, environment variables, GitHub OAuth and webhooks. Writes to MongoDB and puts jobs on the queue. | [backend/README.md](backend/README.md) |
| [`deployment-worker/`](deployment-worker/README.md) | The engine. Takes jobs from the queue, clones, builds in Docker, publishes, health-checks, and cleans up. | [deployment-worker/README.md](deployment-worker/README.md) |
| [`frontend/`](frontend/README.md) | The dashboard (React single-page app). | [frontend/README.md](frontend/README.md) |
| [`infra/`](infra/README.md) | Docker Compose stacks (dev, VPS, tunnel), Nginx config, Cloudflare Tunnel config, scripts, runbooks. | [infra/README.md](infra/README.md), [infra/OPERATIONS.md](infra/OPERATIONS.md) |
| [`.github/workflows/`](.github/workflows/ci.yml) | CI: typecheck and build every package, test the Nginx configs, validate the Compose files. | [section 8](#8-continuous-integration) |
| [`HANDOVER.md`](HANDOVER.md) | Project status, known gaps and next steps. | |

```text
forge-deploy/
├── README.md                  ← you are here
├── HANDOVER.md                status, known gaps, next steps
├── .github/workflows/ci.yml   continuous integration
├── backend/                   API (Fastify + Prisma)
├── deployment-worker/         build and publish engine (BullMQ worker)
├── frontend/                  dashboard (React + Vite)
└── infra/                     Compose files, Nginx, tunnel, scripts, runbooks
```

How the pieces talk to each other:

| From | To | How |
|---|---|---|
| Dashboard | Backend | HTTPS `/api/*`, JSON, short-lived access token plus an HTTP-only refresh cookie |
| Backend | Worker | Redis queues `deployments` and `maintenance` (BullMQ). The queue only carries ids |
| Backend and worker | MongoDB | Both read and write the same collections. **MongoDB is the source of truth**, Redis only carries jobs |
| Worker | Docker | The `docker` CLI through the host's Docker socket: builds, runtime containers, Nginx reload |
| Worker | Nginx | Files: published sites in `deployments/`, routes in `runtime-nginx/`, then `nginx -s reload` |
| GitHub | Backend | Push webhook `POST /api/github/webhook/:projectId`, verified with an HMAC signature |

---

## 2. System at a glance

```mermaid
flowchart LR
    subgraph Outside["Outside world"]
        B([Browser])
        GH[GitHub]
    end

    subgraph Host["Your machine or VPS, all in Docker"]
        N[Nginx]
        FE[Dashboard files]
        API[Backend API]
        R[("Redis, BullMQ")]
        W[Deployment worker]
        D[[Docker engine]]
        RT[Runtime containers]
        ST[Static sites on disk]
    end

    DB[(MongoDB Atlas)]

    B -->|app.domain| N
    N --> FE
    N -->|/api| API
    N -->|id.domain or name.domain| ST
    N -->|id.domain, server apps| RT
    API <--> DB
    API -->|enqueue| R
    R --> W
    W <--> DB
    W -->|build, run, reload| D
    D --> RT
    W -->|publish files| ST
    GH -->|push webhook| API
    W -->|git clone| GH
```

Nginx is the only public entry point. One wildcard rule, `*.domain`, serves every deployment, so
nothing has to be configured per deployment. The worker only drops a file in a folder and reloads Nginx.

---

## 3. Local development workflow

You run Redis and Nginx in Docker, and the three apps directly on your machine so that code changes
reload instantly.

```mermaid
flowchart TD
    A["Install Node 22 and Docker Desktop"] --> B["npm install in backend, deployment-worker and frontend"]
    B --> C["Copy .env.example to .env in backend and deployment-worker<br/>same DATABASE_URL, REDIS_URL and ENCRYPTION_KEY in both"]
    C --> D["backend: npx prisma generate, then npx prisma db push"]
    D --> E["Start infra:<br/>docker compose -f infra/docker-compose.yml up -d<br/>Redis on 6379, Nginx on 127.0.0.1:8080"]
    E --> F["Terminal 1, backend: npm run dev<br/>API on :5000"]
    E --> G["Terminal 2, worker: npm start<br/>needs Docker running"]
    E --> H["Terminal 3, frontend: npm run dev<br/>dashboard on :5173, proxies /api to :5000"]
    F --> I(["Open http://localhost:5173"])
    G --> I
    H --> I
    I --> J["Register, connect GitHub, import a repo, press Deploy"]
    J --> K(["Site opens at http://deploymentId.localhost:8080"])
```

Commands (PowerShell or any shell), from the repository root:

```bash
# 1. dependencies (once)
cd backend && npm install && cd ..
cd deployment-worker && npm install && cd ..
cd frontend && npm install && cd ..

# 2. settings (once). Fill in DATABASE_URL, JWT_SECRET, ENCRYPTION_KEY and the GitHub OAuth keys
cp backend/.env.example backend/.env
cp deployment-worker/.env.example deployment-worker/.env

# 3. database collections and indexes (once, and after every schema change)
cd backend && npx prisma generate && npx prisma db push && cd ..

# 4. every working session
docker compose -f infra/docker-compose.yml up -d     # Redis + Nginx
cd backend && npm run dev                            # terminal 1
cd deployment-worker && npm start                    # terminal 2 (not "npm run dev" while deploying)
cd frontend && npm run dev                           # terminal 3
```

Local notes:

- The dev server proxies `/api` to the backend, so the browser sees one origin and the refresh cookie works.
  `FRONTEND_URL` in `backend/.env` must stay `http://localhost:5173`.
- Deployments are served at `http://<deploymentId>.localhost:8080`. Browsers resolve `*.localhost` by themselves.
- The Settings → **Domain** card is hidden locally because `DEPLOYMENT_DOMAIN` is not set. Custom names are a
  production feature.
- **Auto-deploy** needs GitHub to reach your machine. `localhost` cannot receive webhooks, so test it in
  production, or expose the backend with a tunnel and set `GITHUB_WEBHOOK_URL` to that public address.
- Stop the production stack before starting the dev stack on the same machine. Both use the same container names.

---

## 4. Production workflow

There are two ways to run production. Both use the same containers. They differ only in how traffic gets in.

| | VPS mode (`docker-compose.prod.yml`) | Tunnel mode (`docker-compose.tunnel.yml`) |
|---|---|---|
| Runs on | A Linux server with a public IP | Any computer, even a laptop |
| Traffic in | Nginx publishes ports 80 and 443 | `cloudflared` connects out to Cloudflare, no open ports |
| HTTPS | Let's Encrypt wildcard certificate, renewed by `certbot` | Cloudflare terminates TLS |
| Cost | A server | Free (a free domain and the free Cloudflare plan) |
| Offline when | The server is off | The computer is off, asleep or offline |

### 4.1 Runtime view

```mermaid
flowchart TD
    V([Visitor]) --> CF["Cloudflare edge<br/>TLS, DNS, wildcard record"]
    CF -->|tunnel mode| CT["cloudflared container<br/>outbound only"]
    CF -->|VPS mode, ports 80 and 443| NG
    CT --> NG["Nginx container"]
    NG -->|app.domain| DASH["/srv/dashboard<br/>built frontend"]
    NG -->|app.domain/api| BE["backend container :5000"]
    NG -->|any other host| MAP{"Nginx maps host to deployment id"}
    MAP -->|custom name| AL["alias file name to id"]
    MAP -->|id.domain| SITE{"Static or server app?"}
    AL --> SITE
    SITE -->|static| FILES["/srv/deployments/id"]
    SITE -->|server app| CONT["runtime container"]
    BE --> ATLAS[(MongoDB Atlas)]
    BE --> REDIS[(Redis)]
    REDIS --> WK["worker container"]
    WK --> ATLAS
    WK -->|docker.sock| DOCKER[[Host Docker engine]]
    DOCKER --> CONT
    WK --> FILES
```

### 4.2 First setup, tunnel mode

```mermaid
flowchart TD
    A["Free domain, for example name.dpdns.org"] --> B["Add the domain to Cloudflare Free,<br/>change nameservers at the registrar"]
    B --> C["cloudflared tunnel login<br/>cloudflared tunnel create forgedeploy"]
    C --> D["DNS: proxied CNAME for @ and * to TUNNEL_ID.cfargotunnel.com<br/>SSL mode Full, Always Use HTTPS"]
    D --> E["Fill infra/.env, backend/.env.production, deployment-worker/.env.production<br/>write infra/cloudflared/config.yml"]
    E --> F["backend: npx prisma db push against Atlas"]
    F --> G["Build the dashboard:<br/>docker compose --profile tools run --rm dashboard-build"]
    G --> H["docker compose up -d --build"]
    H --> I(["https://app.domain is live"])
```

The step-by-step version, with every command, is in [`infra/README.md`](infra/README.md) section 9.
VPS mode (certificate, firewall, DNS) is the rest of that file.

### 4.3 Releasing an update

```mermaid
flowchart TD
    A["Edit code, commit, push to main"] --> B["CI runs: typecheck, build, Nginx config test, Compose validation"]
    B -->|green| C["On the host: git pull"]
    B -->|red| A
    C --> D{"What changed?"}
    D -->|backend or worker code| E["docker compose up -d --build"]
    D -->|frontend| F["docker compose --profile tools run --rm dashboard-build"]
    D -->|prisma schema| G["npx prisma db push with the production DATABASE_URL"]
    D -->|infra/nginx| H["docker compose up -d --force-recreate nginx"]
    E --> I["docker compose ps, check the logs"]
    F --> I
    G --> E
    H --> I
    I --> J(["Hard-refresh the dashboard"])
```

Day-to-day commands (start, stop, logs, backups, troubleshooting) are in [`infra/OPERATIONS.md`](infra/OPERATIONS.md).
With Docker Desktop set to start at sign-in, every service restarts by itself (`restart: unless-stopped`).

---

## 5. Life of a deployment

### 5.1 Sequence

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant GH as GitHub
    participant FE as Dashboard
    participant API as Backend
    participant DB as MongoDB
    participant Q as Redis queue
    participant W as Worker
    participant DK as Docker
    participant NG as Nginx

    alt Manual
        U->>FE: press Deploy
        FE->>API: POST /api/projects/:id/deployments
    else Auto-deploy
        U->>GH: git push to the project's branch
        GH->>API: POST /api/github/webhook/:projectId
        API->>API: verify HMAC signature, branch and repository
    end
    API->>DB: create Deployment, status QUEUED
    API->>Q: add job, jobId equals the deployment id
    Q->>W: deliver job
    W->>DB: claim lease, status CLONING
    W->>GH: shallow git clone with your stored token
    W->>DB: status BUILDING
    W->>DK: install with network, build without network, in a volume
    alt Static site
        W->>NG: publish files atomically to deployments/id
    else Server app
        W->>DK: docker commit image, start container
        W->>NG: write runtime-nginx/id.map, then reload
    end
    W->>DB: status HEALTH_CHECK
    W->>NG: request the site with its Host header
    W->>DB: status READY, older READY deployments become SUPERSEDED
    W->>NG: point the custom name, if any, at this deployment
    FE->>API: poll status and logs every 2 to 3 seconds
    API-->>FE: READY, URL
```

### 5.2 Status machine

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> CLONING: worker claims the job
    CLONING --> BUILDING
    BUILDING --> DEPLOYING
    DEPLOYING --> HEALTH_CHECK
    HEALTH_CHECK --> READY
    READY --> SUPERSEDED: a newer deployment became READY
    QUEUED --> CANCELLED: cancel
    CLONING --> CANCELLED: cancel
    BUILDING --> CANCELLED: cancel
    DEPLOYING --> CANCELLED: cancel
    HEALTH_CHECK --> CANCELLED: cancel
    CLONING --> FAILED
    BUILDING --> FAILED
    DEPLOYING --> FAILED
    HEALTH_CHECK --> FAILED
    READY --> [*]: deleted by the user
    FAILED --> [*]: deleted by the user
    CANCELLED --> [*]: deleted by the user
    SUPERSEDED --> [*]: deleted by the user
```

### 5.3 What keeps it reliable

| Problem | Protection |
|---|---|
| The API saved a deployment but crashed before queueing it | The backend **reconciler** (every 60 s) queues any `QUEUED` deployment that has no job |
| Two workers pick the same deployment | A MongoDB **lease**, renewed every 30 s. Every state change checks that this attempt still owns it |
| A worker dies in the middle of a build | The lease expires and the job is retried (up to 3 attempts, exponential backoff) |
| A user cancels | Status becomes `CANCELLED`; the worker notices within 5 s and kills the clone or build |
| Bad input (no `package.json`, unsupported framework) | `NonRetryableError`: fails at once, no pointless retries |
| Leftover files, containers and volumes | The **janitor** runs at startup and every 15 minutes |
| Half-written site | Static publish is atomic: copy to a staging folder, then two instant renames |

---

## 6. Deleting, unpublishing and custom names

```mermaid
flowchart TD
    subgraph Delete["Delete a deployment or a project"]
        A["User clicks Delete"] --> B["API deletes database rows:<br/>deployment, logs, and for a project also<br/>env vars, webhook records, subdomain"]
        B --> C["API removes the GitHub webhook, project only"]
        B --> D["API adds a job to the maintenance queue"]
        D --> E["Worker removes the Nginx route and reloads"]
        E --> F["Worker deletes the published files"]
        F --> G["Worker removes the container, image and build leftovers"]
    end

    subgraph Name["Custom name, for example myapp.domain"]
        H["Settings, Domain, save"] --> I["API stores a ProjectSubdomain row"]
        I --> J["API queues sync-alias"]
        J --> K["Worker writes runtime-nginx/aliases/myapp.alias<br/>myapp.domain to latest READY deployment id"]
        K --> L["Nginx reload, name goes live"]
        M["Each new READY deployment"] --> K
    end
```

- Deleting a deployment that is running (`QUEUED` to `HEALTH_CHECK`) is refused. Cancel it first.
- Deleting the live deployment takes the project offline, and its custom name stops resolving until the next deploy.
- If the worker was down, it finishes the job when it starts. The janitor also repairs anything missed.
- Custom names: 3 to 40 characters, lowercase letters, digits and single hyphens. Reserved names
  (`app`, `www`, `api`, `admin`, ...) and 24-character hex names (those look like deployment ids) are refused.

---

## 7. Local vs production

| Topic | Local development | Production (tunnel or VPS) |
|---|---|---|
| Compose file | `infra/docker-compose.yml` (Redis and Nginx only) | `docker-compose.tunnel.yml` or `docker-compose.prod.yml` (everything) |
| Backend, worker, frontend | Run on your machine with `npm` | Containers. The dashboard is built once into static files that Nginx serves |
| Public address | `http://localhost:5173` and `*.localhost:8080` | `https://app.<domain>` and `https://*.<domain>` |
| HTTPS | None | Cloudflare or Let's Encrypt |
| Nginx template | `infra/nginx/templates/dev` | `templates/tunnel` or `templates/prod` |
| Env files | `backend/.env`, `deployment-worker/.env` | `backend/.env.production`, `deployment-worker/.env.production`, `infra/.env` |
| Where deployments live | `deployment-worker/deployments/` | `${FORGEDEPLOY_DATA_DIR}/deployments` |
| Health checks | Through `http://<id>.localhost:8080` | Through the internal Nginx listener `http://nginx:8080` |
| Redis | No password, bound to `127.0.0.1` | Password, never published |
| Custom names, auto-deploy | Not available without extra setup | Available |
| Database | Atlas, same cluster by default, so records are shared | Atlas |

---

## 8. Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests. Four independent jobs:

```mermaid
flowchart LR
    P([push or pull request]) --> B1["backend<br/>npm ci, prisma generate, tsc --noEmit"]
    P --> B2["worker<br/>npm ci, typecheck"]
    P --> B3["frontend<br/>npm ci, tsc and vite build"]
    P --> B4["infra<br/>Nginx config test for dev, prod and tunnel<br/>Compose config validation<br/>production image builds"]
```

The Nginx test (`infra/scripts/test-nginx-config.sh`) must be executable in git:
`git update-index --chmod=+x infra/scripts/test-nginx-config.sh`.

---

## 9. Rules that keep it working

- Never commit `.env`, `.env.production`, `infra/.env`, `infra/certbot/cloudflare.ini`,
  `infra/cloudflared/config.yml`, `infra/cloudflared/*.json` or `cert.pem`.
- `ENCRYPTION_KEY` must be **identical** in the backend and the worker, and must never change. Stored GitHub
  tokens and environment variables become unreadable if it does.
- After a change to `backend/prisma/schema.prisma`, run `npx prisma db push` and `npx prisma generate`.
- Never run `docker compose down -v`. It deletes the Redis queue and the build cache.
- Do not delete `temp/` or `deployments/` by hand while the worker runs.
- The worker controls the host's Docker through the socket. That is root-equivalent, so only trusted people
  should deploy. See [`HANDOVER.md`](HANDOVER.md) for the full list of known gaps.
