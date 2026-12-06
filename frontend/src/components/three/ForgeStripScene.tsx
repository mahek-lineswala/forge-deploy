import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
  ShaderMaterial,
  TubeGeometry,
  Vector3,
} from "three";

import { PIPELINE } from "../../lib/pipeline";
import { RAIL, RAIL_HALF_WIDTH } from "./forge-rail";
import { STAGE_AT, type ForgeState } from "./forge-state";
import { HEAT_COLORS, HEAT_HEX, heatAt } from "./heat";

/*
 * A live view of one deployment, as metal being worked.
 *
 * The rail runs cold ahead of the build and glows through the heat ramp behind it, and
 * the billet sits exactly where the deployment actually is. A failed build stops dead at
 * the stage that broke and goes dark; a live one has cooled to mint.
 */

const HEAT_RGB = HEAT_COLORS.flatMap((c) => [c.r, c.g, c.b]);
const BAD = new Color("#ff6b6b");
const DIM = new Color("#55607a");

// ============================================
// RAIL
// ============================================

const RAIL_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RAIL_FRAGMENT = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uEnergy;   // 1 while working, 0 once the build has stopped
  uniform vec3  uHeat[6];
  uniform vec3  uTint;     // overrides the ramp when a build failed or was stopped
  uniform float uTintMix;

  varying vec2 vUv;

  /*
   * The heat ramp as a chain of mixes rather than uHeat[i]: indexing a uniform array
   * with a value the compiler cannot predict is unsupported on some drivers, and a
   * constant-bounds loop like this is unrolled anyway.
   */
  vec3 heatRamp(float t) {
    float s = clamp(t, 0.0, 1.0) * 5.0;
    vec3 c = uHeat[0];

    for (int i = 0; i < 5; i++) {
      c = mix(c, uHeat[i + 1], clamp(s - float(i), 0.0, 1.0));
    }

    return c;
  }

  void main() {
    float u = vUv.x;
    vec3  hot  = mix(heatRamp(u), uTint, uTintMix);
    vec3  cold = vec3(0.085, 0.10, 0.13);

    float behind = uProgress - u;

    float lit   = smoothstep(0.0, 0.03, behind);
    float head  = exp(-pow(behind / 0.035, 2.0)) * uEnergy;
    float ahead = smoothstep(0.06, 0.0, -behind) * 0.28 * uEnergy;

    // Molten flow down the worked section; still metal once the build stops.
    float flow = 0.5 + 0.5 * sin(u * 46.0 - uTime * 3.2);

    vec3 color = mix(cold, hot, max(lit, ahead));
    color += hot * head * 2.3;
    color += hot * lit * flow * 0.15 * uEnergy;

    // Darken toward the tube's silhouette so it reads as round.
    float round = sin(vUv.y * 3.14159265);

    gl_FragColor = vec4(color, mix(0.42, 1.0, max(lit, head)) * mix(0.5, 1.0, round));
  }
`;

function Rail({ shown }: { shown: React.RefObject<ForgeState> }) {
  const material = useRef<ShaderMaterial>(null);

  const geometry = useMemo(() => new TubeGeometry(RAIL, 360, 0.065, 10, false), []);

  const uniforms = useMemo(
    () => ({
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uEnergy: { value: 1 },
      uHeat: { value: HEAT_RGB },
      uTint: { value: new Color("#ff6b6b") },
      uTintMix: { value: 0 },
    }),
    [],
  );

  useFrame((state) => {
    if (!material.current) return;

    const { progress, mood } = shown.current;

    material.current.uniforms.uProgress!.value = progress;
    material.current.uniforms.uTime!.value = state.clock.elapsedTime;
    material.current.uniforms.uEnergy!.value = mood === "working" ? 1 : 0;
    material.current.uniforms.uTintMix!.value = mood === "failed" ? 0.75 : mood === "stopped" ? 0.85 : 0;
    material.current.uniforms.uTint!.value.copy(mood === "failed" ? BAD : DIM);
  });

  return (
    <mesh geometry={geometry}>
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={RAIL_VERTEX}
        fragmentShader={RAIL_FRAGMENT}
        transparent
        depthWrite={false}
        side={DoubleSide}
      />
    </mesh>
  );
}

// ============================================
// BILLET
// ============================================

/** The deployment itself, sitting at whatever stage it has actually reached. */
function Billet({ shown }: { shown: React.RefObject<ForgeState> }) {
  const group = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const halo = useRef<Mesh>(null);

  const colour = useMemo(() => new Color(), []);
  const point = useMemo(() => new Vector3(), []);

  useFrame((state) => {
    const { progress, mood } = shown.current;

    RAIL.getPointAt(Math.min(Math.max(progress, 0), 1), point);
    group.current?.position.copy(point);

    if (group.current) {
      const spin = mood === "working" ? 1 : 0.12;
      group.current.rotation.x = state.clock.elapsedTime * 0.5 * spin;
      group.current.rotation.y = state.clock.elapsedTime * 0.75 * spin;
    }

    if (mood === "failed") colour.copy(BAD);
    else if (mood === "stopped") colour.copy(DIM);
    else heatAt(progress, colour);

    // Hottest mid-build; a finished deployment has cooled and sits still.
    const pulse = mood === "working" ? 1 + Math.sin(state.clock.elapsedTime * 3.4) * 0.14 : 1;

    if (core.current) {
      const material = core.current.material as MeshBasicMaterial;
      material.color.copy(colour);
      core.current.scale.setScalar(pulse);
    }

    if (halo.current) {
      const material = halo.current.material as MeshBasicMaterial;
      material.color.copy(colour);
      material.opacity = (mood === "working" ? 0.3 : 0.16) * pulse;
      halo.current.scale.setScalar(pulse * 1.05);
    }
  });

  return (
    <group ref={group}>
      <mesh ref={core}>
        <icosahedronGeometry args={[0.17, 3]} />
        <meshBasicMaterial toneMapped={false} />
      </mesh>
      <mesh ref={halo}>
        <icosahedronGeometry args={[0.33, 2]} />
        <meshBasicMaterial transparent blending={AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

// ============================================
// STAGE MARKERS
// ============================================

function StageMarkers({ shown }: { shown: React.RefObject<ForgeState> }) {
  const group = useRef<Group>(null);
  const cold = useMemo(() => new Color("#222a38"), []);
  const scratch = useMemo(() => new Color(), []);

  const positions = useMemo(
    () => STAGE_AT.map((t) => RAIL.getPointAt(t, new Vector3())),
    [],
  );

  // lib/pipeline's STEP_COLOR holds CSS var() strings for the DOM, which a shader cannot
  // resolve; heat.ts carries the same ramp as literals for exactly this reason.
  const colours = useMemo(() => PIPELINE.map((step) => new Color(HEAT_HEX[step])), []);

  useFrame((state) => {
    if (!group.current) return;
    const { progress, mood } = shown.current;

    group.current.children.forEach((child, index) => {
      const at = STAGE_AT[index] ?? 0;
      const reached = progress >= at - 0.001;
      const near = Math.exp(-Math.pow((progress - at) / 0.035, 2)) * (mood === "working" ? 1 : 0);

      if (mood === "failed" && reached && index === PIPELINE.length - 1) scratch.copy(BAD);
      else if (mood === "stopped") scratch.copy(DIM);
      else scratch.copy(colours[index]!);

      const ring = child as Mesh;
      const material = ring.material as MeshBasicMaterial;

      material.color.copy(reached ? scratch : cold);
      material.opacity = (reached ? 0.8 : 0.35) + near * 0.2;

      ring.scale.setScalar(1 + near * 0.6);
      ring.rotation.y = Math.sin(state.clock.elapsedTime * 0.6 + index) * 0.4;
    });
  });

  return (
    <group ref={group}>
      {positions.map((position, index) => (
        <mesh key={index} position={position}>
          <torusGeometry args={[0.2, 0.012, 8, 36]} />
          <meshBasicMaterial transparent toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

// ============================================
// SPARKS
// ============================================

const SPARK_COUNT = 110;

/** Embers thrown off the point of contact, only while the build is actually running. */
function Sparks({ shown }: { shown: React.RefObject<ForgeState> }) {
  const points = useRef<Points>(null);
  const colour = useMemo(() => new Color(), []);
  const head = useMemo(() => new Vector3(), []);

  const { positions, drift, life } = useMemo(() => {
    const positions = new Float32Array(SPARK_COUNT * 3);
    const drift = new Float32Array(SPARK_COUNT * 3);
    const life = new Float32Array(SPARK_COUNT);

    for (let i = 0; i < SPARK_COUNT; i++) {
      life[i] = Math.random();
      drift[i * 3] = (Math.random() - 0.5) * 0.7;
      drift[i * 3 + 1] = 0.3 + Math.random() * 0.8;
      drift[i * 3 + 2] = (Math.random() - 0.5) * 0.7;
    }

    return { positions, drift, life };
  }, []);

  useFrame((_state, delta) => {
    if (!points.current) return;

    const { progress, mood } = shown.current;
    const energy = mood === "working" ? 1 : 0;

    RAIL.getPointAt(Math.min(Math.max(progress, 0), 1), head);

    const array = points.current.geometry.attributes.position!.array as Float32Array;

    for (let i = 0; i < SPARK_COUNT; i++) {
      life[i]! += delta * (0.6 + drift[i * 3 + 1]! * 0.3);

      if (life[i]! > 1) {
        life[i]! = 0;
        drift[i * 3] = (Math.random() - 0.5) * 0.7;
        drift[i * 3 + 1] = 0.3 + Math.random() * 0.8;
        drift[i * 3 + 2] = (Math.random() - 0.5) * 0.7;
      }

      const age = life[i]!;
      array[i * 3] = head.x + drift[i * 3]! * age;
      array[i * 3 + 1] = head.y + drift[i * 3 + 1]! * age - age * age * 0.5; // gravity
      array[i * 3 + 2] = head.z + drift[i * 3 + 2]! * age;
    }

    points.current.geometry.attributes.position!.needsUpdate = true;

    const material = points.current.material as PointsMaterial;
    material.color.copy(heatAt(progress, colour));
    material.opacity = 0.55 * energy;
  });

  return (
    <points ref={points}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.03}
        transparent
        sizeAttenuation
        depthWrite={false}
        blending={AdditiveBlending}
        toneMapped={false}
      />
    </points>
  );
}

// ============================================
// SCENE
// ============================================

export function ForgeStripScene({
  target,
  reducedMotion = false,
}: {
  target: ForgeState;
  reducedMotion?: boolean;
}) {
  /*
   * `target` is where the deployment is now; `shown` is where the billet is drawn.
   * Easing one toward the other means a status change slides the billet along the rail
   * instead of teleporting it -- the status arrives over the network, so without this
   * the only animation anyone would ever see is a jump.
   */
  const shown = useRef<ForgeState>({ ...target });

  // The canvas is very wide and short, and its width changes with the layout. Scaling
  // the rail to the viewport keeps the whole pipeline in frame at any card width.
  const viewportWidth = useThree((state) => state.viewport.width);
  const fit = Math.min(1, (viewportWidth * 0.46) / RAIL_HALF_WIDTH);

  useFrame((_state, delta) => {
    shown.current.mood = target.mood;

    if (reducedMotion) {
      shown.current.progress = target.progress;
      return;
    }

    // Frame-rate independent damping.
    const damp = 1 - Math.pow(0.0015, delta);
    shown.current.progress += (target.progress - shown.current.progress) * damp;
  });

  return (
    <>
      <group scale={fit}>
        <Rail shown={shown} />
        <StageMarkers shown={shown} />
        <Billet shown={shown} />
        {!reducedMotion && <Sparks shown={shown} />}
      </group>

      <EffectComposer multisampling={0}>
        <Bloom intensity={0.9} luminanceThreshold={0.22} luminanceSmoothing={0.65} mipmapBlur />
      </EffectComposer>
    </>
  );
}
