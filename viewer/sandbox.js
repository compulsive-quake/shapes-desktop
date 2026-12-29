// How the app starts Claude, and where it keeps its private files.
import { spawn } from 'node:child_process';
import { resolve, sep, join } from 'node:path';
import { mkdirSync } from 'node:fs';

const KEEP = /^(PATH|PATHEXT|SystemRoot|SystemDrive|ComSpec|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|LANG|LC_\w+|TERM|TZ|NODE_ENV|PORT|CLAUDE_\w+|DEBUG|DISABLE_\w+|MAX_THINKING_TOKENS|MCP_TIMEOUT|USE_BUILTIN_RIPGREP|BAMBU_STUDIO)$/i;
export const agentEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k, v]) => v != null && KEEP.test(k)));
export const spawnAsAgent = (command, args = [], opts = {}) => spawn(command, args, opts);
export const sdkSpawn = undefined;   // the Agent SDK starts its own CLI

// what the backup model's file tools may touch: reads inside the app folder except private files, writes in projects/ and library/
export function fencePath(root, p, write) {
  const f = resolve(root, String(p || '')), inside = d => f === d || f.startsWith(d + sep);
  const projects = resolve(root, 'projects'), library = resolve(root, 'library');
  if (!inside(resolve(root))) throw new Error('outside the Shapes folder');
  if (inside(resolve(projects, '_app', 'private')) || /(^|[\\/])\.env$/.test(f)) throw new Error('private file');
  if (write && !inside(projects) && !inside(library)) throw new Error('only projects/ and library/ can be changed');
  return f;
}

// projects/_app/private/<name>: the printer's access code and the like, never served to the page
export function privateFile(projectsDir, name) {
  const dir = join(projectsDir, '_app', 'private'); mkdirSync(dir, { recursive: true });
  return join(dir, name);
}
export const migratePrivate = () => {};
