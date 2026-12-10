import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";

import { GlobeScene } from "./GlobeScene";

/*
 * The WebGL surface itself.
 *
 * This module is the lazy-loading boundary: it is the *only* place that imports
 * @react-three/fiber, which in turn pulls in three.js. Keeping the <Canvas> here rather
 * than in GlobeCanvas.tsx is what actually keeps three out of the main bundle -- an
 * eager `import { Canvas }` anywhere in the entry graph drags the whole library in with
 * it, however lazily the scene below is loaded.
 */
export default function GlobeStage({ reducedMotion }: { reducedMotion: boolean }) {
  return (
    <Canvas
      camera={{ position: [0, 0.25, 9.5], fov: 38 }}
      // Cap the pixel ratio. Rendering at a 3x ratio on a phone-class GPU costs nine
      // times the pixels of 1x for no visible gain.
      dpr={[1, 1.75]}
      // alpha keeps the canvas transparent, so the panel behind shows through.
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      // With reduced motion the planet is drawn once, still, and the render loop stops
      // entirely -- no spin, no arcs, no battery cost.
      frameloop={reducedMotion ? "demand" : "always"}
    >
      <Suspense fallback={null}>
        <GlobeScene reducedMotion={reducedMotion} />
      </Suspense>
    </Canvas>
  );
}
