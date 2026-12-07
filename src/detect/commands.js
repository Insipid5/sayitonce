// Repeated failing shell commands, with fix inference.
import { CONFIG } from '../cluster/config.js';
import { familyOf, canonEntity } from './lexicon.js';

const ERR_SIGS = [
  [/command not found/i, 'command not found'],
  [/No such file or directory/i, 'No such file or directory'],
  [/ERR_PNPM_\w+/, null],
  [/Missing script/i, 'Missing script'],
  [/ModuleNotFoundError/, 'ModuleNotFoundError'],
  [/Cannot find module/i, 'Cannot find module'],
  [/EACCES|permission denied/i, 'permission denied'],
  [/unknown (option|flag)/i, null],
  [/ENOENT/, 'ENOENT'],
  [/Usage:/, 'Usage:'],
];
const STRONG_ERR = /(command not found|No such file or directory|ERR_PNPM_\w+|npm ERR!|Missing script|ModuleNotFoundError|Cannot find module|EACCES|permission denied|unknown (option|flag)|ENOENT|Traceback \(most recent call last\))/i;

const PREFIX_WORDS = new Set(['sudo', 'env', 'time', 'nohup', 'exec', 'command']);

/** Split a shell command into its first meaningful segment's words. */
export function commandWords(command) {
  const segs = String(command || '').split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segs) {
    const words = seg.split(/\s+/).filter(Boolean);
    if (words[0] === 'cd' || words[0] === 'export' || words[0] === 'source' || words[0] === '.') continue;
    let i = 0;
    while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || PREFIX_WORDS.has(words[i]))) i++;
    if (i < words.length) return words.slice(i).map((w) => w.replace(/^['"]|['"]$/g, ''));
  }
  return [];
}

export function programOf(command) {
  const w = commandWords(command);
  if (!w.length) return null;
  return w[0].split('/').pop().toLowerCase();
}

export function cmdSigOf(command) {
  const w = commandWords(command);
  if (!w.length) return null;
  const prog = w[0].split('/').pop().toLowerCase();
  const sub = w[1] && /^[a-z][a-z0-9:_-]*$/i.test(w[1]) && !/\.(py|js|ts|sh|mjs|cjs)$/.test(w[1]) ? ` ${w[1].toLowerCase()}` : '';
  if (/^python3?$|^node$|^bash$|^sh$/.test(prog)) return prog;
  return prog + sub;
}

export function errSigOf(output, exitCode) {
  const t = String(output || '');
  for (const [re, label] of ERR_SIGS) {
    const m = re.exec(t);
    if (m) return label || m[0];
  }
  return exitCode != null ? `exit ${exitCode}` : 'error';
}

export function isFailure(result) {
  if (!result) return false;
  if (result.isError === true) return true;
  if (result.exitCode != null && Number(result.exitCode) !== 0) return true;
  if (result.isError == null && result.exitCode == null && STRONG_ERR.test(String(result.text || ''))) return true;
  return false;
}

/** Pair each shell tool_use with its result. */
export function shellCalls(session) {
  const evs = session.events || [];
  const calls = [];
  const byId = new Map();
  for (let i = 0; i < evs.length; i++) {
    const ev = evs[i];
    if (ev.kind === 'tool_use' && ev.tool && ev.tool.command) {
      const c = { ev, index: i, command: String(ev.tool.command), result: null, rejected: false };
      calls.push(c);
      if (ev.toolUseId) byId.set(ev.toolUseId, c);
    } else if (ev.kind === 'tool_result' || ev.kind === 'rejection') {
      let c = ev.toolUseId ? byId.get(ev.toolUseId) : null;
      if (!c) for (let k = calls.length - 1; k >= 0; k--) if (!calls[k].result && !calls[k].rejected) { c = calls[k]; break; }
      if (!c) continue;
      if (ev.kind === 'rejection') c.rejected = true;
      else if (!c.result) c.result = ev;
    }
  }
  return calls;
}

function argsOf(command) {
  return commandWords(command).slice(1).join(' ');
}

/** Detect command failures in one session. */
export function detectCommandFailures(session) {
  const out = [];
  const calls = shellCalls(session).filter((c) => c.result);
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    if (!isFailure(c.result)) continue;
    const cmdSig = cmdSigOf(c.command);
    if (!cmdSig) continue;
    const prog = programOf(c.command);
    const errSig = errSigOf(c.result.text, c.result.exitCode);
    let prefer, avoid;
    const fam = familyOf(prog);
    for (let k = i + 1; k < calls.length && k <= i + CONFIG.CMD_FIX_WINDOW; k++) {
      const n = calls[k];
      if (isFailure(n.result)) continue;
      const np = programOf(n.command);
      if (!np || np === prog) continue;
      if ((fam && familyOf(np) === fam) || (argsOf(n.command) && argsOf(n.command) === argsOf(c.command))) {
        prefer = canonEntity(np); avoid = canonEntity(prog);
        break;
      }
    }
    out.push({
      id: `${c.ev.uid}#cmd`, uid: c.ev.uid, type: 'cmd_failure', agent: session.agent, sessionId: session.sessionId,
      project: session.project, ts: c.result.ts || c.ev.ts || null, quote: c.command.split('\n')[0].slice(0, 200),
      confidence: prefer ? CONFIG.CMD_FAIL_FIX_CONF : CONFIG.CMD_FAIL_CONF,
      polarity: prefer ? 'swap' : 'none', prefer, avoid: avoid || undefined, tokens: [], cmdSig, errSig,
      prev: { tool: c.ev.tool.name, command: c.command },
    });
  }
  return out;
}
