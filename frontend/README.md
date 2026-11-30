# Frontend (dashboard)

React 19 + Vite + TanStack Router/Query + Tailwind v4. It is the ForgeDeploy dashboard: sign in, connect GitHub, create projects, watch deployments, manage env vars, custom names and auto-deploy.

## Folder structure

```
frontend/
├── index.html
├── vite.config.ts           dev proxy: /api → http://localhost:5000
├── tsconfig.json
└── src/
    ├── main.tsx             app bootstrap (QueryClient, router, theme)
    ├── router.tsx           route tree and auth guards
    ├── index.css            Tailwind + design tokens (heat ramp, dark/light via [data-theme])
    ├── components/
    │   ├── AppLayout.tsx    header, nav, theme toggle
    │   ├── Logo.tsx
    │   └── ui/              small shared kit (buttons, cards, dialogs, notices…)
    ├── lib/
    │   ├── api.ts           fetch wrapper; adds token, one shared refresh on 401
    │   ├── session.ts       in-memory access token + refresh handling
    │   ├── queries.ts       all TanStack Query hooks (projects, deployments, config, webhook…)
    │   ├── types.ts         API types
    │   ├── pipeline.ts      deployment status → pipeline step display
    │   ├── domain.ts        builds live URLs (custom name vs id URL)
    │   ├── format.ts        dates, durations
    │   ├── hooks.ts, theme.ts
    └── pages/
        ├── AuthPages.tsx         /login, /register
        ├── ProjectsPage.tsx      /
        ├── NewProjectPage.tsx    /projects/new
        ├── ProjectPage.tsx       /projects/$projectId?tab  (deployments, env vars, settings)
        ├── DeploymentPage.tsx    /deployments/$deploymentId (live logs, cancel, redeploy, delete)
        └── IntegrationsPage.tsx  /settings/integrations (GitHub)
```

## How it works

- **Auth.** The access token (15 min) lives only in memory. The refresh token is an HTTP-only cookie (`/api/auth`). On a 401, `api.ts` makes a single shared refresh call, then retries the request; if that fails the user is sent to `/login`.
- **Data.** Pages never call `fetch` directly; they use hooks from `lib/queries.ts`. Deployment and log views poll while a deployment is in progress and stop once it is terminal.
- **Custom subdomain and auto-deploy.** The Settings tab reads `GET /api/config` (`deploymentDomain`, `autoDeployAvailable`). The domain card is hidden when no deployment domain is configured. `lib/domain.ts` decides which URL to show: the custom name if set, with the permanent id link as secondary.
- **Deleting.** Project delete and deployment delete both go through a confirm dialog; the backend queues the actual cleanup in the worker.
- **Design.** Heat-ramp color tokens, dark/light themes, Bricolage Grotesque for display and JetBrains Mono for code.

## Commands

```bash
npm install
npm run dev        # http://localhost:5173, proxies /api to the backend on :5000
npm run typecheck
npm run build      # outputs dist/
npm run preview
```

## Production

There is no frontend container at runtime. A one-shot `dashboard-build` compose service builds the app and writes it to `${FORGEDEPLOY_DATA_DIR}/dashboard`; Nginx serves that folder at the dashboard domain and proxies `/api` to the backend. Rebuild after frontend changes:

```bash
docker compose --profile tools run --rm dashboard-build
```
