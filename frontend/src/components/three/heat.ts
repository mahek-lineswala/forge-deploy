import { Color } from "three";

import { PIPELINE, type PipelineStep } from "../../lib/pipeline";

/*
 * The product's colour story, as numbers.
 *
 * The same ramp as --h-steel … --h-cool in index.css. A shader has no access to the DOM,
 * so the CSS variables cannot be read here; these also need to exist as numbers in order
 * to interpolate between them. The brand panel is pinned to data-theme="dark", so they
 * never need to change with the theme.
 */
export const HEAT_HEX: Record<PipelineStep, string> = {
  QUEUED: "#66728a", // steel  — cold metal, nothing has happened yet
  CLONING: "#c2483d", // rust   — first heat
  BUILDING: "#f26a2a", // ember  — the hottest, longest stage
  DEPLOYING: "#f6a823", // amber
  HEALTH_CHECK: "#ffd36b", // gold   — brightest, just before it sets
  READY: "#2fd49b", // mint   — cooled, finished, live
};

/** The ramp as three.js Colors, in pipeline order. */
export const HEAT_COLORS: Color[] = PIPELINE.map((step) => new Color(HEAT_HEX[step]));

/** Colour at any point along the ramp, 0 = steel … 1 = mint. */
export function heatAt(t: number, target = new Color()): Color {
  const clamped = Math.min(Math.max(t, 0), 1);
  const scaled = clamped * (HEAT_COLORS.length - 1);
  const index = Math.min(Math.floor(scaled), HEAT_COLORS.length - 2);

  return target.copy(HEAT_COLORS[index]!).lerp(HEAT_COLORS[index + 1]!, scaled - index);
}
