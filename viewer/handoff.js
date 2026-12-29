// Links for Bambu Studio to fetch an exported .3mf. bambustudio://open?file=<url> makes Bambu Studio download the file
// itself, without the browser's sign-in, so behind a sign-in it got 401 ("Importing to Bambu Studio failed"). The export
// hands out /handoff/<random>/<slug>.3mf instead: that one file, read only, for 10 minutes, kept in memory.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

const TTL = 10 * 60e3, MAX = 50, links = new Map();   // token -> { file, until }

export function handoffLink(file) {
  const now = Date.now();
  for (const [t, l] of links) if (l.until < now) links.delete(t);
  while (links.size >= MAX) links.delete(links.keys().next().value);
  const token = randomBytes(24).toString('base64url');
  links.set(token, { file, until: now + TTL });
  return `/handoff/${token}/${encodeURIComponent(basename(file))}`;
}

export function handleHandoff(req, res, url) {
  const l = links.get(url.pathname.split('/')[2] || ''), hdr = { 'Cache-Control': 'no-store' };
  if (!['GET', 'HEAD'].includes(req.method) || !l || l.until < Date.now() || !existsSync(l.file)) return res.writeHead(404, hdr).end('this link has expired: open the project in Bambu Studio from Shapes again');
  const data = readFileSync(l.file), name = basename(l.file);
  res.writeHead(200, { ...hdr, 'Content-Type': 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml', 'Content-Length': data.length,
    'Content-Disposition': `inline; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
  res.end(req.method === 'HEAD' ? undefined : data);
}
