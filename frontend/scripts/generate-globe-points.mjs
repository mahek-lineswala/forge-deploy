/*
 * Generates the globe's land dots, once, at development time.
 *
 *   node scripts/generate-globe-points.mjs
 *
 * Reads Natural Earth land polygons (shipped inside the world-atlas package, so this
 * never touches the network), keeps the sample points that fall on land, and writes them
 * to src/components/three/globe-land.ts as packed base64.
 *
 * Doing it here rather than in the browser means the app ships no map data, no TopoJSON
 * parser and no point-in-polygon test -- just a typed array it can hand straight to the GPU.
 */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { geoContains } from "d3-geo";
import { feature } from "topojson-client";

const require = createRequire(import.meta.url);
const topology = require("world-atlas/land-110m.json");
const land = feature(topology, topology.objects.land);

// Candidate points spread over the whole sphere; roughly 29% of them land on land.
const SAMPLES = 34000;

/*
 * A Fibonacci sphere: each point is turned by the golden angle from the last, which
 * spreads them almost perfectly evenly. A naive lat/lon grid instead bunches dots
 * tightly at the poles and leaves the equator sparse.
 */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const points = [];

for (let i = 0; i < SAMPLES; i++) {
  // y walks evenly from +1 (north pole) to -1 (south pole).
  const y = 1 - (i / (SAMPLES - 1)) * 2;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = GOLDEN_ANGLE * i;

  const x = Math.cos(theta) * radius;
  const z = Math.sin(theta) * radius;

  const lat = Math.asin(y) * (180 / Math.PI);
  const lon = Math.atan2(z, x) * (180 / Math.PI);

  // d3-geo takes [longitude, latitude].
  if (geoContains(land, [lon, lat])) points.push([lat, lon]);
}

/*
 * Pack as Int16 hundredths of a degree: latitude fits in +-9000 and longitude in
 * +-18000, both comfortably inside Int16's +-32767, at a precision of ~1.1 km. Four
 * bytes a point, and it gzips well.
 */
const packed = new Int16Array(points.length * 2);

points.forEach(([lat, lon], i) => {
  packed[i * 2] = Math.round(lat * 100);
  packed[i * 2 + 1] = Math.round(lon * 100);
});

const base64 = Buffer.from(packed.buffer).toString("base64");

const output = `// GENERATED FILE -- do not edit by hand.
// Regenerate with: node scripts/generate-globe-points.mjs
//
// ${points.length} land points sampled from Natural Earth 110m land polygons, packed as
// Int16 hundredths of a degree: [lat, lon, lat, lon, ...].

export const LAND_POINT_COUNT = ${points.length};

const PACKED =
  "${base64}";

/** Unpacks the land points into [latitude, longitude] degrees. */
export function decodeLandPoints(): Int16Array {
  const binary = atob(PACKED);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  return new Int16Array(bytes.buffer);
}
`;

writeFileSync("src/components/three/globe-land.ts", output);

console.log(
  `${points.length} land points from ${SAMPLES} samples ` +
    `(${((points.length / SAMPLES) * 100).toFixed(1)}% land), ` +
    `${(base64.length / 1024).toFixed(0)}KB base64`,
);
