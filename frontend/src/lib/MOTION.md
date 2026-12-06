# Motion — the 2D animation layer, explained through this app

The globe and the forge strip are 3D (see `src/components/three/README.md`). Everything
else that moves — pages arriving, cards staggering in, a hover lift — is this layer. It
is one small library and about fifty lines of shared tokens.

The library is **`motion`** (`motion/react`), the successor to Framer Motion. Same API,
same people, new package name.

```
src/lib/motion.ts              the tokens: curve, durations, variants  ← the design system
src/main.tsx                   <MotionConfig reducedMotion="user">     ← the global switch
src/components/motion/         the reusable effects (§8)
src/components/AppLayout.tsx   route transitions
src/pages/AuthPages.tsx        split headline + a build log that types itself
src/pages/ProjectsPage.tsx     staggered grid, animated filtering, cursor spotlight
src/pages/NewProjectPage.tsx   step rail, step transitions, animated disclosure
src/pages/DeploymentPage.tsx   a staggered column
```

---

## 1. Why tokens, not inline numbers

The instinct is to write `transition={{ duration: 0.3 }}` where you need it. Do that in
twenty places and you get twenty slightly different animations: one view eases over
180ms, the next over 500ms. That difference is exactly what makes an interface feel
improvised rather than designed.

So `motion.ts` exports a curve, three durations and a spring, and nothing in the app
writes its own:

```ts
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const DURATION = { fast: 0.16, base: 0.28, slow: 0.45 } as const;
```

`EASE_OUT` is a cubic-bezier: fast start, gentle settle. It is deliberately the *same*
curve as the `heat-rise` keyframe in `index.css`, so the CSS animations and the JS
animations agree with each other. Mixing curves between the two is a subtle way to make
a page feel slightly wrong without anyone being able to say why.

**Durations are shorter than they feel like they should be.** 280ms for an entrance
reads as "responsive". 500ms reads as "slow app". When in doubt, go faster.

---

## 2. The one idea: variants

A **variant** is a named visual state. You declare the states once and then refer to
them by name:

```ts
export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 10 },
  show:   { opacity: 1, y: 0,  transition: { duration: DURATION.base, ease: EASE_OUT } },
  exit:   { opacity: 0, y: -6, transition: { duration: DURATION.fast, ease: "easeIn" } },
};
```

```tsx
<motion.div variants={fadeUp} initial="hidden" animate="show" />
```

`initial` is where it starts, `animate` is where it goes. The library interpolates every
property that differs. You never write a keyframe or a timer.

Note that `exit` uses `easeIn` while `show` uses `EASE_OUT`. Things arriving should
decelerate into place; things leaving should accelerate away. Using the same curve for
both makes exits feel sluggish.

### Why `y: 10` and not `y: 40`

Small travel reads as the element *settling*. Large travel reads as the element *flying
in*, which is a much louder effect and gets tiring on a page you look at every day. 8–12
pixels is the range where it registers as quality rather than as an animation.

---

## 3. Variants propagate to children — this is the whole trick

This is the part that is genuinely clever and non-obvious. When a `motion` element has
variants, **its `motion` descendants inherit the state name**. The parent says "show",
and every child looks up its own `show` variant.

Which means a staggered list needs no indices, no delays, no `setTimeout`:

```tsx
<motion.div variants={staggerChildren()} initial="hidden" animate="show">
  {projects.map((p) => (
    <motion.div key={p.id} variants={fadeUp}>   {/* no initial/animate here */}
      <ProjectCard project={p} />
    </motion.div>
  ))}
</motion.div>
```

The parent's variant carries no visual properties at all — only timing instructions:

```ts
export function staggerChildren(stagger = 0.045, delay = 0.02): Variants {
  return {
    hidden: {},
    show: { transition: { staggerChildren: stagger, delayChildren: delay } },
  };
}
```

`staggerChildren: 0.045` means each child starts 45ms after the one before it.

**45ms is deliberate.** At 150ms a grid of eight cards takes 1.2 seconds to finish
arriving, and the user is sitting there watching the page assemble itself. The stagger
should be felt, not watched. Multiply your stagger by the number of items before you
pick it.

---

## 4. Exits need `AnimatePresence`

React removes a component from the DOM the moment it stops being rendered. There is no
"about to unmount" hook you can animate in. `AnimatePresence` solves this by keeping the
old subtree mounted until its `exit` animation finishes:

```tsx
<AnimatePresence mode="wait" initial={false}>
  <motion.div key={pathname} variants={pageIn} initial="hidden" animate="show" exit="exit">
    <Outlet />
  </motion.div>
</AnimatePresence>
```

Three things are doing work here:

- **`key={pathname}`** — AnimatePresence only notices a change when the key changes. The
  key *is* the identity of the page.
- **`mode="wait"`** — the outgoing page finishes leaving before the incoming one starts.
  Without it they cross-fade on top of each other and the layout jumps.
- **`initial={false}`** — skip the entrance on first paint. Otherwise the app fades in
  every single time you load it, which is a tax on every visit for one moment of charm.

### The key is `pathname`, not the whole location

`useRouterState({ select: (s) => s.location.pathname })` deliberately drops the search
params. The project page keeps its tab in `?tab=settings`, so keying on the full URL
would replay the whole page transition every time you click Deployments → Environment →
Settings. Tabs should feel instant; route changes should feel like navigation. Choosing
what goes in the key *is* choosing what counts as "a new page".

Note the `select` function too: it makes the component re-render only when the pathname
changes, not on every router state update. Subscribing to less is free performance.

---

## 5. Reduced motion is one line

```tsx
<MotionConfig reducedMotion="user">
  <RouterProvider router={router} />
</MotionConfig>
```

With `"user"`, the library reads the OS `prefers-reduced-motion` setting and drops
transforms — opacity still animates, movement does not. Everything under the provider
obeys it. No per-component checks.

This matters: motion-triggered vertigo is real, and the people affected have already
told their operating system about it. Honouring that costs one line.

The 3D scenes need the equivalent, but they can't get it for free — a `<Canvas>` is not
a motion component. That is what `usePrefersReducedMotion()` in `src/lib/hooks.ts` is
for; the globe and the forge strip render a still frame when it returns true.

---

## 6. `whileHover` and springs

```tsx
<motion.div variants={fadeUp} whileHover={{ y: -4 }} transition={spring}>
```

`whileHover` is a gesture variant — the library handles enter and leave for you, and it
interrupts cleanly if you leave mid-animation, which is the thing CSS transitions get
subtly wrong.

The hover uses `spring`, not a duration, and that choice is not arbitrary:

| | use |
|---|---|
| **Duration + easing** | things on a schedule — entrances, page changes, anything choreographed |
| **Spring** | things responding to *you* — hovers, drags, presses |

A spring has no fixed length; it settles based on physics. That is what makes a hover
feel like you are touching something rather than triggering a clip.

```ts
export const spring: Transition = { type: "spring", stiffness: 420, damping: 32, mass: 0.7 };
```

High stiffness = snappy. Damping near 32 at this stiffness = essentially no overshoot.
Drop damping to 12 and watch it bounce — useful to feel once, rarely what you want in a
dashboard.

---

## 7. When not to animate

The hard part of motion design is restraint. Things deliberately *not* animated here:

- **Tab switches** inside the project page. Covered above — they are not navigation.
- **Log lines** streaming into `LogViewer`. Animating rows that arrive several per
  second produces visual noise and a scroll position that fights the user.
- **Status badges** changing state. The forge strip already carries that change
  expressively; doing it twice makes the page feel busy.
- **Anything that moves while you are reading it.** If content can shift under a
  cursor or a caret, it should not animate.

A good filter: animation should explain a change that already happened (something
arrived, something moved, something is working). If it is not explaining anything, it is
decoration, and decoration gets old by the tenth viewing.

---

## 8. The effects in `src/components/motion/`

Five pieces, each solving a problem that comes up again. Read the file alongside this —
every one has a comment explaining the bit that is not obvious.

| Component | Where it is | The idea worth stealing |
|---|---|---|
| `SplitText` | the login headline | reveal per word, with the real string in `aria-label` |
| `useTypedLines` + `Caret` | the login build log | one clock, state **derived** from elapsed time |
| `CountUp` | the project count | a MotionValue as a child writes to the DOM, not through React |
| `Disclosure` | Build settings | animating to `height: "auto"` |
| `Spotlight` | project cards | pointer tracking with zero React renders |

Three of those share one principle, and it is the thing to take away from this folder:
**keep high-frequency animation out of the React render cycle.** A `pointermove`
handler that calls `setState` re-renders a component tree on every mouse event. A
counter that animates through state re-renders sixty times a second. MotionValues
sidestep all of it — they write directly to the element's style, and React renders the
component once.

### The typing effect, and why it is not a chain of timers

The obvious way to type text is a `setTimeout` per character that schedules the next
one. It works on your machine and breaks on someone else's: background tabs throttle
timers, React 19 StrictMode mounts effects twice so two chains race each other, and a
re-render mid-chain resumes in the wrong place.

`useTypedLines` instead runs one `requestAnimationFrame` loop and *derives* the visible
state from elapsed time:

```ts
const elapsed = (now - start) % totalMs;   // looping is free
// ...which line that lands in, and how many of its characters are visible
```

Nothing accumulates, so nothing drifts. A dropped frame is invisible, a tab that was
asleep catches up, and looping is a modulo. It also re-renders only when the visible
output actually changes — at 60 Hz with 16 ms per character you would otherwise render
three times per new letter for no reason.

Same family of reasoning as the delta-scaled smoothing in the forge strip (3D notes
§9): **compute from time, don't accumulate per frame.**

## 9. Libraries I looked at and did not use

The brief was "import whatever you find". Here is what was considered and why the
answer was mostly no — the reasoning matters more than the verdicts, because the next
library will be a new one.

**GSAP + SplitText.** The industry standard for text animation, and genuinely excellent.
Rejected because it is a *second animation engine*: ~70 kB next to the 155 kB of
`motion` we already pay for, with its own timeline model, its own easing names and its
own React integration (`useGSAP`). Two engines means every future animation starts with
"which one?", and they cannot coordinate with each other. What GSAP actually sells for
a headline is line-splitting that survives resize, which a two-line heading does not
need. `SplitText.tsx` is 60 lines.

**`@number-flow/react`.** Lovely library — animates each digit column like an odometer,
MIT, handles locale formatting and reduced motion. Rejected only because the numbers
here are a project count and a build duration. `CountUp.tsx` is 30 lines using the
`useSpring` we already have. Reach for NumberFlow if a real metrics dashboard appears.

**`canvas-confetti`.** Rejected on taste, not technique. A burst of coloured paper has
nothing to do with a product whose whole visual language is heated steel. The equivalent
moment — a deploy going green — already has the forge strip and its ember burst, which
says the same thing in the product's own voice. An effect that does not belong to the
design is just noise, however nice it looks on its own.

**The View Transitions API.** Same-document transitions are now Baseline across Chrome,
Safari and Firefox, and for a fresh project this would be a serious contender for route
changes — it is browser-native and needs no library. We already have `AnimatePresence`
doing that job well, and the two fight over the same moment, so switching would be churn
rather than improvement. Worth knowing it exists; worth revisiting if `motion` ever
comes out of the bundle.

The pattern: **a dependency has to buy more than it costs, and "it costs" includes the
second mental model it adds.** All the work above added about 10 kB to the bundle and no
new packages.

## 10. Things to try

Roughly easiest first:

1. **Break the stagger.** Set `staggerChildren(0.3)` on the projects grid, load it, and
   watch how quickly polish becomes a wait.
2. **Remove `mode="wait"`** from `AppLayout` and navigate. The overlap is instructive.
3. **`staggerDirection: -1`** in the stagger variant — the list arrives bottom-up.
4. **Add `layout` to the project cards** (`<motion.div layout>`). Then sort the list and
   watch the cards slide to their new positions. The library diffs the before/after
   geometry and animates the difference; you change nothing else. This is the single
   most impressive thing in the library and it is one prop.
5. **Animate a number.** `useSpring` + `useTransform` on the build-duration value, so
   "1m 3s" counts up when it lands.
6. **Scroll-linked motion.** `useScroll` gives you a 0→1 progress value; feed it into
   the globe's camera or a parallax header.
7. **Type something else.** `useTypedLines` takes any string array — point it at a real
   deployment's logs on the deployment page and the effect stops being decoration.
8. **Spotlight on anything.** `<Spotlight/>` only needs a `relative` parent. Try it on
   the deployment page's hero card with `color="var(--h-cool)"`.
9. **Break the spotlight on purpose.** Replace its MotionValues with `useState` and
   watch the React DevTools profiler light up on every mouse move. That contrast is the
   whole lesson of §8.

### Reference

- motion for React — <https://motion.dev/docs/react>
- Variants and propagation — <https://motion.dev/docs/react-animation#variants>
- `AnimatePresence` — <https://motion.dev/docs/react-animate-presence>
- Layout animations — <https://motion.dev/docs/react-layout-animations>
