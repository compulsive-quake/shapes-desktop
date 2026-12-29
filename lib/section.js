// Usage: node lib/section.js file.stl x1 x2 ... — prints the (y,z) outline of the mesh cut at each x (front region only, y<20).
import { fromSTL } from './importStl.js';
const [file, ...xs] = process.argv.slice(2);
const m = fromSTL(file).rotate([0, -90, 0]); // (x,y,z) -> (-z, y, x): slice height = x, polygon = (-z, y)
for (const x of xs.map(Number)) {
  for (const p of m.slice(x).toPolygons()) {
    const pts = p.map(([nz, y]) => [y, -nz]).filter(([y]) => y < 20);
    // drop duplicates and points on the plain plate (z==0 or z==2) that are not near the feature
    const out = pts.filter(([y, z], i) => !(i > 0 && Math.abs(pts[i-1][0]-y) < 0.05 && Math.abs(pts[i-1][1]-z) < 0.05));
    console.log(`x=${x}: ` + out.map(([y, z]) => `(${y.toFixed(1)},${z.toFixed(1)})`).join(' '));
  }
}
