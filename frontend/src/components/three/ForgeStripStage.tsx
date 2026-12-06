import { Canvas } from "@react-three/fiber";

import type { ForgeState } from "./forge-state";
import { ForgeStripScene } from "./ForgeStripScene";

/*
 * The WebGL surface for the deployment page's forge.
 *
 * As with the globe, this module is the lazy boundary: it is the only file here that
 * imports @react-three/fiber, so three.js stays out of the main bundle.
 */
export default function ForgeStripStage({
  target,
  reducedMotion,
}: {
  target: ForgeState;
  reducedMotion: boolean;
}) {
  return (
    <Canvas
      camera={{ position: [0, 0.1, 4.1], fov: 30 }}
      dpr={[1, 1.75]}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      // Nothing here is interactive, so skip three's pointer raycasting entirely.
      events={undefined}
      frameloop={reducedMotion ? "demand" : "always"}
    >
      <ForgeStripScene target={target} reducedMotion={reducedMotion} />
    </Canvas>
  );
}
