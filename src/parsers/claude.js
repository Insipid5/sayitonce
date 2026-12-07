// Claude Code session logs: <root>/projects/<escaped-cwd>/<sessionId>.jsonl
import path from 'node:path';
import { readLines, makeUid, toIso, clip, contentText, makeSession, exitFromText } from './util.js';

const PREFILTER = /"type"\s*:\s*"(user|assistant)"/;
const SYNTHETIC = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|system-reminder|user-prompt-submit-hook|task-notification|bash-input|bash-stdout|bash-stderr)\b/;
const SYNTHETIC_PREFIX = /^\s*(Caveat:|This session is being continued from a previous conversation)/;
const REMINDER_SPAN = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const INTERRUPT = /^\s*\[Request interrupted by user( for tool use)?\]\s*$/;
const REJECT = /The user doesn't want to (proceed with this tool use|take this action)/;
const REJECT_REASON = /the user said:\s*/i;
const FILE_TOOLS = new Set(['Edit', 'Write', 'Read', 'MultiEdit', 'NotebookEdit', 'NotebookRead']);

/** Clean a human text block. Returns null when the text is synthetic. */
export function cleanUserText(raw) {
  if (typeof raw !== 'string') return null;
  if (SYNTHETIC.test(raw) || SYNTHETIC_PREFIX.test(raw)) return null;
  const s = raw.replace(REMINDER_SPAN, '').trim();
  return s ? s : null;
}

function toolInfo(block) {
  const input = block.input && typeof block.input === 'object' ? block.input : {};
  const tool = { name: String(block.name ?? 'unknown') };
  if (tool.name === 'Bash' || tool.name === 'BashOutput' || typeof input.command === 'string' && /bash|shell/i.test(tool.name)) {
    if (typeof input.command === 'string') tool.command = input.command;
  }
  if (FILE_TOOLS.has(tool.name) || input.file_path || input.notebook_path) {
    const p = input.file_path ?? input.notebook_path ?? input.path;
    if (typeof p === 'string') tool.path = p;
  }
  return tool;
}

/**
 * Parse one Claude Code jsonl file. Returns [Session] (or [] if empty).
 * @param {string} file
 * @param {{stats?:{skipped:number}}} [opts]
 */
export async function parseClaudeFile(file, opts = {}) {
  const events = [];
  let skipped = 0;
  let sessionId = null;
  let cwd = null;
  const toolNames = new Map();

  const push = (o, idx, ev) => {
    const ts = toIso(o.timestamp);
    const uid = o.uuid ? (idx === 0 ? String(o.uuid) : `${o.uuid}#${idx}`) : makeUid('claude', ts, ev.kind, ev.text);
    events.push({ seq: events.length, ts, ...ev, uid });
  };

  for await (const line of readLines(file)) {
    if (!line.trim()) continue;
    if (!PREFILTER.test(line)) continue;
    let o;
    try { o = JSON.parse(line); } catch { skipped++; continue; }
    if (!o || typeof o !== 'object') { skipped++; continue; }
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    if (!cwd && typeof o.cwd === 'string') cwd = o.cwd;
    if (!sessionId && typeof o.sessionId === 'string') sessionId = o.sessionId;
    if (o.isSidechain || o.isMeta || !o.message) continue;
    const content = o.message.content;

    if (o.type === 'user') {
      const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
      let idx = 0;
      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text') {
          if (typeof b.text === 'string' && INTERRUPT.test(b.text)) { push(o, idx++, { kind: 'interrupt' }); continue; }
          const t = cleanUserText(b.text);
          if (t != null) push(o, idx++, { kind: 'user', text: t });
        } else if (b.type === 'tool_result') {
          const text = contentText(b.content);
          const toolUseId = b.tool_use_id;
          if (REJECT.test(text)) {
            const m = REJECT_REASON.exec(text);
            const reason = m ? text.slice(m.index + m[0].length).trim() : '';
            push(o, idx++, { kind: 'rejection', text: reason, toolUseId });
            continue;
          }
          if (INTERRUPT.test(text)) { push(o, idx++, { kind: 'interrupt', toolUseId }); continue; }
          const isError = b.is_error === true;
          let exitCode = exitFromText(text);
          if (exitCode == null && o.toolUseResult && typeof o.toolUseResult === 'object' && Number.isInteger(o.toolUseResult.exitCode)) exitCode = o.toolUseResult.exitCode;
          const ev = { kind: 'tool_result', text: clip(text), isError: isError || (exitCode != null && exitCode !== 0), toolUseId };
          if (exitCode != null) ev.exitCode = exitCode;
          const name = toolNames.get(toolUseId);
          if (name) ev.tool = { name };
          push(o, idx++, ev);
        }
      }
    } else {
      const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
      let idx = 0;
      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          push(o, idx++, { kind: 'assistant', text: b.text });
        } else if (b.type === 'tool_use') {
          const tool = toolInfo(b);
          if (b.id) toolNames.set(b.id, tool.name);
          push(o, idx++, { kind: 'tool_use', tool, toolUseId: b.id });
        }
      }
    }
  }
  if (opts.stats) opts.stats.skipped = (opts.stats.skipped || 0) + skipped;
  const base = path.basename(file, '.jsonl');
  const project = cwd || unescapeProjectDir(path.basename(path.dirname(file)));
  if (!events.length) return [];
  return [makeSession({ agent: 'claude', sessionId: base || sessionId, project, file, events, skipped })];
}

/** Best-effort reverse of Claude's `/` -> `-` dir escaping (lossy). */
export function unescapeProjectDir(name) {
  if (!name) return 'unknown';
  return name.startsWith('-') ? name.replace(/-/g, '/') : name;
}

/** Escape a cwd the way Claude Code names its project dirs. */
export function escapeProjectDir(cwd) {
  return String(cwd).replace(/[^A-Za-z0-9]/g, '-');
}
