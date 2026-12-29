// Export a manifold-3d Manifold to a binary STL that Bambu Studio can import.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

// A relative path is resolved against the folder of the script being run (process.argv[1]), so a project script can
// just say toSTL(model, 'name.stl') and the STL lands in its own project folder wherever node was started from.
export function toSTL(manifold, path) {
  if (!isAbsolute(path)) path = resolve(process.argv[1] ? dirname(process.argv[1]) : process.cwd(), path);
  const mesh = manifold.getMesh();
  const { numTri, triVerts, vertProperties, numProp } = mesh;
  const buf = Buffer.alloc(84 + numTri * 50);
  buf.write('manifold-3d export', 0, 'ascii');
  let o = 84, written = 0;
  for (let t = 0; t < numTri; t++) {
    const idx = [triVerts[3 * t], triVerts[3 * t + 1], triVerts[3 * t + 2]];
    // work in the 32-bit floats the file will hold: a triangle whose corners coincide once rounded has no area and
    // no normal, and STL viewers draw stray edge lines around such slivers, so it is left out
    const p = idx.map(i => [Math.fround(vertProperties[i * numProp]), Math.fround(vertProperties[i * numProp + 1]), Math.fround(vertProperties[i * numProp + 2])]);
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n);
    if (p[0].every((v, k) => v === p[1][k]) || p[1].every((v, k) => v === p[2][k]) || p[0].every((v, k) => v === p[2][k])) continue; // collapsed corner
    if (len < 1e-12) { n = [0, 0, 1]; } else n = n.map(x => x / len); // collinear sliver: keep it (dropping it would open the mesh)
    for (const x of n) { buf.writeFloatLE(x, o); o += 4; }
    for (const pt of p) for (const x of pt) { buf.writeFloatLE(x, o); o += 4; }
    buf.writeUInt16LE(0, o); o += 2;
    written++;
  }
  buf.writeUInt32LE(written, 80);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf.subarray(0, o));
  const bb = manifold.boundingBox();
  const size = bb.max.map((m, i) => (m - bb.min[i]).toFixed(2));
  console.log(`wrote ${path}: ${written} tris, size ${size.join(' x ')} mm, volume ${(manifold.volume() / 1000).toFixed(2)} cm³`);
}
