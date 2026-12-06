import { CubicBezierCurve3, Vector3 } from "three";

/*
 * Turning places on a planet into positions in a scene.
 */

const DEG2RAD = Math.PI / 180;

/**
 * Latitude/longitude in degrees to a point on a sphere.
 *
 * Latitude runs from the equator, but a sphere's polar angle runs from the north pole,
 * hence the (90 - lat). Longitude maps to the angle around the Y axis.
 */
export function latLonToVector3(
  lat: number,
  lon: number,
  radius: number,
  target = new Vector3(),
): Vector3 {
  const phi = (90 - lat) * DEG2RAD;
  const theta = (lon + 180) * DEG2RAD;

  return target.set(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

// ============================================
// EDGE LOCATIONS
// ============================================

export type City = { name: string; lat: number; lon: number };

/** Where deployments land. Roughly the world's cloud regions. */
export const CITIES: City[] = [
  { name: "San Francisco", lat: 37.77, lon: -122.42 },
  { name: "Toronto", lat: 43.65, lon: -79.38 },
  { name: "New York", lat: 40.71, lon: -74.01 },
  { name: "São Paulo", lat: -23.55, lon: -46.63 },
  { name: "Santiago", lat: -33.45, lon: -70.67 },
  { name: "London", lat: 51.51, lon: -0.13 },
  { name: "Paris", lat: 48.86, lon: 2.35 },
  { name: "Frankfurt", lat: 50.11, lon: 8.68 },
  { name: "Stockholm", lat: 59.33, lon: 18.07 },
  { name: "Lagos", lat: 6.52, lon: 3.38 },
  { name: "Johannesburg", lat: -26.2, lon: 28.05 },
  { name: "Dubai", lat: 25.2, lon: 55.27 },
  { name: "Mumbai", lat: 19.08, lon: 72.88 },
  { name: "Bengaluru", lat: 12.97, lon: 77.59 },
  { name: "Singapore", lat: 1.35, lon: 103.82 },
  { name: "Seoul", lat: 37.57, lon: 126.98 },
  { name: "Tokyo", lat: 35.68, lon: 139.69 },
  { name: "Sydney", lat: -33.87, lon: 151.21 },
];

// ============================================
// ROUTES
// ============================================

/**
 * A curve arcing from one point on the globe to another.
 *
 * The two control points are pushed straight out from the surface, which bends the line
 * into space instead of letting it cut through the planet. Distant pairs get a higher
 * arc, so a hop across an ocean reads as further than a hop across a country.
 */
export function arcBetween(from: Vector3, to: Vector3, radius: number): CubicBezierCurve3 {
  // Angle between the two points, 0 (same place) to PI (opposite sides).
  const separation = from.angleTo(to);
  const lift = 1 + separation * 0.42;

  const controlA = from.clone().normalize().multiplyScalar(radius * lift);
  const controlB = to.clone().normalize().multiplyScalar(radius * lift);

  // Lean each control point toward the other end so the curve stays in one plane.
  controlA.lerp(controlB, 0.22);
  controlB.lerp(controlA, 0.22);

  return new CubicBezierCurve3(from, controlA, controlB, to);
}

/** Index pairs for every route worth drawing, shuffled into a stable order. */
export function buildRoutePairs(count: number): [number, number][] {
  const pairs: [number, number][] = [];

  // A deterministic pseudo-random walk: the same routes every reload, no Math.random
  // in module scope (which would make renders inconsistent between dev and build).
  let seed = 1337;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  while (pairs.length < count) {
    const a = Math.floor(next() * CITIES.length);
    const b = Math.floor(next() * CITIES.length);

    if (a === b) continue;
    if (pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) continue;

    pairs.push([a, b]);
  }

  return pairs;
}
