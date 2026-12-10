import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { motion } from "motion/react";

import { Wordmark } from "../components/Logo";
import { Caret, SplitText, useTypedLines } from "../components/motion";
import { GlobeCanvas } from "../components/three";
import { Button, ErrorBox, Field, Input } from "../components/ui";
import { fadeUp } from "../lib/motion";
import { login, register } from "../lib/session";
import { useTheme } from "../lib/theme";

// ============================================
// SHELL: form on the left, a build in progress on the right
// ============================================

const SAMPLE_LOG: { stage: string; color: string; text: string }[] = [
  { stage: "clone", color: "var(--h-rust)", text: "Cloning acme/storefront @ main" },
  { stage: "build", color: "var(--h-ember)", text: "npm ci · 312 packages installed" },
  { stage: "build", color: "var(--h-ember)", text: "next build · compiled in 41s" },
  { stage: "deploy", color: "var(--h-amber)", text: "Container started on :3000" },
  { stage: "health", color: "var(--h-gold)", text: "GET / → 200 OK" },
  { stage: "ready", color: "var(--h-cool)", text: "https://6a1f9c0e…yourdomain.dev" },
];

/*
 * The build log types itself out and loops. It is the one place on the page where the
 * product's actual behaviour -- a build streaming to you line by line -- can be shown
 * rather than described, so it is worth more than any amount of copy.
 */
function TypedBuildLog() {
  const typed = useTypedLines(
    SAMPLE_LOG.map((line) => line.text),
    { charMs: 16, linePauseMs: 300, loopPauseMs: 3200 },
  );

  return (
    <div
      className="rounded-xl border border-white/10 bg-black/55 p-4 font-mono text-[12.5px] leading-6 backdrop-blur-[2px]"
      aria-hidden="true"
    >
      {SAMPLE_LOG.map((line, index) => {
        const done = index < typed.line || typed.settled;
        const active = index === typed.line && !typed.settled;

        // Lines that have not started yet keep their row height, so the panel never
        // changes size and nothing below it jumps as the log fills in.
        if (!done && !active) {
          return <div key={index} className="h-6" />;
        }

        return (
          <div key={index} className="grid grid-cols-[3.5rem_1fr] gap-3 text-muted">
            <motion.span
              initial={{ opacity: 0, x: -4 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.18 }}
              style={{ color: line.color }}
            >
              {line.stage}
            </motion.span>
            <span className={done ? "truncate forge-line-settle" : "truncate"}>
              {done ? line.text : line.text.slice(0, typed.chars)}
              {active && <Caret />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function BrandPanel() {
  return (
    <div
      data-theme="dark"
      className="relative hidden overflow-hidden border-l border-line bg-sunken text-fg lg:block"
    >
      {/* The planet fills the panel and is draggable anywhere it is not covered. */}
      <GlobeCanvas className="absolute inset-0" />

      {/*
        Scrims. The copy has to stay readable wherever the globe happens to have rotated
        to, and a plain drop shadow over a moving starfield looks grubby; fading the
        panel's own background back in at the top and bottom does not.
      */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-sunken via-sunken/75 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-gradient-to-t from-sunken via-sunken/85 to-transparent"
      />

      {/*
        pointer-events-none on the whole copy layer, re-enabled only where something is
        genuinely interactive. Without it this full-height flex container would swallow
        every drag before the canvas ever saw it.
      */}
      <div className="pointer-events-none relative flex h-full flex-col justify-between p-12">
        <div className="max-w-md">
          <h2 className="text-[40px] leading-[1.08] font-semibold tracking-[-0.03em]">
            <SplitText delay={0.15}>Import a repository. Get a live URL.</SplitText>
          </h2>
          <motion.p
            variants={fadeUp}
            initial="hidden"
            animate="show"
            transition={{ delay: 0.75 }}
            className="mt-4 text-[15px] leading-relaxed text-muted"
          >
            Push to main. ForgeDeploy builds it, serves it, and puts it on the edge.
          </motion.p>
        </div>

        <motion.div
          variants={fadeUp}
          initial="hidden"
          animate="show"
          transition={{ delay: 0.95 }}
          className="space-y-3"
        >
          <div className="flex w-fit items-center gap-2 rounded-full bg-black/45 px-3 py-1 font-mono text-[11px] tracking-[0.18em] text-muted uppercase backdrop-blur-[2px]">
            <span className="size-1.5 animate-pulse rounded-full bg-cool" />
            Deploying worldwide
          </div>

          <TypedBuildLog />
        </motion.div>
      </div>
    </div>
  );
}

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  const [, toggleTheme] = useTheme();

  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Wordmark />
          <Button variant="ghost" size="sm" onClick={toggleTheme}>
            Theme
          </Button>
        </div>

        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-[32px] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
          <p className="mt-2 mb-8 text-sm text-muted">{subtitle}</p>
          {children}
          <p className="mt-8 text-sm text-muted">{footer}</p>
        </div>
      </div>

      <BrandPanel />
    </div>
  );
}

/** Only allow same-site paths as a post-login redirect target. */
function safeRedirect(target: string | undefined): string {
  return target && target.startsWith("/") && !target.startsWith("//") ? target : "/";
}

// ============================================
// LOGIN
// ============================================

export function LoginPage({ redirect }: { redirect?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      await login(email, password);
      router.history.push(safeRedirect(redirect));
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthShell
      title="Log in"
      subtitle="Welcome back. Your projects are where you left them."
      footer={
        <>
          New here?{" "}
          <Link to="/register" className="font-medium text-fg underline-offset-4 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" loading={pending} className="w-full">
          Log in
        </Button>
      </form>
    </AuthShell>
  );
}

// ============================================
// REGISTER
// ============================================

export function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      await register(name.trim(), email, password);
      await login(email, password);
      router.history.push("/");
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Connect GitHub next, then import your first repository."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" search={{ redirect: undefined }} className="font-medium text-fg underline-offset-4 hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name (optional)">
          <Input autoComplete="name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <Input
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" loading={pending} className="w-full">
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}
