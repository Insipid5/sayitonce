// Gemini CLI: <GEMINI_HOME>/tmp/<projectHash>/chats/*.json  and  tmp/<projectHash>/logs.json
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { makeUid, toIso, clip, contentText, makeSession, exitFromText, sha256 } from './util.js';

const SHELL = /^(run_shell_command|shell|bash)$/;

/** Resolve the project for a gemini tmp/<hash> dir. */
export function geminiProject(hashDir, cwdByHash) {
  const h = path.basename(hashDir || '');
  if (cwdByHash && cwdByHash.has(h)) return cwdByHash.get(h);
  if (/^[0-9a-f]{64}$/i.test(h)) return `gemini:${h.slice(0, 8)}`;
  return h ? `gemini:${h}` : 'gemini:unknown';
}

export function cwdHash(cwd) { return sha256(cwd); }

function hashDirOf(file) {
  // .../tmp/<hash>/chats/x.json  or  .../tmp/<hash>/logs.json
  const dir = path.dirname(file);
  return path.basename(dir) === 'chats' ? path.dirname(dir) : dir;
}

function userText(c) {
  const t = contentText(c).trim();
  if (!t) return null;
  if (/^\/[a-z][\w:-]*(\s|$)/i.test(t) && t.length < 80) return null; // slash commands
  return t;
}

/** Parse a chats/*.json file. */
export async function parseGeminiChat(file, opts = {}) {
  let data;
  try { data = JSON.parse(await readFile(file, 'utf8')); } catch { if (opts.stats) opts.stats.skipped = (opts.stats.skipped || 0) + 1; return []; }
  if (!data || !Array.isArray(data.messages)) return [];
  const events = [];
  const push = (ts, ev, srcId) => {
    const uid = srcId ? `gemini:${srcId}` : makeUid('gemini', ts, ev.kind, (ev.toolUseId ? ev.toolUseId + '|' : '') + (ev.text ?? ''));
    events.push({ seq: events.length, ts, ...ev, uid });
  };
  for (const m of data.messages) {
    if (!m || typeof m !== 'object') continue;
    const ts = toIso(m.timestamp);
    if (m.type === 'user') {
      const t = userText(m.content);
      if (t) push(ts, { kind: 'user', text: t }, m.id && `${data.sessionId}:${m.id}`);
    } else if (m.type === 'gemini' || m.type === 'model' || m.type === 'assistant') {
      const t = contentText(m.content).trim();
      if (t) push(ts, { kind: 'assistant', text: t }, m.id && `${data.sessionId}:${m.id}`);
      for (const [i, tc] of (Array.isArray(m.toolCalls) ? m.toolCalls : []).entries()) {
        if (!tc || typeof tc !== 'object') continue;
        const tts = toIso(tc.timestamp) ?? ts;
        const name = String(tc.name ?? 'unknown');
        const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
        const tool = { name };
        if (SHELL.test(name) && typeof args.command === 'string') tool.command = args.command;
        const p = args.file_path ?? args.absolute_path ?? args.path;
        if (typeof p === 'string') tool.path = p;
        const id = tc.id ?? `${m.id ?? ts}:${i}`;
        push(tts, { kind: 'tool_use', tool, toolUseId: id }, m.id && `${data.sessionId}:${m.id}:tu${i}`);
        if (tc.status === 'cancelled' || tc.status === 'canceled') {
          push(tts, { kind: 'rejection', text: '', toolUseId: id }, m.id && `${data.sessionId}:${m.id}:tr${i}`);
          continue;
        }
        const out = typeof tc.resultDisplay === 'string' && tc.resultDisplay ? tc.resultDisplay : contentText(tc.result);
        if (!out && tc.status == null) continue;
        const exitCode = exitFromText(contentText(tc.result)) ?? exitFromText(out);
        const ev = { kind: 'tool_result', text: clip(out), isError: tc.status === 'error' || (exitCode != null && exitCode !== 0), toolUseId: id, tool: { name } };
        if (exitCode != null) ev.exitCode = exitCode;
        push(tts, ev, m.id && `${data.sessionId}:${m.id}:tr${i}`);
      }
    }
  }
  if (!events.length) return [];
  const project = geminiProject(hashDirOf(file), opts.cwdByHash);
  const sessionId = String(data.sessionId ?? path.basename(file, '.json'));
  return [makeSession({ agent: 'gemini', sessionId, project, file, events })];
}

/** Parse logs.json (user prompts only). `skipSessions` = ids already seen in chats. */
export async function parseGeminiLogs(file, opts = {}) {
  let data;
  try { data = JSON.parse(await readFile(file, 'utf8')); } catch { if (opts.stats) opts.stats.skipped = (opts.stats.skipped || 0) + 1; return []; }
  if (!Array.isArray(data)) return [];
  const bySession = new Map();
  for (const r of data) {
    if (!r || typeof r !== 'object' || r.type !== 'user') continue;
    const sid = String(r.sessionId ?? 'unknown');
    if (opts.skipSessions && opts.skipSessions.has(sid)) continue;
    const t = userText(r.message);
    if (!t) continue;
    const ts = toIso(r.timestamp);
    if (!bySession.has(sid)) bySession.set(sid, []);
    const evs = bySession.get(sid);
    evs.push({ seq: evs.length, ts, kind: 'user', text: t, uid: makeUid('gemini', ts, 'user', t) });
  }
  const project = geminiProject(hashDirOf(file), opts.cwdByHash);
  return [...bySession].map(([sessionId, events]) => makeSession({ agent: 'gemini', sessionId, project, file, events }));
}

export async function parseGeminiFile(file, opts = {}) {
  return path.basename(file) === 'logs.json' ? parseGeminiLogs(file, opts) : parseGeminiChat(file, opts);
}
