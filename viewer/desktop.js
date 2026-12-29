// Shapes as a desktop app (desktop/, docs/desktop.md): the Rust shell starts this same server with SHAPES_DESKTOP=1.
// What is different then, all of it here or behind DESKTOP:
//   - it listens on 127.0.0.1 only, and answers only its own window (guard: other web pages cannot reach it)
//   - the printer is set up from the page (printer panel > Find my printer) and kept in projects/_app/private/printer.json
//   - Claude: the CLI that comes with the Agent SDK, with its own CLAUDE_CONFIG_DIR, so its own account
//   - it ends when the shell closes its stdin
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DESKTOP = process.env.SHAPES_DESKTOP === '1';
const root = fileURLToPath(new URL('..', import.meta.url));

// The page has no sign-in and the chat can run commands, so nothing but this window may talk to the server: the Host must
// be ours (DNS rebinding), and a browser must be on our own page (other sites, and other programs on localhost ports).
export function guard(req, port) {
  if (!DESKTOP) return true;
  const host = String(req.headers.host || '').toLowerCase();
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return false;
  const origin = req.headers.origin; if (origin && origin !== 'http://' + host) return false;
  return !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
}

// the Claude Code CLI inside node_modules: nothing to install, and not the machine's own `claude`
export function bundledClaude() {
  const f = join(root, 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, process.platform === 'win32' ? 'claude.exe' : 'claude');
  return DESKTOP && existsSync(f) ? f : null;
}

// The chat's instructions name the server's usual port.
export function personal(prompt) {
  if (!DESKTOP) return prompt;
  return 'This is the Shapes desktop app, on the user\'s own computer.\n' + prompt
    .replace(/localhost:3111/g, 'localhost:' + (process.env.PORT || 3111));
}

// the shell holds our stdin open: when it goes (closed, or crashed), so do we, after the chat's last save
export function followShell() {
  if (!DESKTOP) return;
  const bye = () => setTimeout(() => process.exit(0), 400);
  process.stdin.on('end', bye).on('error', bye).on('close', bye).resume();
}
