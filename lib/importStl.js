// Load an STL (binary or ASCII) into a Manifold (for comparing against generated shapes, or bought parts' models).
import { readFileSync } from 'node:fs';
import { Manifold, Mesh } from './shape.js';

export function fromSTL(path) {
  const buf = readFileSync(path);
  let verts;
  const n = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length === 84 + n * 50 && n > 0) {                       // binary: 80-byte header, count, 50 bytes per triangle
    verts = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) {
      const o = 84 + t * 50 + 12;
      for (let i = 0; i < 9; i++) verts[t * 9 + i] = buf.readFloatLE(o + i * 4);
    }
  } else {                                                          // ASCII: "vertex x y z" lines, three per facet
    const nums = [];
    for (const m of buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) nums.push(+m[1], +m[2], +m[3]);
    if (!nums.length || nums.length % 9) throw new Error(`${path}: not a binary or ASCII STL`);
    verts = Float32Array.from(nums);
  }
  const tris = new Uint32Array(verts.length / 3);
  for (let i = 0; i < tris.length; i++) tris[i] = i;
  const mesh = new Mesh({ numProp: 3, vertProperties: verts, triVerts: tris });
  mesh.merge();
  return new Manifold(mesh);
}

// Bounding box of an STL file without building a Manifold: { min, max, size }.
export function stlBounds(path) {
  const m = fromSTLPoints(path);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.length; i += 3) for (let k = 0; k < 3; k++) { if (m[i + k] < min[k]) min[k] = m[i + k]; if (m[i + k] > max[k]) max[k] = m[i + k]; }
  return { min, max, size: max.map((v, k) => v - min[k]) };
}
function fromSTLPoints(path) {
  const buf = readFileSync(path);
  const n = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length === 84 + n * 50 && n > 0) {
    const v = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) for (let i = 0; i < 9; i++) v[t * 9 + i] = buf.readFloatLE(84 + t * 50 + 12 + i * 4);
    return v;
  }
  const nums = [];
  for (const m of buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) nums.push(+m[1], +m[2], +m[3]);
  return Float32Array.from(nums);
}
