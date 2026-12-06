import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Billboard, OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer, Vignette } from "@react-three/postprocessing";
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  TubeGeometry,
  Vector3,
} from "three";

import { CITIES, arcBetween, buildRoutePairs, latLonToVector3 } from "./globe-geo";
import { decodeLandPoints } from "./globe-land";
import { HEAT_HEX } from "./heat";

/*
 * An interactive planet: ForgeDeploy's edge network, with deployments flying between
 * regions and cooling into live sites.
 *
 * Drag to spin it. It keeps turning on its own when you let go.
 */

const RADIUS = 1.85;

// How many pre-built routes exist, and how many are in the air at once.
const ROUTE_COUNT = 22;
const ARC_SLOTS = 7;

const ARC_FLIGHT = 2.1; // seconds for a deployment to cross
const ARC_FADE = 1.0; // seconds the finished trail lingers

// ============================================
// LAND
// ============================================

const LAND_VERTEX = /* glsl */ `
  uniform float uSize;
  uniform float uPixelRatio;
  varying float vFacing;

  void main() {
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);

    // On a sphere centred at the origin, the surface normal *is* the position.
    // Rotated into view space, its z tells us whether this dot faces the camera.
    vFacing = normalize(mat3(modelViewMatrix) * normalize(position)).z;

    /*
     * Perspective-correct point size: nearer dots are bigger. gl_PointSize is in
     * *device* pixels, so it has to be scaled by the pixel ratio or the dots come out
     * half-size on a retina screen. uSize is then roughly "CSS pixels at the reference
     * distance of 8 units".
     */
    gl_PointSize = uSize * uPixelRatio * (8.0 / -viewPosition.z);
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const LAND_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uRimColor;
  varying float vFacing;

  void main() {
    // gl_PointCoord runs 0-1 across the point's quad; clip it to a circle.
    vec2 offset = gl_PointCoord - 0.5;
    float radius = dot(offset, offset);
    if (radius > 0.25) discard;

    // Soften the dot's own edge so it does not look like a tiny square.
    float edge = 1.0 - smoothstep(0.16, 0.25, radius);

    // Dots near the silhouette catch the warm rim light.
    float rim = 1.0 - smoothstep(0.0, 0.55, vFacing);
    vec3 color = mix(uColor, uRimColor, rim * 0.8);

    // Fade out anything turning away from us, so the globe has depth.
    float facing = smoothstep(-0.15, 0.3, vFacing);

    gl_FragColor = vec4(color, edge * facing * 0.85);
  }
`;

function LandDots() {
  const pixelRatio = useThree((state) => state.viewport.dpr);

  const geometry = useMemo(() => {
    const packed = decodeLandPoints();
    const positions = new Float32Array((packed.length / 2) * 3);
    const point = new Vector3();

    for (let i = 0; i < packed.length / 2; i++) {
      // Stored as Int16 hundredths of a degree.
      latLonToVector3(packed[i * 2]! / 100, packed[i * 2 + 1]! / 100, RADIUS, point);
      positions[i * 3] = point.x;
      positions[i * 3 + 1] = point.y;
      positions[i * 3 + 2] = point.z;
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));

    return geometry;
  }, []);

  const uniforms = useMemo(
    () => ({
      uSize: { value: 2.3 },
      uPixelRatio: { value: 1 },
      uColor: { value: new Color("#78869f") },
      uRimColor: { value: new Color(HEAT_HEX.BUILDING) },
    }),
    [],
  );

  // Cheap and idempotent, so it can live in the render body rather than an effect.
  uniforms.uPixelRatio.value = pixelRatio;

  return (
    <points geometry={geometry}>
      <shaderMaterial
        uniforms={uniforms}
        vertexShader={LAND_VERTEX}
        fragmentShader={LAND_FRAGMENT}
        transparent
        depthWrite={false}
      />
    </points>
  );
}

// ============================================
// THE PLANET BODY AND ITS ATMOSPHERE
// ============================================

/*
 * A solid, almost-black sphere just inside the dots. Without it you would see the dots
 * on the far side of the globe through the near ones and it would read as a flat cloud
 * rather than a planet -- this is what gives the silhouette.
 */
function GlobeBody() {
  return (
    <mesh>
      <sphereGeometry args={[RADIUS * 0.985, 64, 64]} />
      <meshStandardMaterial color="#090c12" roughness={0.9} metalness={0.1} />
    </mesh>
  );
}

const HALO_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  uniform vec3  uColor;
  uniform float uInner;
  uniform float uIntensity;

  varying vec2 vUv;

  void main() {
    // Distance from the middle of the quad: 0 at the centre, 1 at its edge.
    float d = length(vUv - 0.5) * 2.0;

    // Brightest where the planet's edge sits, falling away to nothing outwards.
    float glow = pow(smoothstep(1.0, uInner, d), 2.4);

    gl_FragColor = vec4(uColor * glow * uIntensity, glow);
  }
`;

/*
 * The atmosphere.
 *
 * The obvious approach -- a back-side sphere with a Fresnel term -- gets this backwards:
 * on a back-side sphere the Fresnel peaks at *that sphere's* silhouette, so the halo is
 * brightest at its outer edge and reads as a hard donut floating around the planet.
 *
 * A camera-facing quad through the globe's centre gives exact control instead. The parts
 * of it inside the planet's outline are at the centre's depth, so the planet's near
 * surface simply occludes them, and what is left is a glow hugging the limb.
 */
function Atmosphere() {
  // Half-width of the quad, as a multiple of the globe's radius.
  const reach = 1.9;

  const uniforms = useMemo(
    () => ({
      uColor: { value: new Color(HEAT_HEX.BUILDING) },
      uInner: { value: 1 / reach },
      uIntensity: { value: 1.08 },
    }),
    [],
  );

  return (
    <Billboard>
      <mesh renderOrder={-1}>
        <planeGeometry args={[RADIUS * reach * 2, RADIUS * reach * 2]} />
        <shaderMaterial
          uniforms={uniforms}
          vertexShader={HALO_VERTEX}
          fragmentShader={HALO_FRAGMENT}
          transparent
          blending={AdditiveBlending}
          depthWrite={false}
        />
      </mesh>
    </Billboard>
  );
}

// ============================================
// DEPLOYMENT ARCS
// ============================================

const ARC_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ARC_FRAGMENT = /* glsl */ `
  uniform float uProgress;
  uniform float uFade;
  uniform vec3  uFrom;
  uniform vec3  uTo;

  varying vec2 vUv;

  void main() {
    float u = vUv.x;

    // Nothing ahead of the deployment has been drawn yet.
    if (u > uProgress) discard;

    float head = exp(-pow((uProgress - u) / 0.055, 2.0));  // the packet in flight
    float trail = smoothstep(uProgress - 0.6, uProgress, u); // what it leaves behind

    // Hot at the source, cooled to live-green by the time it lands.
    vec3 color = mix(uFrom, uTo, u);

    float alpha = (trail * 0.85 + head * 2.1) * uFade;

    gl_FragColor = vec4(color + head * 1.3, alpha);
  }
`;

type ArcSlot = {
  route: number;
  elapsed: number;
  delay: number;
  landed: boolean;
};

function Arcs({
  reducedMotion,
  onLand,
}: {
  reducedMotion: boolean;
  onLand: (city: number) => void;
}) {
  const meshes = useRef<(Mesh | null)[]>([]);

  /*
   * Every route's tube is built once, here, and the slots below just point at them.
   * Rebuilding a TubeGeometry each time a deployment spawns would mean new GPU buffers
   * several times a second.
   */
  const routes = useMemo(() => {
    const pairs = buildRoutePairs(ROUTE_COUNT);
    const from = new Vector3();
    const to = new Vector3();

    return pairs.map(([a, b]) => {
      latLonToVector3(CITIES[a]!.lat, CITIES[a]!.lon, RADIUS, from);
      latLonToVector3(CITIES[b]!.lat, CITIES[b]!.lon, RADIUS, to);

      return {
        geometry: new TubeGeometry(arcBetween(from, to, RADIUS), 72, 0.0145, 6, false),
        destination: b,
      };
    });
  }, []);

  // Which route each slot is flying, and how far through it is.
  const slots = useRef<ArcSlot[]>(
    Array.from({ length: ARC_SLOTS }, (_, i) => ({
      route: i * 3,
      elapsed: 0,
      delay: i * 0.55,
      landed: false,
    })),
  );

  useFrame((_state, delta) => {
    if (reducedMotion) return;

    slots.current.forEach((slot, index) => {
      slot.elapsed += delta;

      const mesh = meshes.current[index];
      if (!mesh) return;

      const material = mesh.material as ShaderMaterial;
      const age = slot.elapsed - slot.delay;

      if (age < 0) {
        material.uniforms.uFade!.value = 0;
        return;
      }

      const progress = Math.min(age / ARC_FLIGHT, 1);
      material.uniforms.uProgress!.value = progress;

      if (progress < 1) {
        material.uniforms.uFade!.value = 1;
        return;
      }

      // Landed: tell the destination city to pulse, once.
      if (!slot.landed) {
        slot.landed = true;
        onLand(routes[slot.route % routes.length]!.destination);
      }

      const fading = (age - ARC_FLIGHT) / ARC_FADE;
      material.uniforms.uFade!.value = Math.max(0, 1 - fading);

      if (fading >= 1) {
        // Recycle this slot onto a different route.
        slot.route = (slot.route + ARC_SLOTS) % routes.length;
        slot.elapsed = 0;
        slot.delay = Math.random() * 1.6;
        slot.landed = false;
        mesh.geometry = routes[slot.route]!.geometry;
      }
    });
  });

  return (
    <group>
      {slots.current.map((slot, index) => (
        <mesh
          key={index}
          ref={(node) => {
            meshes.current[index] = node;
          }}
          geometry={routes[slot.route % routes.length]!.geometry}
        >
          <shaderMaterial
            vertexShader={ARC_VERTEX}
            fragmentShader={ARC_FRAGMENT}
            transparent
            depthWrite={false}
            blending={AdditiveBlending}
            uniforms={{
              uProgress: { value: reducedMotion ? 1 : 0 },
              uFade: { value: reducedMotion ? 0.85 : 0 },
              uFrom: { value: new Color(HEAT_HEX.BUILDING) },
              uTo: { value: new Color(HEAT_HEX.READY) },
            }}
          />
        </mesh>
      ))}
    </group>
  );
}

// ============================================
// EDGE NODES
// ============================================

/** A marker at every region, which flares when a deployment lands on it. */
function CityNodes({ hits }: { hits: React.RefObject<number[]> }) {
  const group = useRef<Group>(null);

  const positions = useMemo(
    () => CITIES.map((city) => latLonToVector3(city.lat, city.lon, RADIUS * 1.004)),
    [],
  );

  const live = useMemo(() => new Color(HEAT_HEX.READY), []);
  const idle = useMemo(() => new Color("#3a4557"), []);

  useFrame((state) => {
    if (!group.current) return;

    group.current.children.forEach((child, index) => {
      // Seconds since a deployment last landed here.
      const since = state.clock.elapsedTime - (hits.current[index] ?? -99);
      const flare = Math.max(0, 1 - since / 1.6);

      const dot = child.children[0] as Mesh;
      const ring = child.children[1] as Mesh;

      const dotMaterial = dot.material as MeshBasicMaterial;
      dotMaterial.color.copy(idle).lerp(live, flare);
      dotMaterial.opacity = 0.45 + flare * 0.55;

      // The ring expands outward and fades, like a ripple leaving the landing point.
      const ringMaterial = ring.material as MeshBasicMaterial;
      ring.scale.setScalar(1 + flare * 2.6);
      ringMaterial.color.copy(live);
      ringMaterial.opacity = flare * 0.5;

      // Keep both facing the camera so they read as flat markers, not tilted discs.
      child.lookAt(state.camera.position);
    });
  });

  return (
    <group ref={group}>
      {positions.map((position, index) => (
        <group key={index} position={position}>
          <mesh>
            <circleGeometry args={[0.023, 14]} />
            <meshBasicMaterial transparent toneMapped={false} />
          </mesh>
          <mesh>
            <ringGeometry args={[0.032, 0.044, 24]} />
            <meshBasicMaterial transparent toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

// ============================================
// STARFIELD
// ============================================

function Stars() {
  const geometry = useMemo(() => {
    const count = 900;
    const positions = new Float32Array(count * 3);

    // Deterministic, so the sky is identical on every load.
    let seed = 90210;
    const next = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      // A random direction, pushed out to a shell well behind the planet.
      const theta = next() * Math.PI * 2;
      const y = next() * 2 - 1;
      const r = Math.sqrt(1 - y * y);
      const distance = 14 + next() * 10;

      positions[i * 3] = Math.cos(theta) * r * distance;
      positions[i * 3 + 1] = y * distance;
      positions[i * 3 + 2] = Math.sin(theta) * r * distance;
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));

    return geometry;
  }, []);

  return (
    <points geometry={geometry}>
      <pointsMaterial
        size={0.055}
        sizeAttenuation
        color="#9fb0cc"
        transparent
        opacity={0.5}
        depthWrite={false}
      />
    </points>
  );
}

// ============================================
// SCENE
// ============================================

export function GlobeScene({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const planet = useRef<Group>(null);

  // When each city was last hit, in scene-clock seconds. A ref, not state: this is read
  // every frame and must never trigger a React render.
  const hits = useRef<number[]>(CITIES.map(() => -99));
  const clock = useRef(0);

  useFrame((state) => {
    clock.current = state.clock.elapsedTime;
  });

  const handleLand = (city: number) => {
    hits.current[city] = clock.current;
  };

  return (
    <>
      <ambientLight intensity={0.65} />
      <directionalLight position={[4, 2.5, 5]} intensity={1.5} color="#ffd9b0" />
      <directionalLight position={[-5, -1, -3]} intensity={0.7} color="#5f7fd6" />

      <Stars />
      <Atmosphere />

      {/* Tilted like a planet, so it does not spin on a dead-straight vertical axis. */}
      <group ref={planet} rotation={[0.32, 0, 0.14]}>
        <GlobeBody />
        <LandDots />
        <CityNodes hits={hits} />
        <Arcs reducedMotion={reducedMotion} onLand={handleLand} />
      </group>

      {/*
        OrbitControls gives drag-to-spin with real momentum for free. Zoom and pan are
        off: the framing is composed, and the only gesture that should do anything is a
        spin. Clamping the polar angle stops anyone dragging the planet upside down.
      */}
      <OrbitControls
        enableZoom={false}
        enablePan={false}
        enableDamping
        dampingFactor={0.055}
        rotateSpeed={0.42}
        autoRotate={!reducedMotion}
        autoRotateSpeed={0.32}
        minPolarAngle={0.65}
        maxPolarAngle={2.3}
      />

      <EffectComposer multisampling={0}>
        <Bloom intensity={0.8} luminanceThreshold={0.26} luminanceSmoothing={0.7} mipmapBlur />
        <Vignette eskil={false} offset={0.22} darkness={0.75} />
      </EffectComposer>
    </>
  );
}
