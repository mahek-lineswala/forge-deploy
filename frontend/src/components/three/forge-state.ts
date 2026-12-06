import { PIPELINE, stepIndex } from "../../lib/pipeline";
import type { DeploymentStatus } from "../../lib/types";
import type { PipelineStep } from "../../lib/pipeline";

/*
 * Where a deployment sits along the build, as a plain number.
 *
 * This module deliberately imports no three.js. `<ForgeStrip/>` is rendered eagerly on
 * the deployment page -- only the <Canvas> under it is lazy -- so anything this file
 * touches lands in the main bundle. Importing a single Vector3 here costs every visitor
 * 400 kB of renderer they may never use. See README section 8.
 */

/**
 * Each stage's position along the rail, 0-1.
 *
 * Note the direction of this dependency: a stage is defined as a *fraction of the
 * journey*, and the rail is then asked where that fraction lands in 3D
 * (`RAIL.getPointAt(STAGE_AT[i])`). Doing it the other way round -- placing anchors and
 * then searching the curve for them -- is what the first version did, and it meant the
 * markers and the billet could disagree whenever the curve changed.
 */
export const STAGE_AT: number[] = PIPELINE.map((_, index) => index / (PIPELINE.length - 1));

export type ForgeMood = "working" | "live" | "failed" | "stopped";

export interface ForgeState {
  /** 0 = nothing has happened, 1 = finished. */
  progress: number;
  mood: ForgeMood;
}

/**
 * Turns a deployment's real status into a place on the rail.
 *
 * This is the whole point of the visual: it is not decoration on a loop, it is the
 * deployment's actual state. A failed build stops exactly where it broke.
 */
export function forgeStateFor(status: DeploymentStatus, failedAt?: PipelineStep | null): ForgeState {
  const index = stepIndex(status);

  if (index !== -1) {
    return {
      progress: STAGE_AT[index] ?? 0,
      mood: status === "READY" ? "live" : "working",
    };
  }

  if (status === "FAILED") {
    const at = failedAt ? stepIndex(failedAt) : -1;
    return { progress: at === -1 ? 0.45 : (STAGE_AT[at] ?? 0.45), mood: "failed" };
  }

  // CANCELLED, SUPERSEDED
  return { progress: status === "SUPERSEDED" ? 1 : 0.4, mood: "stopped" };
}
