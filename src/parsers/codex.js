// OpenAI Codex CLI rollouts: <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-*.jsonl
// Accepts wrapped lines {timestamp, type, payload} and bare legacy items.
import path from 'node:path';
import { readLines, makeUid, toIso, clip, contentText, makeSession, exitFromText, shellString } from './util.js';

const DROP_USER = /^\s*(<environment_context>|<user_instructions>|<turn_aborted>|<user_shell_command>|# AGENTS\.md instructions for )/;
const REJECTED = /\b(rejected by (the )?user|denied by (the )?user|user (denied|rejected)|approval (was )?denied)\b/i;
const SHELL_NAMES = /^(shell|shell_command|exec_command|container\.exec|local_shell|bash|run_shell_command)$/;

function parseArgs(a) {
  if (a && typeof a === 'object') return a;
  if (typeof a !== 'string') return {};
  try { const v = JSON.parse(a); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export async function parseCodexFile(file, opts = {}) {
  let skipped = 0;
  let sessionId = null;
  let cwd = null;
  let lastTs = null;
  const items = []; // {ts, src:'ri'|'ev', ev}
  const calls = new Map();

  const add = (ts, ev, src = 'ri') => items.push({ ts, src, ev });

  for await (const line of readLines(file)) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { skipped++; continue; }
    if (!o || typeof o !== 'object') { skipped++; continue; }

    let type; let p; let ts;
    if (o.payload && typeof o.payload === 'object' && typeof o.type === 'string') {
      type = o.type; p = o.payload; ts = toIso(o.timestamp) ?? toIso(p.timestamp);
    } else if (o.record_type) {
      continue;
    } else if (typeof o.type === 'string') {
      type = 'response_item'; p = o; ts = toIso(o.timestamp);
    } else if (o.id && (o.timestamp || o.instructions !== undefined)) {
      type = 'session_meta'; p = o; ts = toIso(o.timestamp);
    } else continue;
    if (ts) lastTs = ts; else ts = lastTs;

    if (type === 'session_meta') {
      if (!sessionId && p.id) sessionId = String(p.id);
      if (!cwd && typeof p.cwd === 'string') cwd = p.cwd;
      continue;
    }
    if (type === 'turn_context') {
      if (!cwd && typeof p.cwd === 'string') cwd = p.cwd;
      continue;
    }
    if (type === 'event_msg') {
      if (p.type === 'user_message' && typeof p.message === 'string') {
        const t = p.message.trim();
        if (t && !DROP_USER.test(t)) add(ts, { kind: 'user', text: t }, 'ev');
      } else if (p.type === 'turn_aborted') {
        add(ts, { kind: 'interrupt' });
      }
      continue;
    }
    if (type !== 'response_item') continue;

    if (p.type === 'message') {
      const text = contentText(p.content).trim();
      if (!text) continue;
      if (p.role === 'user') {
        if (!DROP_USER.test(text)) add(ts, { kind: 'user', text });
      } else if (p.role === 'assistant') {
        add(ts, { kind: 'assistant', text });
      }
    } else if (p.type === 'function_call' || p.type === 'local_shell_call' || p.type === 'custom_tool_call') {
      const callId = p.call_id ?? p.id;
      const name = p.type === 'local_shell_call' ? 'local_shell' : String(p.name ?? 'unknown');
      const tool = { name };
      if (p.type === 'local_shell_call') {
        const c = shellString(p.action?.command);
        if (c) tool.command = c;
      } else if (SHELL_NAMES.test(name)) {
        const args = parseArgs(p.arguments);
        const c = shellString(args.command ?? args.cmd);
        if (c) tool.command = c;
      } else {
        const args = parseArgs(p.arguments ?? p.input);
        if (typeof args.path === 'string') tool.path = args.path;
        const patch = typeof p.input === 'string' ? p.input : typeof args.input === 'string' ? args.input : '';
        const pm = /\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(patch);
        if (!tool.path && pm) tool.path = pm[1].trim();
      }
      if (callId) calls.set(callId, name);
      add(ts, { kind: 'tool_use', tool, toolUseId: callId });
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output' || p.type === 'local_shell_call_output') {
      const raw = p.output;
      let text = ''; let exitCode = null;
      if (typeof raw === 'string') {
        const j = parseArgs(raw);
        if (typeof j.output === 'string') {
          text = j.output;
          const ec = j.metadata?.exit_code ?? j.exit_code;
          if (Number.isInteger(ec)) exitCode = ec;
        } else text = raw;
      } else if (raw && typeof raw === 'object') {
        text = typeof raw.content === 'string' ? raw.content : contentText(raw.content ?? raw.output ?? '');
        if (Number.isInteger(raw.metadata?.exit_code)) exitCode = raw.metadata.exit_code;
      }
      if (exitCode == null) exitCode = exitFromText(text);
      const toolUseId = p.call_id;
      if (REJECTED.test(text)) {
        add(ts, { kind: 'rejection', text: '', toolUseId });
        continue;
      }
      const ev = { kind: 'tool_result', text: clip(text), isError: exitCode != null ? exitCode !== 0 : p.success === false, toolUseId };
      if (exitCode != null) ev.exitCode = exitCode;
      const name = calls.get(toolUseId);
      if (name) ev.tool = { name };
      add(ts, ev);
    }
  }
  if (opts.stats) opts.stats.skipped = (opts.stats.skipped || 0) + skipped;

  // Newer Codex writes each user message twice (response_item + event_msg). Prefer response_items.
  const hasRiUser = items.some((x) => x.src === 'ri' && x.ev.kind === 'user');
  const kept = items.filter((x) => !(x.src === 'ev' && x.ev.kind === 'user' && hasRiUser));
  const events = kept.map(({ ts, ev }, i) => ({ seq: i, ts, ...ev, uid: makeUid('codex', ts, ev.kind, (ev.toolUseId ? ev.toolUseId + '|' : '') + (ev.text ?? '')) }));
  if (!events.length) return [];
  const base = path.basename(file, '.jsonl');
  const idFromName = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(base)?.[1];
  return [makeSession({ agent: 'codex', sessionId: sessionId || idFromName || base, project: cwd || 'codex:unknown', file, events, skipped })];
}
