import { Component, Suspense, lazy, type ReactNode } from "react";

import { usePrefersReducedMotion } from "../../lib/hooks";

/*
 * Everything that keeps the globe from becoming a liability: a lazy chunk, a crash
 * guard, and a reduced-motion path. Nothing here imports three.js.
 */

/*
 * three.js, drei and the postprocessing passes are around a megabyte, and the login page
 * is the first thing anyone loads. lazy() moves the canvas and the scene into their own
 * chunk that Vite only fetches once this component mounts, so the form still paints
 * immediately on a slow connection.
 *
 * The import must point at a module that does not appear anywhere in the eager graph --
 * see the note in GlobeStage.tsx.
 */
const GlobeStage = lazy(() => import("./GlobeStage"));

// ============================================
// CRASH GUARD
// ============================================

/*
 * WebGL is not guaranteed: a blocked context, a lost GPU, a machine with it disabled in
 * the browser. None of that should take down the login form, so the canvas is wrapped in
 * an error boundary that simply renders nothing. The panel's copy stays put.
 *
 * Error boundaries still have to be class components -- there is no hook equivalent.
 */
class CanvasBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

// ============================================
// CANVAS
// ============================================

export function GlobeCanvas({ className }: { className?: string }) {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <CanvasBoundary>
      {/*
        No aria-hidden wrapper trickery and no pointer-events-none here: the globe is
        draggable, so it has to receive pointer events. It carries a label for anyone
        tabbing through with a screen reader, and nothing inside it is focusable.
      */}
      <div className={className} role="img" aria-label="A globe showing deployments reaching regions around the world">
        <Suspense fallback={null}>
          <GlobeStage reducedMotion={reducedMotion} />
        </Suspense>
      </div>
    </CanvasBoundary>
  );
}
