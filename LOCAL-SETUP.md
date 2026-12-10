# Local setup (frontend work)

Getting ForgeDeploy running on a laptop for dashboard development. The canonical
reference is [README.md](README.md) section 3; this file covers the two places where
reality differs from it: **the database** and **port conflicts**.

> The dashboard is **React 19 + Vite + TanStack Router + Tailwind v4** — not Next.js.
> Next.js appears in this project only as a *kind of app ForgeDeploy can deploy*
> (see the runtime pipeline in `deployment-worker/`).

---

## 1. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 22.x | `node -v` |
| Docker Desktop | any current | Must be **running** before you start the stack |
| Git | any | |

## 2. Install dependencies

```bash
cd backend && npm install && cd ..
cd deployment-worker && npm install && cd ..
cd frontend && npm install && cd ..
```

## 3. Database: local MongoDB, or Atlas

The README assumes MongoDB Atlas. You do not need an Atlas account — `infra/docker-compose.localdb.yml`
runs MongoDB locally instead.

It has to be a **single-node replica set**, not a plain `mongod`: Prisma's MongoDB connector
uses transactions (`projects.service.ts`, `deployments.service.ts`,
`github-webhooks.service.ts`) and transactions require a replica set. The compose file
initiates the set from its healthcheck on first start and advertises it as `localhost:27017`,
which is what makes it reachable from the backend and worker running on the host.

- **Local (default):** `DATABASE_URL="mongodb://localhost:27017/forgedeploy?replicaSet=rs0"`
- **Atlas:** omit `-f infra/docker-compose.localdb.yml` below and point `DATABASE_URL` at your cluster.

## 4. Environment files

```bash
cp backend/.env.example backend/.env
cp deployment-worker/.env.example deployment-worker/.env
```

Generate your own secrets:

```bash
node -e "const c=require('crypto');console.log('JWT_SECRET='+c.randomBytes(48).toString('base64url'));console.log('ENCRYPTION_KEY='+c.randomBytes(32).toString('hex'))"
```

Then set, in **both** files where the key exists:

| Variable | Value | Rule |
|---|---|---|
| `DATABASE_URL` | see above | identical in both files |
| `ENCRYPTION_KEY` | 64 hex chars | **must be identical in both files** |
| `JWT_SECRET` | ≥32 chars | backend only |
| `FRONTEND_URL` | `http://localhost:5173` | must stay this, or the refresh cookie breaks |

`GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` can stay empty. You can register, log in and
use the whole dashboard shell without them; only *connecting GitHub and importing a repo*
needs them.

## 5. Ports

The dev stack wants **8080** for Nginx. If something else on your machine already owns it
(adminer, another project), add `infra/docker-compose.dev-ports.yml` to move Nginx to **8081**
and set `DEPLOYMENT_BASE_URL=http://localhost:8081` in `deployment-worker/.env`.

Check first:

```bash
docker ps --format '{{.Names}}\t{{.Ports}}'
```

| Port | Service |
|---|---|
| 5173 | frontend (Vite) |
| 5000 | backend (Fastify) |
| 6379 | Redis |
| 27017 | MongoDB |
| 8080 / 8081 | Nginx — serves deployments at `http://<deploymentId>.localhost:<port>` |

## 6. Database schema (once, and after every schema change)

```bash
cd backend && npx prisma generate && npx prisma db push && cd ..
```

## 7. Run it

Infrastructure (with local Mongo and the 8081 remap):

```bash
docker compose -f infra/docker-compose.yml -f infra/docker-compose.localdb.yml -f infra/docker-compose.dev-ports.yml up -d
```

Then three terminals:

```bash
cd backend && npm run dev              # :5000
cd deployment-worker && npm start      # not `npm run dev` while deploying
cd frontend && npm run dev             # :5173
```

Open <http://localhost:5173> and register an account.

**For dashboard-only work** you can skip the worker and Nginx entirely — the frontend needs
only the backend, Mongo and Redis.

## 8. Demo data for frontend work

The dashboard is empty until a project is deployed, and deploying needs GitHub OAuth. To
work on the UI without any of that, seed it:

```bash
cd backend && npx tsx scripts/seed-dev.ts dev@forgedeploy.local
```

It creates the account if it does not exist, so this is the only command you need:

| | |
|---|---|
| Email | `dev@forgedeploy.local` |
| Password | `forgedeploy-dev` |

Then it adds 3 projects and 8 deployments covering every state the UI renders —
building, ready, failed, superseded — plus ~90 log lines, so the deployment page, the
pipeline bar and the forge strip all have something to show.

That password is fine to have written down here: the script refuses to run unless
`DATABASE_URL` points at localhost, so it only ever unlocks a throwaway account in a
container on your own machine. An account that already exists keeps its own password
and is left alone.

Re-running it replaces the demo data and touches nothing else: it only deletes projects
under `forgedeploy-demo/`.

Two things worth knowing:

- If the worker is running it will try to adopt any unfinished deployment it finds, so
  the seeded in-flight ones get a 24-hour lease (`workerId: "seed-dev"`) to keep it
  away from them.
- That lease expires. If you come back to the project days later and the seeded
  "Building" deployments turn to "Failed", that is the worker reclaiming them — just
  re-run the seed.

## 9. Stopping

```bash
docker compose -f infra/docker-compose.yml -f infra/docker-compose.localdb.yml -f infra/docker-compose.dev-ports.yml stop
```

Wipe the local database and start clean:

```bash
docker compose -f infra/docker-compose.yml -f infra/docker-compose.localdb.yml down -v
```

## 10. Gotchas

- **Docker Desktop must be running** before `docker compose up`, and before the worker.
- The dev and production stacks use the **same container names** (`forgedeploy-*`). Stop one before starting the other.
- Changing `ENCRYPTION_KEY` makes stored GitHub tokens and env vars unreadable.
- Auto-deploy webhooks cannot reach `localhost`; test that in production or via a tunnel.
- Never commit `.env`, `.env.production`, `infra/.env`, `infra/certbot/cloudflare.ini`.

## 11. Frontend notes

Two teaching docs live next to the code they describe:

- `frontend/src/components/three/README.md` — the 3D work: the login globe and the
  forge strip on the deployment page, React Three Fiber, shaders, bundle size.
- `frontend/src/lib/MOTION.md` — everything else that moves: page transitions,
  staggered lists, hovers, reduced motion.

