/*
 * Fills the local database with projects, deployments and build logs, so the dashboard
 * has something to render.
 *
 *   npx tsx scripts/seed-dev.ts [email]
 *
 * It creates the account if it does not exist, with the password DEV_PASSWORD below,
 * so a new teammate goes from a clean checkout to a populated dashboard in one
 * command. An account that already exists keeps its own password and is left alone.
 *
 * Without this you cannot see the project, deployment or log views at all: creating a
 * real project needs a GitHub OAuth app and a real build, which is a lot of setup to
 * ask of someone who only wants to work on the front end.
 *
 * It replaces whatever it seeded last time (projects whose repository starts with
 * "forgedeploy-demo/"), and never touches projects imported from real GitHub repos.
 *
 * DEVELOPMENT ONLY. It refuses to run against a non-local database.
 */
import * as argon2 from "argon2";
import { PrismaClient, type DeploymentStatus } from "@prisma/client";

const prisma = new PrismaClient();

const DEMO_OWNER = "forgedeploy-demo";

/*
 * The local demo account's password. Safe to write down: this script refuses to run
 * against anything but a database on localhost, so it only ever unlocks a throwaway
 * account in a container on your own machine.
 */
const DEV_PASSWORD = "forgedeploy-dev";
const email = process.argv[2] ?? "dev@forgedeploy.local";

// ============================================
// SAFETY
// ============================================

const databaseUrl = process.env.DATABASE_URL ?? "";
const isLocal = /(@|\/\/)(localhost|127\.0\.0\.1)[:/]/.test(databaseUrl);

if (!isLocal) {
  console.error(
    "Refusing to seed: DATABASE_URL does not point at localhost.\n" +
      "This script deletes and rewrites data and is only meant for a local database.",
  );
  process.exit(1);
}

// ============================================
// SHAPES
// ============================================

const minutes = (n: number) => n * 60_000;

/** Statuses the platform still considers in flight. */
const ACTIVE: DeploymentStatus[] = ["QUEUED", "CLONING", "BUILDING", "DEPLOYING", "HEALTH_CHECK"];

type LogSeed = { stage: string; level?: string; message: string; at: number };

type DeploymentSeed = {
  status: DeploymentStatus;
  commitSha: string;
  commitMessage: string;
  /** Minutes before now that the deployment was created. */
  ago: number;
  buildMs?: number;
  error?: string;
  logs: LogSeed[];
};

const cloneLogs = (repo: string, at: number): LogSeed[] => [
  { stage: "SYSTEM", message: `Deployment queued`, at },
  { stage: "CLONE", message: `Cloning ${repo} at main`, at: at + 1200 },
  { stage: "CLONE", message: "Resolving deltas: 100% (842/842), done.", at: at + 3400 },
  { stage: "CLONE", message: "Checked out 1f4c9ab", at: at + 4100 },
];

const installLogs = (at: number): LogSeed[] => [
  { stage: "INSTALL", message: "Detected package manager: npm", at },
  { stage: "INSTALL", message: "npm ci", at: at + 500 },
  { stage: "INSTALL", message: "added 312 packages in 14s", at: at + 14_000 },
];

function staticBuildLogs(at: number): LogSeed[] {
  return [
    { stage: "BUILD", message: "> vite build", at },
    { stage: "BUILD", message: "vite v8.3.8 building for production...", at: at + 900 },
    { stage: "BUILD", message: "transforming...", at: at + 1400 },
    { stage: "BUILD", message: "✓ 740 modules transformed.", at: at + 9200 },
    { stage: "BUILD", message: "dist/index.html                   1.21 kB │ gzip:   0.65 kB", at: at + 9600 },
    { stage: "BUILD", message: "dist/assets/index-Bg6rlsYk.css   40.49 kB │ gzip:  10.46 kB", at: at + 9650 },
    { stage: "BUILD", message: "dist/assets/index-Dkf6s4bx.js   402.34 kB │ gzip: 123.90 kB", at: at + 9700 },
    { stage: "BUILD", level: "WARN", message: "Some chunks are larger than 500 kB after minification.", at: at + 9800 },
    { stage: "BUILD", message: "✓ built in 10.21s", at: at + 10_210 },
  ];
}

const DEPLOYMENTS: Record<string, DeploymentSeed[]> = {
  storefront: [
    {
      status: "BUILDING",
      commitSha: "9f2c1ad4e7b35c81aa0d6e3f2b7c45d9e8a1f0c3",
      commitMessage: "Add product quick-view modal",
      ago: 1,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/storefront`, 0),
        ...installLogs(5_000),
        { stage: "BUILD", message: "> next build", at: 20_000 },
        { stage: "BUILD", message: "▲ Next.js 15.1.0", at: 21_000 },
        { stage: "BUILD", message: "Creating an optimized production build ...", at: 22_000 },
        { stage: "BUILD", message: "Compiled successfully", at: 48_000 },
        { stage: "BUILD", message: "Collecting page data ...", at: 49_000 },
      ],
    },
    {
      status: "READY",
      commitSha: "4b81e0cf93a27d16b5e8c0a4f1d93e27c6b0a5d8",
      commitMessage: "Fix cart total rounding on discounted items",
      ago: 95,
      buildMs: 63_400,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/storefront`, 0),
        ...installLogs(5_000),
        { stage: "BUILD", message: "> next build", at: 20_000 },
        { stage: "BUILD", message: "Compiled successfully in 41s", at: 61_000 },
        { stage: "DEPLOY", message: "Built image forgedeploy/storefront:4b81e0c", at: 64_000 },
        { stage: "DEPLOY", message: "Container started on :3000", at: 66_500 },
        { stage: "HEALTH_CHECK", message: "GET / → 200 OK in 84ms", at: 68_000 },
        { stage: "SYSTEM", message: "Deployment is live", at: 68_400 },
      ],
    },
    {
      status: "FAILED",
      commitSha: "c70d5fa1829b4e63d0c7a95f8e21b4d6a3c90e75",
      commitMessage: "Switch checkout to the new pricing service",
      ago: 230,
      error:
        "Type error: Property 'subtotalCents' does not exist on type 'CartSummary'.\n\n  at src/checkout/summary.tsx:48:21",
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/storefront`, 0),
        ...installLogs(5_000),
        { stage: "BUILD", message: "> next build", at: 20_000 },
        { stage: "BUILD", message: "Creating an optimized production build ...", at: 21_000 },
        { stage: "BUILD", level: "ERROR", message: "Failed to compile.", at: 44_000 },
        {
          stage: "BUILD",
          level: "ERROR",
          message: "Type error: Property 'subtotalCents' does not exist on type 'CartSummary'.",
          at: 44_100,
        },
        { stage: "SYSTEM", level: "ERROR", message: "Build exited with code 1", at: 44_500 },
      ],
    },
    {
      status: "SUPERSEDED",
      commitSha: "18ae33c0b9d74f25e8a1c6b0d3f97e42a5c81b06",
      commitMessage: "Bump dependencies",
      ago: 1450,
      buildMs: 58_900,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/storefront`, 0),
        { stage: "SYSTEM", message: "Deployment is live", at: 60_000 },
        { stage: "SYSTEM", message: "Superseded by a newer deployment", at: 90_000 },
      ],
    },
  ],

  "docs-site": [
    {
      status: "READY",
      commitSha: "2d6f84b0c1e739a5d82b4f6c0a97e13d5b8c2a40",
      commitMessage: "Document the deployment webhook payload",
      ago: 18,
      buildMs: 11_800,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/docs-site`, 0),
        ...installLogs(4_000),
        ...staticBuildLogs(19_000),
        { stage: "DEPLOY", message: "Published 128 files to /srv/deployments", at: 30_000 },
        { stage: "HEALTH_CHECK", message: "GET / → 200 OK in 11ms", at: 31_000 },
        { stage: "SYSTEM", message: "Deployment is live", at: 31_300 },
      ],
    },
    {
      status: "CANCELLED",
      commitSha: "8c0b17de45f2a93c6b1d8e07f4a52c93d6e0b148",
      commitMessage: "WIP: restructure the sidebar",
      ago: 300,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/docs-site`, 0),
        ...installLogs(4_000),
        { stage: "SYSTEM", level: "WARN", message: "Cancelled by the user", at: 12_000 },
      ],
    },
  ],

  "metrics-api": [
    {
      status: "DEPLOYING",
      commitSha: "f51a9c720e8b346d1c7a0f93b5e28d64c0a7b391",
      commitMessage: "Add p99 latency to the summary endpoint",
      ago: 2,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/metrics-api`, 0),
        ...installLogs(4_000),
        { stage: "BUILD", message: "> tsc -p tsconfig.build.json", at: 19_000 },
        { stage: "BUILD", message: "Compiled 94 files", at: 26_000 },
        { stage: "DEPLOY", message: "Starting container metrics-api-f51a9c7", at: 29_000 },
      ],
    },
    {
      status: "READY",
      commitSha: "6e2b05a9f17c48d3b0e9a5c71f84d26b3a0c9e57",
      commitMessage: "Cache region rollups for 60s",
      ago: 640,
      buildMs: 24_500,
      logs: [
        ...cloneLogs(`${DEMO_OWNER}/metrics-api`, 0),
        ...installLogs(4_000),
        { stage: "BUILD", message: "> tsc -p tsconfig.build.json", at: 19_000 },
        { stage: "BUILD", message: "Compiled 94 files", at: 26_000 },
        { stage: "DEPLOY", message: "Container started on :8080", at: 30_000 },
        { stage: "HEALTH_CHECK", message: "GET / → 200 OK in 23ms", at: 31_500 },
        { stage: "SYSTEM", message: "Deployment is live", at: 31_800 },
      ],
    },
  ],
};

const PROJECTS = [
  {
    key: "storefront",
    name: "storefront",
    framework: "nextjs",
    buildCommand: "next build",
    startCommand: "next start",
    outputDir: null as string | null,
  },
  {
    key: "docs-site",
    name: "docs-site",
    framework: "vite",
    buildCommand: "npm run build",
    startCommand: null as string | null,
    outputDir: "dist",
  },
  {
    key: "metrics-api",
    name: "metrics-api",
    framework: "node",
    buildCommand: "npm run build",
    startCommand: "node dist/server.js",
    outputDir: null as string | null,
  },
];

// ============================================
// SEED
// ============================================

async function main() {
  let user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    // argon2id with the library defaults, exactly as auth.service.ts hashes a real
    // registration -- the app has to verify this like any other password.
    user = await prisma.user.create({
      data: {
        name: "Local Dev",
        email,
        passwordHash: await argon2.hash(DEV_PASSWORD, { type: argon2.argon2id }),
      },
    });
    console.log(`Created account ${email} with password "${DEV_PASSWORD}".`);
  }

  // Clear only what a previous run of this script created.
  const previous = await prisma.project.findMany({
    where: { userId: user.id, repository: { startsWith: `${DEMO_OWNER}/` } },
    select: { id: true },
  });

  if (previous.length > 0) {
    const ids = previous.map((project) => project.id);
    await prisma.deploymentLog.deleteMany({ where: { deployment: { projectId: { in: ids } } } });
    await prisma.deployment.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.environmentVariable.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.projectSubdomain.deleteMany({ where: { projectId: { in: ids } } });
    await prisma.project.deleteMany({ where: { id: { in: ids } } });
    console.log(`Removed ${previous.length} previously seeded project(s).`);
  }

  const now = Date.now();
  let deploymentCount = 0;
  let logCount = 0;

  for (const spec of PROJECTS) {
    const project = await prisma.project.create({
      data: {
        name: spec.name,
        repository: `${DEMO_OWNER}/${spec.name}`,
        branch: "main",
        framework: spec.framework,
        buildCommand: spec.buildCommand,
        startCommand: spec.startCommand,
        outputDir: spec.outputDir,
        rootDir: ".",
        userId: user.id,
      },
    });

    for (const seed of DEPLOYMENTS[spec.key] ?? []) {
      const createdAt = new Date(now - minutes(seed.ago));
      const settled = !ACTIVE.includes(seed.status);

      const deployment = await prisma.deployment.create({
        data: {
          projectId: project.id,
          status: seed.status,
          commitSha: seed.commitSha,
          commitMessage: seed.commitMessage,
          deploymentUrl:
            seed.status === "READY" ? `http://${spec.name}-${seed.commitSha.slice(0, 7)}.localhost:8081` : null,
          framework: spec.framework,
          packageManager: "npm",
          buildCommand: spec.buildCommand,
          outputDir: spec.outputDir,
          buildDurationMs: seed.buildMs ?? null,
          errorMessage: seed.error ?? null,
          attempts: 1,
          /*
           * Unfinished deployments get a long lease held by a fake worker.
           *
           * Without it the real worker would adopt them: the backend's reconciler
           * re-enqueues any QUEUED deployment older than a minute, and the worker then
           * tries to clone a repository that does not exist and marks the build FAILED.
           * A held lease keeps a seeded build sitting in its stage, which is the point.
           * (This is also why nothing is seeded as QUEUED -- that is the one state the
           * reconciler looks for, lease or not.)
           */
          workerId: settled ? null : "seed-dev",
          claimedAt: settled ? null : createdAt,
          leaseExpiresAt: settled ? null : new Date(now + 24 * 60 * 60_000),
          deploymentType: spec.outputDir ? "STATIC" : "RUNTIME",
          startedAt: createdAt,
          finishedAt: settled ? new Date(createdAt.getTime() + (seed.buildMs ?? 45_000)) : null,
          createdAt,
          updatedAt: createdAt,
        },
      });

      deploymentCount++;

      for (const log of seed.logs) {
        await prisma.deploymentLog.create({
          data: {
            deploymentId: deployment.id,
            stage: log.stage,
            level: log.level ?? "INFO",
            message: log.message,
            createdAt: new Date(createdAt.getTime() + log.at),
          },
        });
        logCount++;
      }
    }

    console.log(`  ${spec.name} (${spec.framework})`);
  }

  console.log(
    `\nSeeded ${PROJECTS.length} projects, ${deploymentCount} deployments, ${logCount} log lines for ${email}.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
