// Shared setup: initialise manifold-3d once and re-export the primitives.
import Module from 'manifold-3d';
export { toSTL } from './export.js';

const wasm = await Module();
wasm.setup();
export const { Manifold, CrossSection, Mesh } = wasm;
export const { cube, cylinder, sphere, union, difference, intersection, hull } = Manifold;
export const { circle, square } = CrossSection;
export const deg = d => d; // manifold uses degrees already; kept for readability

// Rounded box centred at origin (r = corner radius on all edges).
export function roundedBox(w, d, h, r, segments = 32) {
  const s = sphere(r, segments);
  const dx = w / 2 - r, dy = d / 2 - r, dz = h / 2 - r;
  const pts = [];
  for (const x of [-dx, dx]) for (const y of [-dy, dy]) for (const z of [-dz, dz]) pts.push(s.translate([x, y, z]));
  return hull(pts);
}

// Thin slab of a (y,z) polygon placed at x. Hull two of these to loft a convex profile between stations.
export function profileAtX(pointsYZ, x, thickness = 0.01) {
  return Manifold.extrude(new CrossSection([pointsYZ]), thickness).rotate([90, 0, 0]).rotate([0, 0, 90]).translate([x, 0, 0]);
}
// Loft a convex (y,z) profile through stations [{x, dy, dz}], translating the profile at each station.
// Each station may also scale the profile (s.scale) about a pivot point (s.pivot = [y, z]) before translating.
export function loft(pointsYZ, stations) {
  const slabs = stations.map(s => {
    const k = s.scale ?? 1, [py, pz] = s.pivot ?? [0, 0];
    return profileAtX(pointsYZ.map(([y, z]) => [py + (y - py) * k + (s.dy || 0), pz + (z - pz) * k + (s.dz || 0)]), s.x);
  });
  return union(slabs.slice(1).map((s, i) => hull([slabs[i], s])));
}
