// Cursor (stretch): reads state.vscdb via node:sqlite (Node 22.5+). User bubbles only.
import { makeUid, toIso, makeSession } from './util.js';

export async function loadSqlite() {
  try {
    const mod = await import('node:sqlite');
    return mod.DatabaseSync ? mod : null;
  } catch { return null; }
}

/** Parse a Cursor state.vscdb. Returns Session[]; pushes a note when sqlite is unavailable. */
export async function parseCursorDb(file, opts = {}) {
  const notes = opts.stats?.notes;
  const sqlite = await loadSqlite();
  if (!sqlite) {
    if (notes && !notes.includes(CURSOR_NOTE)) notes.push(CURSOR_NOTE);
    return [];
  }
  let db;
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
  } catch {
    if (notes) notes.push('Cursor database could not be opened.');
    return [];
  }
  const sessions = [];
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
    const rows = (sql) => { try { return db.prepare(sql).all(); } catch { return []; } };
    const kv = [];
    for (const t of ['cursorDiskKV', 'ItemTable']) {
      if (!tables.has(t)) continue;
      kv.push(...rows(`SELECT key, value FROM ${t} WHERE key LIKE 'composerData:%' OR key LIKE 'bubbleId:%'`));
    }
    const composers = new Map();
    const bubbles = new Map();
    for (const { key, value } of kv) {
      let v;
      try { v = JSON.parse(typeof value === 'string' ? value : Buffer.from(value).toString('utf8')); } catch { if (opts.stats) opts.stats.skipped++; continue; }
      if (!v || typeof v !== 'object') continue;
      if (key.startsWith('composerData:')) composers.set(key.slice(13), v);
      else {
        const [, cid, bid] = key.split(':');
        if (!bubbles.has(cid)) bubbles.set(cid, []);
        bubbles.get(cid).push({ bid, ...v });
      }
    }
    for (const [cid, comp] of composers) {
      const events = [];
      const order = Array.isArray(comp.fullConversationHeadersOnly) ? comp.fullConversationHeadersOnly.map((h) => h.bubbleId) : null;
      const list = bubbles.get(cid) || (Array.isArray(comp.conversation) ? comp.conversation.map((b) => ({ bid: b.bubbleId, ...b })) : []);
      const byId = new Map(list.map((b) => [b.bid, b]));
      const seq = order ? order.map((id) => byId.get(id)).filter(Boolean) : list;
      for (const b of seq) {
        if (b.type !== 1 || typeof b.text !== 'string' || !b.text.trim()) continue;
        const ts = toIso(b.createdAt ?? b.timingInfo?.clientStartTime ?? comp.createdAt);
        events.push({ seq: events.length, ts, kind: 'user', text: b.text.trim(), uid: b.bid ? `cursor:${b.bid}` : makeUid('cursor', ts, 'user', b.text) });
      }
      if (events.length) sessions.push(makeSession({ agent: 'cursor', sessionId: cid, project: `cursor:${cid.slice(0, 8)}`, file, events }));
    }
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
  return sessions;
}

export const CURSOR_NOTE = 'Cursor skipped (needs Node 22.5+)';
