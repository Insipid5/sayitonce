// Shared helpers for the log parsers.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export const MAX_RESULT = 2000;

export function sha1(s) { return createHash('sha1').update(s).digest('hex'); }
export function sha256(s) { return createHash('sha256').update(s).digest('hex'); }

export function makeUid(agent, ts, kind, text) {
  return sha1(`${agent}|${ts ?? ''}|${kind}|${String(text ?? '').slice(0, 200)}`);
}

export function toIso(v) {
  if (v == null || v === '') return null;
  const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function clip(text, max = MAX_RESULT) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) : s;
}

/** Flatten message content (string | blocks[]) to text. */
export function contentText(c) {
  if (c == null) return '';
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.map((b) => {
      if (typeof b === 'string') return b;
      if (!b || typeof b !== 'object') return '';
      if (typeof b.text === 'string') return b.text;
      if (b.type === 'text' && typeof b.content === 'string') return b.content;
      if (b.functionResponse) {
        const r = b.functionResponse.response;
        if (r && typeof r.output === 'string') return r.output;
        if (r && typeof r.error === 'string') return r.error;
        return r ? JSON.stringify(r) : '';
      }
      return '';
    }).filter(Boolean).join('\n');
  }
  if (typeof c === 'object' && typeof c.text === 'string') return c.text;
  return '';
}

/** Stream lines of a file. */
export async function* readLines(file) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) yield line;
  } finally {
    rl.close();
    stream.destroy();
  }
}

/** Sort events by ts (nulls inherit the previous ts), then seq; renumber seq. */
export function finalizeEvents(events) {
  let last = '';
  const keyed = events.map((e, i) => {
    if (e.ts) last = e.ts;
    return { e, k: e.ts || last, i };
  });
  keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i));
  return keyed.map(({ e }, i) => ({ ...e, seq: i }));
}

export function makeSession({ agent, sessionId, project, file, events, skipped = 0 }) {
  const evs = finalizeEvents(events);
  const startedAt = evs.find((e) => e.ts)?.ts ?? null;
  return { agent, sessionId, project, file, startedAt, events: evs, skipped };
}

const EXIT_RES = [
  /^Exit code:?\s*(-?\d+)/m,
  /\bExit Code:\s*(-?\d+)/,
  /Process exited with code (-?\d+)/i,
  /\bexit(?:ed)? (?:status|code) (-?\d+)/i,
];
export function exitFromText(text) {
  for (const re of EXIT_RES) {
    const m = re.exec(text || '');
    if (m) return Number(m[1]);
  }
  return null;
}

/** Unwrap `bash -lc "<cmd>"` style arrays into a shell string. */
export function shellString(cmd) {
  if (cmd == null) return undefined;
  if (typeof cmd === 'string') return cmd;
  if (Array.isArray(cmd)) {
    const parts = cmd.map(String);
    if (parts.length >= 3 && /(^|\/)(ba|z|da)?sh$/.test(parts[0]) && /^-l?c$|^-lc$|^-c$/.test(parts[1])) {
      return parts.slice(2).join(' ');
    }
    if (parts.length >= 3 && /(^|\\|\/)(powershell|pwsh)(\.exe)?$/i.test(parts[0]) && /^-Command$/i.test(parts[1])) {
      return parts.slice(2).join(' ');
    }
    return parts.join(' ');
  }
  return undefined;
}
