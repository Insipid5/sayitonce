// Locate agent log files. No parsing here beyond cheap sniffing.
import path from 'node:path';
import os from 'node:os';
import { readdir, stat, open } from 'node:fs/promises';

export const AGENTS = ['claude', 'codex', 'gemini', 'cursor'];

/** Default roots per agent, honouring CLAUDE_CONFIG_DIR, CODEX_HOME, GEMINI_HOME. */
export function discoverRoots({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  let cursor;
  if (platform === 'darwin') cursor = path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  else if (platform === 'win32') cursor = path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  else cursor = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  return {
    claude: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    codex: env.CODEX_HOME || path.join(home, '.codex'),
    gemini: env.GEMINI_HOME || path.join(home, '.gemini'),
    cursor,
  };
}

/** `90d`, `2w`, `3m`, `1y`, `all`, ISO string, Date, ms -> Date | null (null = no limit). */
export function parseSince(since, now = new Date()) {
  if (since == null || since === '' || since === 'all') return null;
  if (since instanceof Date) return Number.isNaN(since.getTime()) ? null : since;
  if (typeof since === 'number') return new Date(since);
  const n = now instanceof Date ? now : new Date(now);
  const m = /^(\d+)\s*([dwmy])$/i.exec(String(since).trim());
  if (m) {
    const days = Number(m[1]) * { d: 1, w: 7, m: 30, y: 365 }[m[2].toLowerCase()];
    return new Date(n.getTime() - days * 86400000);
  }
  const d = new Date(since);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid --since value: ${since}`);
  return d;
}

async function isDir(p) { try { return (await stat(p)).isDirectory(); } catch { return false; } }
async function isFile(p) { try { return (await stat(p)).isFile(); } catch { return false; } }
async function ls(dir) { try { return await readdir(dir, { withFileTypes: true }); } catch { return []; } }

async function walk(dir, accept, depth = 6, out = []) {
  if (depth < 0) return out;
  const entries = await ls(dir);
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      await walk(p, accept, depth - 1, out);
    } else if (e.isFile() && accept(e.name, p)) out.push(p);
  }
  return out;
}

/** List log files for one agent under its root. Returns {files, exists}. */
export async function listAgentFiles(agent, root) {
  if (!root) return { files: [], exists: false };
  if (agent === 'claude') {
    const proj = path.join(root, 'projects');
    if (!(await isDir(proj))) return { files: [], exists: false };
    const files = [];
    const dirs = (await ls(proj)).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    for (const d of dirs) {
      for (const e of (await ls(path.join(proj, d))).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (e.isFile() && e.name.endsWith('.jsonl')) files.push(path.join(proj, d, e.name));
      }
    }
    return { files, exists: true };
  }
  if (agent === 'codex') {
    const files = [];
    let exists = false;
    for (const sub of ['sessions', 'archived_sessions']) {
      const d = path.join(root, sub);
      if (!(await isDir(d))) continue;
      exists = true;
      await walk(d, (n) => /^rollout-.*\.jsonl$/.test(n), 6, files);
    }
    return { files, exists };
  }
  if (agent === 'gemini') {
    const tmp = path.join(root, 'tmp');
    if (!(await isDir(tmp))) return { files: [], exists: false };
    const chats = []; const logs = [];
    for (const e of (await ls(tmp)).filter((x) => x.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const hd = path.join(tmp, e.name);
      for (const c of (await ls(path.join(hd, 'chats'))).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (c.isFile() && /\.json$/.test(c.name)) chats.push(path.join(hd, 'chats', c.name));
      }
      if (await isFile(path.join(hd, 'logs.json'))) logs.push(path.join(hd, 'logs.json'));
    }
    return { files: [...chats, ...logs], exists: true };
  }
  if (agent === 'cursor') {
    if (await isFile(root)) return { files: [root], exists: true };
    if (await isDir(root)) return { files: await walk(root, (n) => n.endsWith('.vscdb'), 3), exists: true };
    return { files: [], exists: false };
  }
  return { files: [], exists: false };
}

/**
 * If `dir` looks like a bundle of agent roots (e.g. fixtures/demo with claude/ codex/ gemini/),
 * or a single agent root (has projects/, sessions/ or tmp/), return the roots. Else null.
 */
export async function rootsForDir(dir) {
  const roots = {};
  for (const a of ['claude', 'codex', 'gemini']) {
    const sub = path.join(dir, a);
    if (await isDir(sub)) roots[a] = sub;
  }
  if (await isDir(path.join(dir, '.claude'))) roots.claude = path.join(dir, '.claude');
  if (await isDir(path.join(dir, '.codex'))) roots.codex = path.join(dir, '.codex');
  if (await isDir(path.join(dir, '.gemini'))) roots.gemini = path.join(dir, '.gemini');
  if (Object.keys(roots).length) return roots;
  if (await isDir(path.join(dir, 'projects'))) return { claude: dir };
  if ((await isDir(path.join(dir, 'sessions'))) || (await isDir(path.join(dir, 'archived_sessions')))) return { codex: dir };
  if (await isDir(path.join(dir, 'tmp'))) return { gemini: dir };
  return null;
}

/** Walk an arbitrary dir and return candidate log files. */
export function listCandidateFiles(dir) {
  return walk(dir, (n) => /\.(jsonl|json|vscdb)$/.test(n), 6);
}

async function readHead(file, bytes = 16384) {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const buf = Buffer.alloc(Math.min(bytes, size));
    await fh.read(buf, 0, buf.length, 0);
    let tail = '';
    if (size > bytes) {
      const tb = Buffer.alloc(Math.min(bytes, size - bytes));
      await fh.read(tb, 0, tb.length, size - tb.length);
      tail = tb.toString('utf8');
    }
    return { head: buf.toString('utf8'), tail, size };
  } finally {
    await fh.close();
  }
}

/** Sniff an unknown file: 'claude' | 'codex' | 'gemini' | 'cursor' | null. */
export async function sniffFile(file) {
  if (file.endsWith('.vscdb')) return 'cursor';
  let head;
  try { ({ head } = await readHead(file, 65536)); } catch { return null; }
  const trimmed = head.replace(/^﻿/, '').trimStart();
  if (!trimmed) return null;
  if (trimmed[0] === '[') return /"sessionId"/.test(trimmed) && /"type"\s*:\s*"user"/.test(trimmed) ? 'gemini' : null;
  if (trimmed[0] === '{' && /\.json$/i.test(file)) {
    if (/"messages"\s*:\s*\[/.test(trimmed) && /"sessionId"/.test(trimmed)) return 'gemini';
  }
  for (const line of trimmed.split('\n').slice(0, 20)) {
    const l = line.trim();
    if (!l) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (!o || typeof o !== 'object') continue;
    if (o.payload && ['session_meta', 'response_item', 'event_msg', 'turn_context', 'compacted'].includes(o.type)) return 'codex';
    if (o.record_type || (o.id && o.instructions !== undefined)) return 'codex';
    if (o.type === 'message' && o.role && Array.isArray(o.content) && !o.uuid) return 'codex';
    if (o.sessionId && (o.uuid || o.leafUuid || ['user', 'assistant', 'summary', 'attachment', 'queue-operation', 'system'].includes(o.type))) return 'claude';
    if (o.type === 'summary' && o.leafUuid) return 'claude';
    if (Array.isArray(o.messages) && o.sessionId) return 'gemini';
  }
  return null;
}

/** First and last "timestamp" in a file (cheap head/tail read), for chronological ordering. */
export async function fileTimeRange(file) {
  try {
    const { head, tail } = await readHead(file, 16384);
    const re = /"timestamp"\s*:\s*"([^"]+)"/g;
    const first = re.exec(head)?.[1] ?? '';
    let last = first;
    for (const m of (tail || head).matchAll(/"timestamp"\s*:\s*"([^"]+)"/g)) last = m[1];
    return { first, last };
  } catch { return { first: '', last: '' }; }
}

/** True if `project` is one of `projects` or inside one of them. Empty list = everything. */
export function inProjects(project, projects) {
  if (!projects || !projects.length) return true;
  if (!project) return false;
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
  const pr = /^(gemini|codex|cursor):/.test(project) ? project : norm(project);
  return projects.some((p) => {
    if (/^(gemini|codex|cursor):/.test(p)) return p === project;
    const q = norm(p);
    return pr === q || pr.startsWith(q + path.sep) || pr.startsWith(q + '/');
  });
}

export async function mtimeMs(file) {
  try { return (await stat(file)).mtimeMs; } catch { return 0; }
}
