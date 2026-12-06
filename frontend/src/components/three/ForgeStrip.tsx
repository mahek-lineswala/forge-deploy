import { Component, Suspense, lazy, type ReactNode } from "react";

import { usePrefersReducedMotion } from "../../lib/hooks";
import { forgeStateFor } from "./forge-state";
import type { PipelineStep } from "../../lib/pipeline";
import type { DeploymentStatus } from "../../lib/types";

/*
 * A live picture of one deployment: where it actually is, and whether it is still
 * moving. Decorative only in the sense that the numbers are also written out in the
 * <PipelineBar/> underneath -- this is the glanceable version.
 */

const ForgeStripStage = lazy(() => import("./ForgeStripStage"));

class CanvasBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    // If WebGL is unavailable the strip simply is not there. Nothing is lost: the
    // pipeline bar below carries the same information as text.
    return this.state.failed ? null : this.props.children;
  }
}

export function ForgeStrip({
  status,
  failedAt,
  className,
}: {
  status: DeploymentStatus;
  failedAt?: PipelineStep | null;
  className?: string;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const target = forgeStateFor(status, failedAt);

  return (
    <CanvasBoundary>
      <div className={className} aria-hidden="true">
        <Suspense fallback={null}>
          <ForgeStripStage target={target} reducedMotion={reducedMotion} />
        </Suspense>
      </div>
    </CanvasBoundary>
  );
}
