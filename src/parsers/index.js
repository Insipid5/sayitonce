// sayitonce parsers: Interface A (plan section 3).
//
//   parseAll({agents, roots, paths, since, projects, now, stats, env, home}) -> AsyncIterable<Session>
//       agents   ['claude','codex','gemini','cursor'] subset; default all (cursor only if its DB exists)
//       roots    {claude?, codex?, gemini?, cursor?} overrides of discoverRoots()
//       paths    dirs/files given on the command line; a dir holding claude/ codex/ gemini/
//                (like fixtures/demo) or projects/ sessions/ tmp/ is treated as roots,
//                any other dir is walked and each file sniffed. When set, default roots are not scanned.
//       since    Date | ISO | '90d' | 'all' | null. Files older than it are skipped, events before it dropped.
//       projects [abs path] keep sessions whose project is (inside) one of them
//       now      Date | ISO, used to resolve relative `since`
//       stats    optional object, filled with {files, sessions, skipped, notes[], agents:{a:{files,sessions}}}
//     The returned iterable also carries `.stats` (same object). Sessions are yielded per agent
//     (claude, codex, gemini, cursor), oldest file first, so the original of a resumed Claude session
//     comes before its copy. Duplicate events across files share a `uid`: the caller dedupes.
//   parseFile(path, agentHint?, {stats, cwdByHash}) -> Promise<Session[]>   (sniffs when no hint)
//   discoverRoots({env, home, platform}), parseSince(since, now), sniffFile(path), inProjects(project, list)
//   cwdHash(cwd)  sha256 used by Gemini for tmp/<hash> dirs
//
// Session = {agent, sessionId, project, file, startedAt, events, skipped}
// Event   = {seq, ts, kind:'user'|'assistant'|'tool_use'|'tool_result'|'interrupt'|'rejection',
//            text?, tool?:{name, command?, path?}, toolUseId?, isError?, exitCode?, uid}
import path from 'node:path';
import os from 'node:os';
import { stat } from 'node:fs/promises';
import { parseClaudeFile } from './claude.js';
import { parseCodexFile } from './codex.js';
import { parseGeminiChat, parseGeminiLogs, cwdHash } from './gemini.js';
import { parseCursorDb, CURSOR_NOTE } from './cursor.js';
import {
  AGENTS, discoverRoots, parseSince, listAgentFiles, rootsForDir, listCandidateFiles,
  sniffFile, fileTimeRange, inProjects, mtimeMs,
} from '../discover.js';

export { discoverRoots, parseSince, sniffFile, inProjects, cwdHash, AGENTS, CURSOR_NOTE };

const LABEL = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor' };

export function newStats() {
  return { files: 0, sessions: 0, skipped: 0, notes: [], agents: {} };
}

/** Parse a single file. */
export async function parseFile(file, agentHint, opts = {}) {
  const agent = agentHint || (await sniffFile(file));
  const o = { stats: opts.stats, cwdByHash: opts.cwdByHash, skipSessions: opts.skipSessions };
  try {
    if (agent === 'claude') return await parseClaudeFile(file, o);
    if (agent === 'codex') return await parseCodexFile(file, o);
    if (agent === 'gemini') return path.basename(file) === 'logs.json' ? await parseGeminiLogs(file, o) : await parseGeminiChat(file, o);
    if (agent === 'cursor') return await parseCursorDb(file, o);
  } catch (err) {
    if (opts.stats) opts.stats.notes.push(`Could not read ${path.basename(file)}: ${err.code || err.message}`);
    return [];
  }
  return [];
}

function tildify(p, home) {
  return home && p.startsWith(home) ? '~' + p.slice(home.length) : p;
}

async function sortChrono(files) {
  const withT = await Promise.all(files.map(async (f) => ({ f, ...(await fileTimeRange(f)) })));
  withT.sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : a.last < b.last ? -1 : a.last > b.last ? 1 : a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
  return withT.map((x) => x.f);
}

function filterSession(s, sinceIso, projects) {
  if (!inProjects(s.project, projects)) return null;
  if (sinceIso) {
    const events = s.events.filter((e) => !e.ts || e.ts >= sinceIso);
    if (!events.some((e) => e.ts)) return null;
    if (events.length !== s.events.length) {
      return { ...s, events: events.map((e, i) => ({ ...e, seq: i })), startedAt: events.find((e) => e.ts)?.ts ?? null };
    }
  }
  return s.events.length ? s : null;
}

export function parseAll(opts = {}) {
  const stats = opts.stats || newStats();
  stats.notes ||= [];
  stats.agents ||= {};
  const it = gen(opts, stats);
  it.stats = stats;
  return it;
}

async function* gen(opts, stats) {
  const home = opts.home ?? os.homedir();
  const now = opts.now ? new Date(opts.now) : new Date();
  const since = parseSince(opts.since ?? null, now);
  const sinceIso = since ? since.toISOString() : null;
  const sinceMs = since ? since.getTime() : 0;
  const projects = opts.projects && opts.projects.length ? opts.projects : null;
  const want = new Set(opts.agents && opts.agents.length ? opts.agents : AGENTS);
  const explicitAgents = !!(opts.agents && opts.agents.length);

  // Resolve sources: roots per agent + loose files (sniffed).
  let roots = {};
  const loose = { claude: [], codex: [], gemini: [], cursor: [] };
  if (opts.paths && opts.paths.length) {
    for (const p of opts.paths) {
      let st;
      try { st = await stat(p); } catch { stats.notes.push(`Path not found: ${p}`); continue; }
      if (st.isDirectory()) {
        const r = await rootsForDir(p);
        if (r) { roots = { ...roots, ...r }; continue; }
        for (const f of await listCandidateFiles(p)) {
          const a = await sniffFile(f);
          if (a) loose[a].push(f);
        }
      } else {
        const a = await sniffFile(p);
        if (a) loose[a].push(p); else stats.notes.push(`Unrecognised file skipped: ${path.basename(p)}`);
      }
    }
  } else {
    roots = { ...discoverRoots({ env: opts.env, home }), ...(opts.roots || {}) };
  }
  if (opts.paths && opts.paths.length && opts.roots) roots = { ...roots, ...opts.roots };

  const cwdByHash = new Map();
  const remember = (s) => {
    if (s.project && !/^(gemini|codex|cursor):/.test(s.project) && !cwdByHash.has(s.project)) {
      cwdByHash.set(cwdHash(s.project), s.project);
    }
  };
  const bump = (agent, key, n = 1) => {
    stats.agents[agent] ||= { files: 0, sessions: 0 };
    stats.agents[agent][key] += n;
  };

  for (const agent of AGENTS) {
    if (!want.has(agent)) continue;
    let files = [...loose[agent]];
    if (roots[agent]) {
      const { files: found, exists } = await listAgentFiles(agent, roots[agent]);
      if (!exists && !loose[agent].length) {
        if (agent !== 'cursor' || explicitAgents) {
          if (!opts.paths || explicitAgents) stats.notes.push(`No ${LABEL[agent]} logs found at ${tildify(roots[agent], home)}`);
        }
      }
      files.push(...found);
    }
    if (!files.length) continue;
    if (agent === 'claude' || agent === 'codex') files = await sortChrono(files);

    const chatIds = new Set();
    // logs.json last, so chat sessions win
    if (agent === 'gemini') files = [...files.filter((f) => path.basename(f) !== 'logs.json'), ...files.filter((f) => path.basename(f) === 'logs.json')];

    for (const f of files) {
      if (sinceMs && agent !== 'cursor' && (await mtimeMs(f)) < sinceMs) continue;
      stats.files++;
      bump(agent, 'files');
      const sessions = await parseFile(f, agent, { stats, cwdByHash, skipSessions: chatIds });
      for (const s0 of sessions) {
        if (agent === 'gemini' && path.basename(f) !== 'logs.json') chatIds.add(s0.sessionId);
        if (agent === 'claude' || agent === 'codex') remember(s0);
        const s = filterSession(s0, sinceIso, projects);
        if (!s) continue;
        stats.sessions++;
        bump(agent, 'sessions');
        yield s;
      }
    }
  }
}

/** Convenience: collect parseAll into an array. */
export async function collectAll(opts = {}) {
  const it = parseAll(opts);
  const out = [];
  for await (const s of it) out.push(s);
  return { sessions: out, stats: it.stats };
}
