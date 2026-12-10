import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";

import { Disclosure } from "../components/motion";
import {
  ArrowLeftIcon,
  Badge,
  BoltIcon,
  Button,
  Card,
  Checkbox,
  Crumbs,
  EmptyState,
  ErrorBox,
  Field,
  GitHubIcon,
  Input,
  LockIcon,
  Loading,
  PageHeader,
  SearchIcon,
  Select,
  Skeleton,
  cx,
} from "../components/ui";
import { apiData } from "../lib/api";
import { timeAgo } from "../lib/format";
import { DURATION, EASE_OUT, fadeUp, spring, staggerChildren } from "../lib/motion";
import {
  useConnectGitHub,
  useCreateProject,
  useGitHubAccount,
  useGitHubRepositories,
} from "../lib/queries";
import type { GitHubRepository, ProjectFramework } from "../lib/types";

const PER_PAGE = 30;

// ============================================
// STEP RAIL
// ============================================

const STEPS = ["Choose a repository", "Configure and deploy"];

/*
 * Two steps and a bar that heats as you cross it -- the same steel-to-ember ramp the
 * deployment pipeline uses, so "progress" looks the same everywhere in the product.
 *
 * The bar is a single element scaled on the X axis rather than a width animation:
 * transforms are composited on the GPU, width is not, and a width animation on a
 * gradient re-rasterises the gradient on every frame.
 */
function StepRail({ current }: { current: number }) {
  return (
    <ol className="mb-6 flex items-center gap-3" aria-label="Import progress">
      {STEPS.map((label, index) => {
        const done = index < current;
        const active = index === current;

        return (
          <li key={label} className="flex items-center gap-3">
            <div className="flex items-center gap-2.5">
              <motion.span
                aria-hidden="true"
                animate={{
                  backgroundColor: done || active ? "var(--h-ember)" : "var(--color-raised)",
                  scale: active ? 1 : 0.82,
                }}
                transition={spring}
                className="grid size-6 place-items-center rounded-full text-[11px] font-semibold text-black"
              >
                {done ? "✓" : index + 1}
              </motion.span>
              <span
                className={cx(
                  "text-sm transition-colors",
                  active ? "font-medium text-fg" : "text-muted",
                )}
              >
                {label}
              </span>
            </div>

            {index < STEPS.length - 1 && (
              <span aria-hidden="true" className="relative h-px w-12 overflow-hidden bg-line">
                <motion.span
                  initial={false}
                  animate={{ scaleX: done ? 1 : 0 }}
                  transition={{ duration: DURATION.slow, ease: EASE_OUT }}
                  style={{ transformOrigin: "left center" }}
                  className="absolute inset-0 bg-ember"
                />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ============================================
// PAGE
// ============================================

export function NewProjectPage() {
  const account = useGitHubAccount();
  const connect = useConnectGitHub();
  const [selected, setSelected] = useState<GitHubRepository | null>(null);

  if (account.isPending) return <Loading />;

  if (!account.data) {
    return (
      <>
        <PageHeader title="Import a repository" />
        <ErrorBox error={account.error} />
        <EmptyState
          icon={<GitHubIcon />}
          title="Connect GitHub first"
          description="ForgeDeploy needs access to your repositories to clone and build them."
          action={
            <Button loading={connect.isPending} onClick={() => connect.mutate()}>
              <GitHubIcon /> Connect GitHub
            </Button>
          }
        />
      </>
    );
  }

  return (
    <>
      <Crumbs items={[<Link to="/">Projects</Link>, selected ? "Configure project" : "Import a repository"]} />
      <StepRail current={selected ? 1 : 0} />

      {/*
        mode="wait" so the outgoing step is gone before the next arrives: these two
        panels are different heights, and cross-fading them makes the page jump.
      */}
      <AnimatePresence mode="wait" initial={false}>
        {selected ? (
          <motion.div
            key="configure"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: DURATION.base, ease: EASE_OUT }}
          >
            <ConfigureProject repository={selected} onBack={() => setSelected(null)} />
          </motion.div>
        ) : (
          <motion.div
            key="pick"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: DURATION.base, ease: EASE_OUT }}
          >
            <RepositoryPicker onSelect={setSelected} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

// ============================================
// STEP 1: PICK A REPOSITORY
// ============================================

function RepositoryPicker({ onSelect }: { onSelect: (repo: GitHubRepository) => void }) {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("");
  const repos = useGitHubRepositories(page, true);

  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return (repos.data ?? []).filter((repo) => !term || repo.fullName.toLowerCase().includes(term));
  }, [repos.data, filter]);

  return (
    <>
      <PageHeader
        title="Import a repository"
        description="Static sites (Vite, React, Vue, Angular), Next.js apps and Node.js servers are supported."
      />

      <Card className="overflow-hidden">
        <div className="border-b border-line p-4">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
            <Input
              placeholder="Filter repositories on this page"
              aria-label="Filter repositories"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        {repos.isPending && (
          <div className="space-y-px">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[4.25rem] rounded-none" />
            ))}
          </div>
        )}
        <div className="p-4 empty:hidden">
          <ErrorBox error={repos.error} />
        </div>

        {/*
          `layout` on each row is what makes filtering feel good: motion measures where
          every row was before the list changed and where it is after, then animates the
          difference. Rows that survive the filter slide up into the gaps instead of
          teleporting. It costs a measure pass per row, which is why it is on the <li>
          and not on everything inside it.
        */}
        <motion.ul
          variants={staggerChildren(0.035)}
          initial="hidden"
          animate="show"
          className="divide-y divide-line"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {visible.map((repo) => (
              <motion.li
                key={repo.id}
                layout
                variants={fadeUp}
                exit={{ opacity: 0, scale: 0.97, transition: { duration: DURATION.fast } }}
                transition={spring}
                whileHover={{ x: 4 }}
                className="flex items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-raised"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <img
                    src={repo.ownerAvatarUrl}
                    alt=""
                    loading="lazy"
                    className="size-9 shrink-0 rounded-full ring-1 ring-line"
                  />
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 truncate text-sm font-medium">
                      <span className="truncate">{repo.fullName}</span>
                      {repo.private && (
                        <Badge>
                          <LockIcon className="mr-1 size-3" /> Private
                        </Badge>
                      )}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {[repo.language, `updated ${timeAgo(repo.updatedAt)}`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={() => onSelect(repo)}>
                  Import
                </Button>
              </motion.li>
            ))}
          </AnimatePresence>
        </motion.ul>

        {repos.data && visible.length === 0 && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="px-5 py-10 text-center text-sm text-muted"
          >
            No repositories on this page match.
          </motion.p>
        )}

        <div className="flex items-center justify-between border-t border-line px-5 py-3 text-sm text-muted">
          <span>Page {page}</span>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={(repos.data?.length ?? 0) < PER_PAGE || repos.isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      </Card>
    </>
  );
}

// ============================================
// STEP 2: CONFIGURE AND CREATE
// ============================================

const FRAMEWORK_OPTIONS: { value: ProjectFramework; label: string }[] = [
  { value: "vite", label: "Vite / static site" },
  { value: "nextjs", label: "Next.js" },
  { value: "node", label: "Node.js server" },
];

function ConfigureProject({ repository, onBack }: { repository: GitHubRepository; onBack: () => void }) {
  const navigate = useNavigate();
  const createProject = useCreateProject();

  const [name, setName] = useState(repository.name);
  const [branch, setBranch] = useState(repository.defaultBranch);
  const [rootDir, setRootDir] = useState(".");
  const [framework, setFramework] = useState<"" | ProjectFramework>("");
  const [buildCommand, setBuildCommand] = useState("");
  const [startCommand, setStartCommand] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [deployNow, setDeployNow] = useState(true);

  const isServer = framework === "nextjs" || framework === "node";

  const submit = async (event: FormEvent) => {
    event.preventDefault();

    const project = await createProject.mutateAsync({
      name: name.trim(),
      repository: repository.fullName,
      repositoryId: String(repository.id),
      branch: branch.trim(),
      rootDir: rootDir.trim() || ".",
      framework: framework || null,
      buildCommand: buildCommand.trim() || null,
      startCommand: isServer ? startCommand.trim() || null : null,
      outputDir: outputDir.trim() || null,
    });

    if (deployNow) {
      try {
        const { deployment } = await apiData<{ deployment: { id: string } }>(
          `/projects/${project.id}/deployments`,
          { method: "POST", body: {} },
        );

        await navigate({ to: "/deployments/$deploymentId", params: { deploymentId: deployment.id } });
        return;
      } catch {
        // The project exists; fall through to its page, where Deploy shows the error.
      }
    }

    await navigate({ to: "/projects/$projectId", params: { projectId: project.id }, search: { tab: undefined } });
  };

  return (
    <>
      <PageHeader
        title="Configure project"
        description={
          <span className="inline-flex items-center gap-2 font-mono text-[13px]">
            <GitHubIcon className="size-3.5" /> {repository.fullName}
          </span>
        }
        actions={
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeftIcon /> Choose another
          </Button>
        }
      />

      <Card className="max-w-2xl p-6">
        <motion.form
          variants={staggerChildren(0.05, 0.1)}
          initial="hidden"
          animate="show"
          onSubmit={(e) => void submit(e).catch(() => undefined)}
          className="space-y-5"
        >
          <motion.div variants={fadeUp}>
            <Field label="Project name">
              <Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </motion.div>

          <motion.div variants={fadeUp} className="grid gap-5 sm:grid-cols-2">
            <Field label="Branch" hint="Pushes to this branch deploy once a webhook is set up.">
              <Input required value={branch} onChange={(e) => setBranch(e.target.value)} />
            </Field>
            <Field label="Root directory" hint="Folder containing package.json.">
              <Input value={rootDir} onChange={(e) => setRootDir(e.target.value)} placeholder="." />
            </Field>
          </motion.div>

          <motion.div variants={fadeUp}>
            <Disclosure
              summary={
                <span>
                  Build settings <span className="font-normal text-muted">· detected automatically when empty</span>
                </span>
              }
            >
              <Field label="Framework">
                <Select value={framework} onChange={(e) => setFramework(e.target.value as "" | ProjectFramework)}>
                  <option value="">Auto-detect</option>
                  {FRAMEWORK_OPTIONS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Build command" hint="Default: the build script of your package manager.">
                <Input value={buildCommand} onChange={(e) => setBuildCommand(e.target.value)} placeholder="npm run build" />
              </Field>

              {/*
                Swapping these two fields is a change of meaning, not just of label, so
                it gets a crossfade rather than a silent re-render. mode="wait" keeps
                the panel from briefly showing both and growing by a row.
              */}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={isServer ? "start" : "output"}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: DURATION.fast, ease: EASE_OUT }}
                >
                  {isServer ? (
                    <Field label="Start command" hint="Default: npm start.">
                      <Input value={startCommand} onChange={(e) => setStartCommand(e.target.value)} placeholder="npm start" />
                    </Field>
                  ) : (
                    <Field label="Output directory" hint="Default depends on the framework, for example dist for Vite.">
                      <Input value={outputDir} onChange={(e) => setOutputDir(e.target.value)} placeholder="dist" />
                    </Field>
                  )}
                </motion.div>
              </AnimatePresence>
            </Disclosure>
          </motion.div>

          <motion.div variants={fadeUp}>
            <Checkbox label="Deploy right after creating" checked={deployNow} onChange={(e) => setDeployNow(e.target.checked)} />
          </motion.div>

          <ErrorBox error={createProject.error} />

          <motion.div variants={fadeUp}>
            <Button type="submit" loading={createProject.isPending}>
              <BoltIcon /> {deployNow ? "Create and deploy" : "Create project"}
            </Button>
          </motion.div>
        </motion.form>
      </Card>
    </>
  );
}
