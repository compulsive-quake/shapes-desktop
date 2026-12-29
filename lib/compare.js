// Usage: node lib/compare.js generated.stl original.stl — reports how much the two shapes differ.
import { fromSTL } from './importStl.js';
import { Manifold } from './shape.js';
const [a, b] = process.argv.slice(2).map(fromSTL);
const [va, vb] = [a.volume(), b.volume()];
const only = (x, y) => Manifold.difference(x, y).volume();
console.log(`generated ${(va/1000).toFixed(2)} cm³, original ${(vb/1000).toFixed(2)} cm³`);
console.log(`extra material in generated: ${(only(a,b)/1000).toFixed(3)} cm³, missing vs original: ${(only(b,a)/1000).toFixed(3)} cm³ (${(100*(only(a,b)+only(b,a))/vb).toFixed(1)}% of original)`);
