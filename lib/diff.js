// Usage: node lib/diff.js gen.stl orig.stl  -> writes _extra.stl / _missing.stl next to gen.stl (underscore files are hidden from the viewer).
import { resolve, dirname } from 'node:path';
import { fromSTL } from './importStl.js';
import { Manifold, toSTL } from './shape.js';
const [a, b] = process.argv.slice(2).map(fromSTL);
const dir = dirname(resolve(process.argv[2]));
toSTL(Manifold.difference(a, b), resolve(dir, '_extra.stl'));
toSTL(Manifold.difference(b, a), resolve(dir, '_missing.stl'));
