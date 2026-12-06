# 3D — React Three Fiber, explained through these two scenes

The login panel's background is an interactive planet: ForgeDeploy's edge network, with
deployments flying between regions and cooling into live sites. Drag it and it spins,
with momentum.

There is a second, smaller scene inside the app: the **forge strip** on a deployment
page, a glowing rail that a billet of steel travels along as the build progresses.
Section 9 covers it — read sections 1-8 first, it reuses all of them.

This file is the tour. Read it next to the source. The 2D animation layer (page
transitions, staggered lists, hovers) is a separate doc: `src/lib/MOTION.md`.

| File | What it is |
|---|---|
| `scripts/generate-globe-points.mjs` | Build-time: turns map polygons into land dots |
| `globe-land.ts` | **Generated.** 9,796 land points, packed base64 |
| `globe-geo.ts` | Lat/lon → 3D, the region list, arc curves |
| `heat.ts` | The product's colour ramp as numbers |
| `GlobeScene.tsx` | The scene: land, planet, halo, arcs, nodes, stars |
| `GlobeStage.tsx` | The `<Canvas>`. **The lazy-loading boundary** — see §8 |
| `GlobeCanvas.tsx` | Crash guard + reduced motion. Imports no three.js |
| `forge-rail.ts` | §9: the rail's curve, and status → scene state |
| `ForgeStripScene.tsx` | §9: rail, billet, stage markers, sparks |
| `ForgeStripStage.tsx` | §9: its `<Canvas>`, its lazy boundary |
| `ForgeStrip.tsx` | §9: crash guard + reduced motion |

---

## 1. The mental model

Three.js on its own is imperative — you make objects and mutate them:

```js
const mesh = new THREE.Mesh(geometry, material);
scene.add(mesh);
```

React Three Fiber (R3F) lets you *describe* that tree in JSX instead, and does the `new`
and the `.add()` for you:

```tsx
<mesh>
  <sphereGeometry args={[1.85, 64, 64]} />
  <meshStandardMaterial color="#090c12" />
</mesh>
```

The rules that get you most of the way:

- **Any three.js class is a JSX tag**, lowercased. `THREE.Mesh` → `<mesh>`,
  `THREE.RingGeometry` → `<ringGeometry>`, `THREE.PointsMaterial` → `<pointsMaterial>`.
- **`args` is the constructor.** `<sphereGeometry args={[1.85, 64, 64]} />` is literally
  `new THREE.SphereGeometry(1.85, 64, 64)`. Change `args` and R3F throws the old object
  away and builds a new one — so never put animated values in it.
- **Every other prop is a property assignment.** `position={[0, 1, 0]}` sets
  `mesh.position`. Dashes reach into nested properties: `attach="attributes-position"`
  means `geometry.attributes.position`.
- **Children attach themselves.** A geometry inside a `<mesh>` becomes its `.geometry`.

## 2. The render loop: `useFrame`

React renders when state changes. A 3D scene redraws ~60 times a second. Mixing those up
is the classic beginner mistake:

```tsx
// Don't. This re-renders the whole React tree 60x a second.
const [t, setT] = useState(0);
useFrame(() => setT(v => v + 0.01));
```

`useFrame` runs *outside* React's render cycle. Mutate the three.js object directly and
keep per-frame values in a ref. The city flare timings in `GlobeScene` are the example:

```tsx
const hits = useRef<number[]>(CITIES.map(() => -99));   // never triggers a render
```

`state` gives you `clock.elapsedTime`, `pointer`, `camera`, `viewport`. The second
argument, `delta`, is seconds since the last frame — use it for anything speed-related
so the scene behaves the same at 30fps and 144fps. The arc flight timer uses it.

## 3. Do the expensive work once

Two kinds of "once" matter here.

**Once per app lifetime (`useMemo`).** Geometry lives on the GPU and is expensive to
build. Every route's tube is built a single time and the seven flying arcs just point at
them:

```tsx
const routes = useMemo(() => pairs.map(([a, b]) => ({
  geometry: new TubeGeometry(arcBetween(from, to, RADIUS), 72, 0.0145, 6, false),
})), []);
```

Recycling a finished arc is then `mesh.geometry = routes[next].geometry` — a pointer
swap, no allocation. Building a fresh `TubeGeometry` several times a second instead would
mean new GPU buffers several times a second.

**Once, ever (a build script).** `generate-globe-points.mjs` reads Natural Earth land
polygons and does ~34,000 point-in-polygon tests, then writes the survivors to
`globe-land.ts`. The browser never sees TopoJSON, a parser, or the geometry test — just a
typed array. Run it with:

```bash
node scripts/generate-globe-points.mjs
```

The sampling is worth a look. A naive lat/lon grid bunches dots tightly at the poles and
leaves the equator sparse; a **Fibonacci sphere** turns each point by the golden angle
from the last and spreads them almost perfectly evenly.

## 4. Shaders: what runs where

A shader is a small program that runs **on the GPU, in parallel, once per vertex and then
once per pixel**. It cannot see React state or the DOM. Two ways in:

- A **uniform** is one value, the same for every pixel in a draw: `uProgress`, `uColor`.
- A **varying** is computed per vertex and smoothly interpolated across the surface:
  `vUv`, `vFacing`.

The arc shader needs nothing more than that. It knows how far along the tube its pixel
sits (`vUv.x`) and how far the deployment has flown (`uProgress`):

```glsl
if (u > uProgress) discard;                           // not drawn yet
float head  = exp(-pow((uProgress - u) / 0.055, 2.0)); // the packet in flight
float trail = smoothstep(uProgress - 0.6, uProgress, u);
```

One draw call per arc, a perfectly smooth gradient, and the glowing head can sit anywhere
along the curve rather than snapping to a segment boundary.

## 5. Two mistakes worth keeping

Both of these were in the first working version, and both are easy to repeat.

**Point size is in device pixels.** The land dots first rendered ~68px wide each and
merged into a white blob. `gl_PointSize` is not CSS pixels, and it does not scale itself
with distance:

```glsl
gl_PointSize = uSize * uPixelRatio * (8.0 / -viewPosition.z);
```

Dividing by view-space `z` is what makes near dots bigger than far ones. Multiplying by
the pixel ratio is what stops them rendering half-size on a retina screen. `uSize` is
then readable as "roughly CSS pixels at 8 units away".

**The atmosphere donut.** The standard trick for a planet glow is a slightly larger
back-side sphere with a Fresnel term. Try it and you get a hard ring floating *around*
the planet, because on a back-side sphere the Fresnel peaks at **that sphere's**
silhouette — the outer edge — not at the planet's limb where you wanted it.

What works here is a camera-facing quad through the globe's centre, with the falloff
written explicitly:

```glsl
float d = length(vUv - 0.5) * 2.0;             // 0 centre, 1 edge
float glow = pow(smoothstep(1.0, uInner, d), 2.4);
```

Everything inside the planet's outline sits at the centre's depth, so the planet's near
surface occludes it, and what survives is a glow hugging the limb. Reach for an explicit
falloff when a clever trick is fighting you.

## 6. Interaction, free

`<OrbitControls/>` from drei is drag-to-spin with real momentum, in one tag:

```tsx
<OrbitControls
  enableZoom={false} enablePan={false}     // the framing is composed; only spin
  enableDamping dampingFactor={0.055}      // momentum
  autoRotate autoRotateSpeed={0.32}
  minPolarAngle={0.65} maxPolarAngle={2.3} // never drag it upside down
/>
```

For this to work the canvas must actually receive pointer events, which is why the copy
layer over the globe in `AuthPages.tsx` is `pointer-events-none` — a full-height flex
container would otherwise swallow every drag before the canvas saw it.

## 7. Making it cheap and safe

| Concern | What the code does |
|---|---|
| Battery / motion sickness | `usePrefersReducedMotion()` → one static frame, `frameloop="demand"` |
| Retina GPUs | `dpr={[1, 1.75]}` — a 3x ratio is 9x the pixels for no visible gain |
| No WebGL | `CanvasBoundary` error boundary renders nothing; the panel's copy stays |
| Small screens | The panel is `hidden lg:block`, so the canvas never mounts on mobile |
| Map tooling | `world-atlas`, `d3-geo`, `topojson-client` are **devDependencies** — build-time only |

## 8. The bundle trap

An early version left three.js in the **main** bundle (1,319 kB) because the eager
component did `import { Canvas } from "@react-three/fiber"` at the top. **One eager
import anywhere in the entry graph drags the whole library in, however lazily you load
what sits underneath it.**

Moving the `<Canvas>` itself behind the lazy boundary fixed it:

```
index-BTDmSBQv.js        402.34 kB     ← the app
GlobeStage-B1NG_p2E.js 1,114.21 kB     ← three + drei + postprocessing + land data,
                                          fetched only when the panel mounts
```

It happened a **second** time when the forge strip was added, in a form that was much
harder to see — §9, "Why the split is two files, not one". Read that one too; the lesson
is the same but the tell is different.

Where it stands today:

```
eager (listed in dist/index.html)
  index-….js       75 kB   our code
  react-….js      212 kB
  motion-….js     151 kB
  router-….js     108 kB
                  ------
                  548 kB   (174 kB gzipped)

lazy
  GlobeStage-….js      78 kB   + the chunk below
  ForgeStripStage-….js  7 kB   + the chunk below
  heat-….js         1,037 kB   three + drei + postprocessing + land data
```

The vendor split comes from `advancedChunks` in `vite.config.ts` — it does not reduce
the first load, it means a change to our own code invalidates 75 kB of cache instead of
548 kB. That file has a comment explaining why there is deliberately **no** group for
three.js; read it before you "improve" the config.

Two habits worth keeping:

- `npm run build` after adding any dependency, 3D or not — `motion` is 151 kB of that
  eager total, which is a fair price for what it does, but you should *know* you paid it.
- Judge the eager set from `dist/index.html`, not from chunk names. A chunk being
  separate does not make it lazy.

## 9. The second scene: the forge strip

Open any deployment page. Above the pipeline bar is a rail of steel that heats from cold
grey through rust, ember and amber to gold, with a glowing billet sitting at exactly the
point the build has reached. When the deployment finishes, the far end cools to mint.
When it fails, the whole rail goes red and the billet stops dead.

It is the same engine as the globe, so this section is short. What is worth studying is
that it is **driven by application state** rather than by a timer — which is the step
from "3D decoration" to "3D as interface".

| File | What it is |
|---|---|
| `forge-state.ts` | Status → a place on the rail. **Imports no three.js** |
| `forge-rail.ts` | The curve. Geometry only |
| `ForgeStripScene.tsx` | Rail, billet, markers, sparks, bloom |
| `ForgeStripStage.tsx` | The `<Canvas>` — the lazy boundary again (§8) |
| `ForgeStrip.tsx` | Crash guard + reduced motion |

### Keep the domain logic out of the scene

`forge-state.ts` turns a `DeploymentStatus` into two plain numbers the scene can
render:

```ts
export function forgeStateFor(status, failedAt?): ForgeState {
  const index = stepIndex(status);
  if (index !== -1) return { progress: STAGE_AT[index] ?? 0, mood: status === "READY" ? "live" : "working" };
  if (status === "FAILED") {
    const at = failedAt ? stepIndex(failedAt) : -1;
    return { progress: at === -1 ? 0.45 : (STAGE_AT[at] ?? 0.45), mood: "failed" };
  }
  return { progress: status === "SUPERSEDED" ? 1 : 0.4, mood: "stopped" };
}
```

`progress` is 0→1 along the rail; `mood` is one of four words. That is the entire
interface between the product and the graphics. You can unit-test this function, and you
can redesign the scene completely without touching it.

The alternative — a scene component with a `switch (deployment.status)` inside
`useFrame` — works, and then every status the backend adds is a graphics bug.

### Why the split is two files, not one

`forge-state.ts` imports **no three.js**, and that is load-bearing rather than tidy.
`<ForgeStrip/>` renders eagerly on the deployment page — only the `<Canvas>` beneath it
is lazy — so everything `ForgeStrip.tsx` imports lands in the main bundle. The first
version of this put `forgeStateFor` next to the curve, which imported `Vector3`, which
pulled **398 kB of renderer into the entry chunk** for every visitor including the ones
who never open a deployment. §8 again, in a new disguise: the boundary is not the
`<Canvas>` component, it is every module reachable from eager code.

Worth knowing how it was caught, because the build output does not say "this is wrong":

```
dist/assets/index-….js        533 kB     ← grew, but plausibly from the new page code
dist/assets/three.core-….js   398 kB     ← a *separate* chunk, so it looks lazy
```

It is not lazy. `dist/index.html` is the honest answer — anything listed there as
`<script>` or `<link rel="modulepreload">` is downloaded before the app starts:

```bash
npm run build && cat dist/index.html | grep -E 'modulepreload|script type'
```

### `STAGE_AT` — which way the dependency points

A stage's position is defined as a **fraction of the journey** (`index / 5`), and the
rail is then asked where that fraction lands in 3D:

```ts
RAIL.getPointAt(STAGE_AT[index], new Vector3())
```

The first version did it the other way round: place an anchor per stage, then search 400
samples of the curve for the nearest point to each anchor. That was written to dodge a
real problem — a spline is **not** evenly parameterised, so `getPoint(0.5)` is the
midpoint of the *parameter*, not of the *length*, and markers placed by parameter bunch
up where the curve is tight.

Two things were wrong with it. The small one: on this nearly-straight rail the search
returned exactly `[0, 0.2, 0.4, 0.6, 0.8, 1]` — the correction was smaller than the
sampling resolution, so 2,400 distance tests computed the obvious answer. The real one:
it made the markers and the billet two independent derivations of the same idea, so
bending the curve could make them disagree.

`getPointAt` (note the `At`) already walks the curve by **arc length**, so asking it for
`0.4` gives a point 40% of the way along by distance, correctly. Pointing the dependency
that way makes markers and billet agree by construction, and deletes the search.

### Ease toward the target, never snap to it

The scene does not render `target.progress` directly. It keeps its own `shown.progress`
and moves it a fraction of the remaining distance every frame:

```ts
shown.progress += (target.progress - shown.progress) * Math.min(1, delta * 3.2);
```

This is exponential smoothing, and it is probably the single most useful line in this
whole document. The status arrives in one discrete jump — `CLONING` → `BUILDING` — and
this turns it into the billet *travelling* there. Three properties make it worth
preferring over a tween:

- it has no start or end, so it survives a target that changes mid-flight;
- it needs no state machine, no "am I currently animating" flag;
- multiplying by `delta` makes it frame-rate independent, so it looks the same at 144fps
  and at 30fps. **Any** per-frame interpolation must be scaled by `delta` or it runs at
  different speeds on different machines — a classic and very easy bug.

The same smoothing drives `uEnergy` and `uTintMix`, so a failure doesn't flash red, it
*floods* red.

### Colour the shader can't look up

The heat ramp lives in `heat.ts` as hex literals, imported by both the DOM components
and the shaders. Not in CSS variables, because a shader runs on the GPU and cannot read
the DOM — there is no `getComputedStyle` in GLSL. One source of truth in TypeScript,
handed to the GPU as uniforms.

The rail shader mixes the ramp by distance along the rail, then mixes the result toward
a tint:

```glsl
vec3 base = heatRamp(vProgress);              // steel → gold → mint
gl_FragColor = vec4(mix(base, uTint, uTintMix), 1.0);
```

`uTintMix` is 0 for a healthy build and eases to ~0.8 on failure. One uniform, four
moods, no branching in the shader.

### Sizing it to the card

The strip lives inside a `Card`, not in a full-bleed panel, so it has to fit whatever
width it is given:

```ts
const fit = Math.min(1, (viewportWidth * 0.46) / RAIL_HALF_WIDTH);
```

`useThree(s => s.viewport)` gives the visible world size at the origin — the camera's
frustum converted into scene units. Scaling the group by that ratio means the rail
always spans the same *fraction of the card*, at any window size, with no resize
listener and no media query. Prefer this over reading pixel widths; the renderer already
knows.

### Pointer events off

```tsx
<Canvas events={undefined} />
```

The globe wants drags. This one is a status display sitting under a clickable card, and
R3F's event system otherwise attaches listeners and raycasts against the scene on every
pointer move. Turning it off removes that work and stops the canvas swallowing clicks
meant for the page.

## 10. Things to try

Roughly easiest first:

1. **Move the camera.** `position` and `fov` in `GlobeStage.tsx`. Everything else is
   composed around this one line.
2. **Retune the glow.** `uIntensity` and the `2.4` exponent in `HALO_FRAGMENT`; then
   `luminanceThreshold` on `<Bloom/>` — drop it to `0.1` and watch everything ignite.
3. **Add regions.** Append to `CITIES` in `globe-geo.ts`; routes and markers follow.
4. **Change the traffic.** `ARC_SLOTS`, `ARC_FLIGHT`, `ROUTE_COUNT` at the top of
   `GlobeScene.tsx`.
5. **Denser land.** Raise `SAMPLES` in the generator and re-run it. Watch the file size.
6. **Drive it from real data.** The arcs are driven by a timer today. Feed them actual
   deployments — a `READY` deployment becomes an arc landing on its region — and the
   globe turns into a live view of the platform. This is the obvious next step.
7. **Write a shader from scratch.** Replace the arc fragment shader with
   `gl_FragColor = vec4(vUv.x, vUv.y, 0.0, 1.0);` and build back up. Seeing UVs as colour
   is the fastest way to get intuition.
8. **Re-time the billet.** The `3.2` in the smoothing line in `ForgeStripScene.tsx`.
   Drop it to `0.6` and the billet crawls; raise it to `20` and the smoothing may as
   well not be there. Finding the number that feels like weight is the whole exercise.
9. **Give `FAILED` its own motion.** Today it recolours and stops. Make the billet
   recoil a little, or the sparks die out over a second rather than cutting off.

### Reference

- R3F docs — <https://r3f.docs.pmnd.rs/>
- drei (`OrbitControls`, `Billboard`, and much more) — <https://drei.docs.pmnd.rs/>
- three.js manual — <https://threejs.org/manual/>
- The Book of Shaders (GLSL from zero) — <https://thebookofshaders.com/>
