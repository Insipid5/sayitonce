// Shared holdout evaluation (used by test/detect.test.js and printable on its own:
//   node test/holdout.mjs
// The holdout set was labelled by a different builder without looking at the detection rules.
// It is message-level: each row is one user message plus the kind of event before it, so it
// measures signal detection (is this a correction?), not clustering.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { detectSession } from '../src/detect/signals.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const HOLDOUT = join(HERE, 'fixtures', 'holdout', 'holdout.jsonl');

function sessionFor(row, i) {
  const ts = (m) => `2026-11-01T10:${String(m).padStart(2, '0')}:00.000Z`;
  const ev = [{ seq: 0, ts: ts(0), kind: 'user', text: 'Please implement the next task.', uid: `h${i}-0` }];
  const prev = row.prevKind || 'assistant';
  if (prev === 'tool_use' || prev === 'tool_result' || prev === 'rejection') {
    ev.push({ seq: 1, ts: ts(1), kind: 'assistant', text: 'Running a command.', uid: `h${i}-1` });
    ev.push({ seq: 2, ts: ts(2), kind: 'tool_use', tool: { name: 'Bash', command: 'ls' }, toolUseId: `t${i}`, uid: `h${i}-2` });
    if (prev === 'tool_result') ev.push({ seq: 3, ts: ts(3), kind: 'tool_result', toolUseId: `t${i}`, text: 'ok', isError: false, uid: `h${i}-3` });
  } else if (prev === 'interrupt') {
    ev.push({ seq: 1, ts: ts(1), kind: 'assistant', text: 'Working on it.', uid: `h${i}-1` });
    ev.push({ seq: 2, ts: ts(2), kind: 'interrupt', uid: `h${i}-2` });
  } else {
    ev.push({ seq: 1, ts: ts(1), kind: 'assistant', text: 'Done. Anything else?', uid: `h${i}-1` });
  }
  // a rejection reason arrives as a rejection event, everything else as a user message
  ev.push({ seq: ev.length, ts: ts(9), kind: prev === 'rejection' ? 'rejection' : 'user', text: row.text, toolUseId: `t${i}`, uid: `h${i}-x` });
  return { agent: 'claude', sessionId: `h${i}`, project: '/holdout', events: ev };
}

export function evaluateHoldout(file = HOLDOUT) {
  const rows = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const misses = [], falseAlarms = [];
  rows.forEach((row, i) => {
    const hit = detectSession(sessionFor(row, i)).some((s) => s.uid === `h${i}-x`);
    const pos = row.label === 'correction';
    if (hit && pos) tp++;
    else if (hit) { fp++; falseAlarms.push(row.text); }
    else if (pos) { fn++; misses.push(row.text); }
    else tn++;
  });
  return { n: rows.length, tp, fp, fn, tn, precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1), misses, falseAlarms };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const r = evaluateHoldout();
  console.log(`holdout: n=${r.n} precision=${r.precision.toFixed(3)} recall=${r.recall.toFixed(3)} (tp=${r.tp} fp=${r.fp} fn=${r.fn} tn=${r.tn})`);
  if (process.argv.includes('--verbose')) {
    for (const m of r.misses) console.log('  missed:', m);
    for (const f of r.falseAlarms) console.log('  false alarm:', f);
  }
}
