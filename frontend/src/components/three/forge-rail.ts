import { CatmullRomCurve3, Vector3 } from "three";

import { PIPELINE } from "../../lib/pipeline";

/*
 * The shape of the rail. Geometry only -- the status mapping lives in `forge-state.ts`,
 * which imports no three.js so it can be used outside the lazy <Canvas> chunk.
 */

/** Half the rail's width in world units, for fitting it to the canvas. */
export const RAIL_HALF_WIDTH = 4.6;

/** One control point per pipeline stage, with a gentle wave so the rail reads as 3D. */
const ANCHORS: Vector3[] = PIPELINE.map((_, index) => {
  const t = index / (PIPELINE.length - 1); // 0 … 1
  return new Vector3(
    -RAIL_HALF_WIDTH + t * RAIL_HALF_WIDTH * 2,
    Math.sin(t * Math.PI * 2) * 0.22,
    Math.cos(t * Math.PI * 1.4) * 0.3,
  );
});

export const RAIL = new CatmullRomCurve3(ANCHORS, false, "catmullrom", 0.5);
