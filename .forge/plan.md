# sayitonce v1 build plan

"Say it once. Your agent remembers." Zero-dependency Node 18+ CLI, ESM, `npx sayitonce`. No LLM, no network, deterministic.

Grounding: `/home/user` has no sayitonce repo yet. I mirrored the conventions of the sibling zero-dep CLI at `/home/user/digsite` (`type: module`, `bin/`, `src/`, `test/` with `node --test`, `docs/index.html` for Pages, `skills/<name>/SKILL.md`, `files` whitelist, MIT). Nothing from memory was used. The Codex and Gemini log shapes below are from my knowledge, not verified on disk, so those parsers must be tolerant and WP1 should check against a real file if one is available.

## 1. Repo layout

```
sayitonce/
  package.json            name sayitonce, type module, bin {sayitonce: bin/sayitonce.js}, engines >=18,
                          files [bin, src, fixtures/demo, skills, README.md, LICENSE], scripts.test "node --test"
  bin/sayitonce.js        shebang, calls src/cli.js main(argv)
  src/
    cli.js                arg parsing, command dispatch, exit codes               (WP2)
    discover.js           find log files per agent, apply --since/--project       (WP1)
    parsers/claude.js  codex.js  gemini.js  cursor.js  index.js                    (WP1)
    redact.js             secrets/emails/paths redaction                          (WP1)
    detect/signals.js     explicit, interrupt, rejection, restated                (WP2)
    detect/commands.js    repeated failing shell commands                         (WP2)
    detect/lexicon.js     entity families, stopwords, synonyms, verb table        (WP2)
    cluster/normalize.js  cluster.js  config.js (all thresholds)                  (WP2)
    rules/templates.js  dedupe.js  scope.js                                       (WP2)
    apply.js  hooks.js    marked-block writer, diff, backup; hook generator       (WP2)
    pipeline.js           scan(opts) -> Report (the only thing WP3 consumes)      (WP2)
    report/terminal.js  html.js  card.js                                          (WP3)
  fixtures/demo/          synthetic corpus + manifest.json + expected.json        (WP1)
  scripts/gen-fixtures.mjs  seeded generator, output committed                    (WP1)
  test/                   parsers.test.js redact.test.js (WP1); detect/cluster/rules/apply/cli.test.js (WP2);
                          report.test.js (WP3); fixtures/holdout/ (WP1); fixtures/report.sample.json (WP3)
  skills/sayitonce/SKILL.md, .claude-plugin/plugin.json + marketplace.json        (WP3)
  docs/index.html, docs/demo-report.html, docs/social-preview.png                 (WP3)
  assets/ banner.png hero.gif terminal.gif mark.svg                               (WP3)
  README.md CHANGELOG.md CONTRIBUTING.md SECURITY.md LICENSE .github/workflows/ci.yml (node 18/20/22)
```

## 2. CLI

```
sayitonce [path...]            scan default locations (or given dirs/files), print terminal report
sayitonce apply [path...]      propose rules for the current project; prints a diff, writes nothing
  --write                      actually write (creates backup first)
  --target claude|agents|both  default: whichever file exists in project root, else CLAUDE.md
  --global                     also write global-scope rules to ~/.claude/CLAUDE.md
  --hooks                      also write the PreToolUse guard (section 7)
  --include-covered --include-unfixed
Common: --demo  --json  --html <file>  --card <file.svg>  --since <Nd|Nw|Nm|all> (default 90d)
        --project <path> (repeatable)  --agent claude|codex|gemini|cursor (repeatable; default all found)
        --min-count <n> (default 2)  --top <n> (default 10)  --no-redact  --no-color  -h  -v
```

- `--demo` scans `fixtures/demo` and pins "now" to `expected.json.now`. `apply --demo` only ever prints the diff. `SAYITONCE_NOW=<ISO>` overrides the clock for tests.
- Env overrides for roots: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GEMINI_HOME` (fall back to `~/.claude`, `~/.codex`, `~/.gemini`).
- Exit codes: 0 ok (also when nothing found), 1 runtime error, 2 bad usage. `--json` prints only JSON to stdout; notes go to stderr.
- Unknown path argument: sniff each file (first non-empty line / top-level JSON keys) to pick a parser.

## 3. Interface A: parsers to detection (WP1 produces, WP2 consumes)

`parseAll({agents, roots, since, projects, now}) -> AsyncIterable<Session>`; also `parseFile(path, agentHint?) -> Session[]`.

```js
Session = { agent:"claude"|"codex"|"gemini"|"cursor", sessionId, project /*abs cwd or "gemini:<hash8>"*/,
            file, startedAt /*ISO*/, events: Event[] }      // events sorted by ts, then seq
Event   = { seq, ts /*ISO or null*/, kind, text?, tool?, toolUseId?, isError?, exitCode?, uid }
kind    = "user"            // real human text only
        | "assistant"       // assistant prose
        | "tool_use"        // tool:{name, command? /*shell string*/, path? /*file tools*/}
        | "tool_result"     // text = output truncated to 2000 chars, isError, exitCode
        | "interrupt"       // user interrupted
        | "rejection"       // user denied a tool use; text = user's reason or ""
uid     = stable id: source uuid if present, else sha1(agent|ts|kind|text.slice(0,200))
```

Parser rules (all: never throw on a bad line; count skipped lines in `stats.skipped`):

- **Claude** (`projects/*/*.jsonl`, streamed with `readline`). Prefilter: skip lines without `"type":"user"` or `"type":"assistant"` before `JSON.parse`. Drop `isSidechain`, `isMeta`, and anything without `message`. User string content or text blocks become `user`, unless the text matches `^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|system-reminder|user-prompt-submit-hook|task-notification|bash-input|bash-stdout)` or starts with `Caveat:` / `This session is being continued from a previous conversation`. Strip embedded `<system-reminder>...</system-reminder>` spans, and drop the message if nothing is left. `[Request interrupted by user]` and `[Request interrupted by user for tool use]` become `interrupt`. A `tool_result` whose content matches `/The user doesn't want to (proceed with this tool use|take this action)/` becomes `rejection`; the reason is the text after `/the user said:\s*/i` if present. Other tool_results become `tool_result`. Assistant `tool_use` blocks become `tool_use` (`Bash` gives `command = input.command`; Edit/Write/Read give `path`).
- **Resume duplication**: resumed Claude sessions copy earlier lines into a new file. The pipeline keeps a global `Set<uid>` and drops repeats. This is required for exact counts.
- **Codex** (`sessions/**/rollout-*.jsonl`). Accept wrapped lines `{timestamp,type,payload}` and bare legacy items. `session_meta` gives sessionId and cwd. `response_item` + `payload.type=="message"` + `role=="user"` (content `input_text`) becomes `user`. Drop texts starting with `<environment_context>`, `<user_instructions>`, `<turn_aborted>`. `event_msg` `user_message` is the same message (dedupe by uid hash). `function_call` / `local_shell_call` becomes `tool_use` (JSON-parse `arguments`; `command` array joined with spaces, unwrapping `bash -lc <str>`). `function_call_output` becomes `tool_result` (parse `output` JSON for `metadata.exit_code`; `isError = exit != 0`). `event_msg` `turn_aborted` becomes `interrupt`. An output containing `denied|rejected by user` becomes `rejection`.
- **Gemini**. `tmp/<hash>/chats/*.json` is `{sessionId, messages:[{type:"user"|"gemini", content, timestamp, toolCalls?}]}`; `logs.json` is `[{sessionId, type:"user", message, timestamp}]`. Prefer chats, and use logs.json only for sessionIds not seen in chats. `toolCalls` with name `run_shell_command` become `tool_use` + `tool_result`. Project: build a map `sha256(cwd) -> cwd` from every cwd seen in Claude/Codex sessions and resolve `<hash>` through it; otherwise `gemini:<hash8>`.
- **Cursor** (stretch, WP1 last). Only if `await import('node:sqlite')` succeeds; read `cursorDiskKV` / `ItemTable` rows keyed `composerData:*` / `bubbleId:*`, user bubbles only. Otherwise push a note "Cursor skipped (needs Node 22.5+)" to `stats.notes`. Not part of acceptance.
- **redact.js**: `redact(text, {home}) -> string`, applied by the pipeline to every quote and to rule text. Patterns: `sk-[A-Za-z0-9_-]{20,}`, `gh[pousr]_[A-Za-z0-9]{30,}`, `github_pat_\w{20,}`, `AKIA[0-9A-Z]{16}`, `xox[baprs]-[\w-]{10,}`, JWT `eyJ[\w-]+\.[\w-]+\.[\w-]+`, `Bearer\s+\S{16,}`, `(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+` (keep the key, mask the value), PEM blocks, URL userinfo, any `[A-Za-z0-9+/=_-]{40,}`, emails to `<email>`, home dir to `~`, `/Users/<name>/` and `/home/<name>/` to `~/`. Quotes are truncated to 160 chars after redaction.

## 4. Detection (WP2)

Split each `user` text into sentences (max 3 signals per message). Strip fenced code and `>` quotes before cue matching. Drop messages over 600 chars or that look like logs (3+ lines matching `/^\s*(at |\d{2}:\d{2}|Traceback|error[: ]|npm ERR)/i`).

```js
Signal = { id, type:"explicit"|"interrupt"|"rejection"|"restated"|"cmd_failure", agent, sessionId, project, ts,
           quote /*raw sentence*/, confidence, polarity:"swap"|"neg"|"pos"|"none",
           prefer?, avoid?, tokens:[], prev?:{tool, command} /*last assistant tool_use*/ , cmdSig?, errSig? }
```

Confidence is a sum; keep signals at 0.5 or more (`restated` is kept at 0.35 and only survives via clustering).

| Cue (case-insensitive) | Weight |
|---|---|
| message starts `^(no|nope|nah|wrong|stop|wait|ugh)\b[,.! ]` | +0.5 |
| `\bi (already |just )?(told|said|asked)\b`, `\bhow many times\b`, `\b(again|once more)\b` together with a negator | +0.6 |
| sentence starts `^(please )?(don'?t|do not|never|stop|quit)\s+\w+` | +0.5 |
| swap patterns (below) | +0.6 |
| `\binstead\b`, `\bthat'?s (wrong|not (right|what i))\b`, `\bwhy (did|are|do) you\b`, `\bnot that\b` | +0.4 |
| sentence starts `^(always|make sure|remember to|you (need|have) to|we (use|always|never))\b` | +0.35 (type `restated` if no other cue) |
| previous event is assistant/tool_use/tool_result | +0.15 |
| previous event within 2 is `interrupt` (type `interrupt`) | +0.3 |
| is a `rejection` reason with non-empty text (type `rejection`) | +0.5 base |
| `avoid` entity occurs in one of the 3 preceding tool_use commands | +0.25 |
| length 200 chars or less | +0.1 |
| ends with `?` and has no negator | -0.4 |
| first user message of the session | -0.2 |
| benign list: `^no (problem|worries|rush|need)`, `don'?t worry`, `never ?mind`, `^no,? (that|it|this|you)('?s| is|'?re| are) (fine|right|good|ok|correct|perfect)`, `^stop (the|that|this) (server|process|container|watcher|build)`, `\b(run|try|do) (it|that|them) again\b` without a negator | drop |

Swap patterns, with `X` and `Y` matched as lexicon entities or backticked/short tokens `[\w@./+-]{2,30}`:
- `\buse\s+(X)\b[^.\n]{0,40}?\b(?:not|instead of|rather than|never|over)\s+(Y)\b`
- `\b(?:not|don'?t use|stop using|never use|no)\s+(Y)\b[^.\n]{0,40}?\b(?:use|it'?s|we use|with)\s+(X)\b`
- `\b(X),?\s+not\s+(Y)\b` and `\b(Y)\s*(?:->|=>|→)\s*(X)\b`
- Context inference: sentence has only `prefer` ("we use pnpm here") and `prev.command` contains a different member of the same lexicon family, so set `avoid` to that member.

Lexicon families (`lexicon.js`): pkg {npm, pnpm, yarn, bun, npx, pnpx, bunx}; py {python, python3, pip, pip3, uv, poetry, pipenv, conda}; test {jest, vitest, mocha, pytest, unittest, playwright, cypress}; lint {eslint, biome, prettier, ruff, black, flake8}; build {make, just, turbo, nx, vite, webpack}; container {docker, podman, docker-compose, "docker compose"}; vcs {"git push --force", "--force-with-lease", rebase, merge, main, master}; lang {typescript, javascript, ts, js}; plus quoting, tabs/spaces.

**Command failures** (`commands.js`). For each `tool_use` with `command` whose `tool_result` has `isError` or output matching an error regex:
- `cmdSig` = first command segment (split on `&&|;|\|`, drop a leading `cd x`, env assignments, `sudo`), then program plus first subcommand (`npm install`, `python`, `pytest`).
- `errSig` = first match of: `command not found`, `No such file or directory`, `ERR_PNPM_\w+`, `Missing script`, `ModuleNotFoundError`, `Cannot find module`, `EACCES|permission denied`, `unknown (option|flag)`, `ENOENT`, `Usage:`; otherwise `exit <code>`.
- Fix inference: within the next 4 tool_uses in the session, a successful command whose program is in the same lexicon family, or whose args equal the failed args, gives `prefer` = that program and `avoid` = the failed program.
- Emit a signal with confidence 0.5 (0.7 with a fix). The repeat requirement is enforced by clustering (2+ sessions).

## 5. Clustering (WP2; this part decides quality)

**Normalize** (`normalize.js`): NFKC, lowercase, expand contractions (`don't|dont` to `do not`, `can't`), replace URLs and paths with `<path>`, strip leading fillers (`no|nope|stop|wait|again|please|ffs|i told you( to)?|i said|like i said|as i said`, repeated), tokenise `[a-z0-9][a-z0-9+#._-]*`. Drop stopwords (about 120) but keep `not never no always without before after instead only`. Light stemmer (`-ing/-ed/-es/-s` with a length guard, plus an irregular table). Synonym map: {comments, docstring, jsdoc} to comment; {md, markdown, readme, docs, documentation, summary} to doc; {master} to main; {permission, confirm, approval, asking} to ask; {tests, spec, specs} to test; {commits, committing} to commit. Features: `tokens` (set), `shingles` (char 4-grams of the joined string), `polarity`, `prefer`, `avoid`.

**Stage 1, exact keys** (high precision):
- `swap:<prefer>><avoid>` when both are known. Explicit corrections and command failures with the same pair land in the same cluster.
- `avoid:<y>` (neg polarity, entity only) and `prefer:<x>` (pos, entity only). After keying, fold `avoid:y` into `swap:*>y`, and `prefer:x` into `swap:x>*`, when exactly one such swap cluster shares a project with it.
- Conflicts: if `swap:a>b` and `swap:b>a` exist in the same project, keep both, set `conflictsWith`, and `apply` only writes the one with the later `lastSeen`.

**Stage 2, fuzzy** (for unkeyed signals). IDF is computed over all user sentences in the scan (not only signals), with `idf = ln((N+1)/(df+1))+1`.
`sim(a,b) = 0.60*weightedJaccard(tokens, idf) + 0.25*jaccard(shingles) + 0.15*(polarity equal)`.
Hard veto: `neg` vs `pos` polarity never merge; different known entities of the same family never merge.
Algorithm: average-link agglomerative, not single-link (which chains). Start with singletons, repeatedly merge the pair with the highest average pairwise sim at or above `T_MERGE = 0.42`, tie-break by lowest signal id. Input sorted by `(ts, id)` for determinism. If n exceeds 4000, keep the top 4000 by confidence and block candidate pairs to those sharing one token with idf above the median.

**Stage 3**: merge a fuzzy cluster into a keyed cluster when average sim to it is 0.55 or more and polarity is compatible.

**Survival**: `count >= --min-count`, `sessions >= 2`, `sum(confidence) >= 1.2`. `count` is the number of signals after uid dedupe; identical normalized quotes within 60 seconds in one session count once.

**Score**: `count * sqrt(sessions) * recency * avgConfidence`, with `recency = clamp(0.5^(daysSinceLast/45), 0.25, 1)`. Sort by score desc, then count, then key.

**Representative quote**: the medoid (highest average sim), ties broken by shortest then earliest. Report `quotes` = medoid plus the most recent other quote (2 max in terminal, up to 5 in JSON/HTML).

All constants live in `cluster/config.js`. WP2 tunes on the demo corpus only; the holdout set is for checking, not tuning.

## 6. Rules, dedupe, scope (WP2)

Templates, tried in order (`templates.js`):
1. **swap**: ``Use `{prefer}`, not `{avoid}`.`` For command entities, append the subcommands seen (`(install, run, test)`) when there are 3 or fewer.
2. **cmd failure with fix, no explicit quotes**: ``Run `{prefer}` instead of `{avoid}`; `{avoid}` fails here ({errSig}).`` Without a fix: `` `{cmdSig}` keeps failing here ({errSig}).`` This is flagged `unfixed`, shown in the report, and excluded from `apply` unless `--include-unfixed`.
3. **never**: medoid matches `^(do not|never|stop|quit)\s+(.+)` gives `Never {rest}.`, with the gerund converted to base form via a table of about 50 verbs (adding to add, creating to create, running to run, committing to commit, pushing to push, writing to write, using to use, installing to install...).
4. **always**: `^(always|make sure (to|you)|remember to|you (need|have) to)\s+(.+)` gives `Always {rest}.`
5. **fallback**: cleaned medoid quote (fillers stripped, capitalised, 120 chars max, terminal period).

Every rule is passed through `redact`. Trailing clauses after `because|since|,` are trimmed in templates 3 and 4.

**Dedupe against existing rules** (`dedupe.js`): read the project `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md`, `~/.claude/CLAUDE.md`, excluding the sayitonce block. A cluster is `covered` if a line contains both entities, or contains `prefer` plus a positive verb (`use|run|prefer`), or its token Jaccard with the rule is 0.6 or more. Covered clusters stay in the report under "Already in your rules, still corrected N times" and are not written unless `--include-covered`.

**Scope** (`scope.js`): 3 or more distinct projects means `global`; otherwise `project`, with a `byProject` breakdown. `apply` in a project writes project-scope clusters that have signals in that project. Global ones go to `~/.claude/CLAUDE.md` only with `--global`; otherwise they are written to the project file if the project contributed signals.

## 7. apply and hooks (WP2)

Block format, replaced wholesale on each run (idempotent; identical input gives a byte-identical file and "No changes"):
```
<!-- sayitonce:start -->
## Corrections you keep repeating (generated by sayitonce; edit outside this block)
- Use `pnpm`, not `npm`. <!-- 23x, 9 sessions, last 2026-11-30 -->
<!-- sayitonce:end -->
```
- Default prints a unified diff (own minimal LCS line diff) and "Run again with --write". `--write` first copies the original to `<file>.sayitonce.bak` (overwriting the previous backup), then writes atomically (tmp file plus rename). If the block is missing, append it with one blank line before. A missing file is created. An unbalanced marker is an error, exit 1, with nothing written.
- Rules are sorted by score. No quotes are written into the rules files, only count, sessions and last date.
- `--hooks` (opt-in, Claude Code only): for `swap` clusters whose `avoid` is a command program, write `.claude/hooks/sayitonce-guard.mjs` (reads PreToolUse JSON on stdin; if `tool_input.command` matches `(^|[;&|]\s*)<avoid>\b`, prints "Use <prefer>, not <avoid> (sayitonce)" to stderr and exits 2) and merge a `PreToolUse` matcher `Bash` entry into `.claude/settings.json` (JSON merge, backup, dry-run diff as above). WP2 must check the current hook contract in the Claude Code docs before finalising.

## 8. Interface B: Report JSON (WP2 produces via `scan(opts)`; WP3 consumes; `--json` prints it)

```js
Report = { schema: 1, tool: {name:"sayitonce", version}, generatedAt, demo: bool,
  range: {since, until}, 
  stats: {sessions, projects, userMessages, signals, clusters, agents:{claude:{sessions,signals},...}, skipped, notes:[]},
  headline: {text /* "Your agent was told \"use pnpm, not npm\" 23 times across 9 sessions" */, clusterId},
  totals: {corrections /*sum of counts*/, rulesProposed, alreadyCovered},
  clusters: [ { id /* "c1".. by rank */, key, kind:"swap"|"never"|"always"|"command"|"freeform",
      rule, template, prefer, avoid, count, sessions, projects:[{name /*basename*/, path /*redacted*/, count}],
      agents:{claude:n,codex:n,gemini:n}, signalTypes:{explicit,interrupt,rejection,restated,cmd_failure},
      firstSeen, lastSeen, score, scope:"project"|"global", covered:bool, coveredBy?, unfixed?:bool,
      conflictsWith?, hookable:bool, quotes:[{text, ts, agent, project}] } ] }
```
WP3 exports: `renderTerminal(report, {color, top, width}) -> string`, `renderHtml(report) -> string`, `renderCard(report) -> string` (SVG 1200x630). WP3 hand-writes `test/fixtures/report.sample.json` from this schema on day 0 and builds against it; once WP2 lands, swap to the real demo output.

## 9. Demo corpus (WP1)

`scripts/gen-fixtures.mjs` (seeded mulberry32, fixed dates 2026-08-01 to 2026-11-30, `now` = 2026-12-01) writes `fixtures/demo/{claude/projects/<escaped>/<id>.jsonl, codex/sessions/2026/MM/DD/rollout-*.jsonl, gemini/tmp/<hash>/chats/*.json}`. It also writes `manifest.json` (every planted message: file, uid, clusterId or `noise`) and `expected.json`. 32 sessions (20 claude, 8 codex, 4 gemini) across 5 fake projects: acme-web, shopfront, ledger-api, docs-site, infra-scripts. Each planted cluster uses 6 or more distinct phrasings (typos, caps, "I told you", terse or long), never one string repeated.

| id | Planted correction | count | sessions | projects | notes |
|---|---|---|---|---|---|
| A | use pnpm, not npm | 23 | 9 | 4 (global) | 15 claude, 5 codex, 3 gemini; 4 are "we use pnpm" after an `npm install` tool_use; 3 are cmd failures (ERR / Missing script) then a pnpm success |
| B | python3, not python | 11 | 6 | ledger-api | 8 `python: command not found` failures followed by a python3 fix, 3 explicit |
| C | stop adding comments | 9 | 6 | 4 (global) | paraphrase-heavy, no entities |
| D | never commit without asking | 7 | 5 | 2 | includes 2 interrupts followed by a message |
| E | vitest, not jest | 6 | 4 | acme-web | |
| F | don't create extra markdown/summary files | 5 | 4 | 3 (global) | |
| G | never force-push | 4 | 4 | 2 | all tool rejections with a reason |
| H | don't start the dev server, it's already running | 4 | 3 | shopfront | interrupt-led |
| I | no `any` in TypeScript | 3 | 3 | acme-web | already in the fixture `acme-web/CLAUDE.md`, so `covered` |

Negative material: 6 one-off corrections (below threshold); about 30 near-misses ("no problem", "don't worry about it", "stop the server and restart it", "run the tests again", "should we use npm or pnpm?", "never mind", "always wondered why..."); pasted stack traces containing "never"/"don't"; `<system-reminder>` and `<command-name>` user lines; sidechain lines with "don't"; `isMeta` lines; one resumed Claude session that duplicates 40 lines of an earlier one (containing 3 planted A messages that must not double count); a "use npm, not pnpm" x1 in infra-scripts (must not merge into A); attachment/summary/queue-operation lines; 3 corrupt JSON lines.

`test/fixtures/holdout/`: 60 corrections and 60 non-corrections labelled by WP1 without looking at WP2's regexes, mixing new phrasings for A to H with unseen topics.

## 10. Acceptance criteria

1. `npx . --demo` runs in under 2 s with no flags and prints exactly 9 clusters. The top line contains `23` and `9 sessions`; the rule is ``Use `pnpm`, not `npm`.``
2. On the demo corpus, counts and sessions for A, B, E, G match `expected.json` exactly; C, D, F, H are within plus or minus 1; I is `covered: true`. No cluster is made of noise. Signal-level precision is 0.95 or more and recall 0.90 or more against `manifest.json`.
3. Holdout: precision 0.85 or more, recall 0.75 or more (reported in the test output; these numbers go in the README as-is).
4. Two runs produce byte-identical `--json` (with `SAYITONCE_NOW` set).
5. `apply --write` twice yields an identical file; the backup exists; content outside the markers is untouched; the default run writes nothing.
6. A test greps `src/` and `bin/` and fails on `http`, `https`, `net`, `dgram`, `fetch(`, `child_process`. `package.json` has no dependencies.
7. Redaction tests: no planted secret, email or home path appears in terminal, JSON, HTML or card output.
8. A 200 MB synthetic Claude log scans in under 15 s with RSS under 300 MB (streamed; manual check, not CI).
9. Corrupt, empty or unknown files never crash; missing agent directories produce a one-line note.
10. CI is green on Node 18, 20, 22 on Linux and macOS, and Windows for path handling.

## 11. Design direction (WP3)

Identity: "the tally". The mark is a five-stroke tally (four vertical strokes, one diagonal), with the diagonal in the accent colour. Counts are rendered as tally groups next to the number everywhere (terminal uses `||||` groups with a slashed fifth; HTML uses SVG).

- Palette, distinct from digsite's parchment and red (and assuming the siblings use alarm-red and terminal-green): ink navy `#0e1120` background, paper `#f4f1e8` cards, marker amber `#ffb224` accent, struck-out coral `#ff6b5e` for the `avoid` entity (shown with strikethrough), mint `#4fd1a1` for `prefer`, muted `#8a8fa3`. A light theme via `prefers-color-scheme` swaps background and card.
- Type: system stacks only. `ui-serif, Georgia` for the giant count numerals and headline; `ui-monospace` for quotes and rules; `system-ui` for body.
- HTML report (single file, inline CSS/JS, no external requests): hero with the headline sentence and giant "23x"; stat row (sessions scanned, corrections, rules proposed, agents); a card per cluster (rule in mono with strike/keep colouring, tally, sessions, first/last seen, per-agent chips, a small per-week sparkline, 2 to 5 dated quotes, "copy rule" button); an "Already in your rules" section; a "Copy all rules" block; footer "Generated locally. Nothing left this machine."
- Share card: 1200x630 SVG embedded in the report with a "Download card" button and a "Copy share text" button. It shows only the headline rule, count and sessions (no quotes, no project names). PNG export is an in-browser canvas step in the report page, not in the CLI.
- Terminal report: header line with scan stats, then ranked entries: `23x  9 sessions  Aug 03 to Nov 30`, the rule in bold, 1 or 2 dimmed quotes, scope tag. Closing line: `Run: npx sayitonce apply`. Respects `NO_COLOR` and width.
- Landing page (`docs/index.html`): hero with the tagline and `npx sayitonce --demo`, terminal GIF, the live demo report (`docs/demo-report.html`, generated from `--demo --html`), a three-step "mine, cluster, write" strip, a privacy section, a comparison table vs `/insights` (uses the model and gives advice; sayitonce is local and writes rules), links to the sibling projects.
- README outline: banner; one-line pitch; badges (CI, 0 deps, node 18+, MIT); `npx sayitonce --demo`; hero screenshot (terminal showing the "23x across 9 sessions" entry with tally and the generated CLAUDE.md diff beside it); what it finds; how it works (5 short bullets, no LLM); `apply` and hooks; supported agents table; privacy; accuracy numbers from the test suite; limitations (English-only heuristics, Cursor needs Node 22.5+); skill/plugin install; FAQ; contributing.
- Assets depend on WP2 output: hero.gif and terminal.gif are recorded from the real demo run, last.

## 12. Skill and marketplace fit

- `skills/sayitonce/SKILL.md`: frontmatter `name: sayitonce`, a description triggering on "what do I keep correcting", "update CLAUDE.md from my corrections", "stop repeating myself". Body: run `npx sayitonce --json --project "$PWD"`, summarise the top clusters, show `npx sayitonce apply` dry-run output, and write only after the user confirms.
- **GitHub Action / GitHub Marketplace: not a fit.** The logs live on the developer's machine, not in CI. Do not ship an `action.yml`.
- **What does fit**: npm (primary), plus a Claude Code plugin in the same repo (`.claude-plugin/plugin.json` and a `marketplace.json` so `/plugin marketplace add <owner>/sayitonce` works) carrying the skill. WP3 must validate the manifest fields against the current plugin docs. If the owner has an existing plugin marketplace repo, add an entry there instead of a second marketplace; that is a question for the owner.

## 13. Work packages (parallel, no shared files)

| | Owns | Depends on | Done when |
|---|---|---|---|
| **WP1 parsers + fixtures** | `src/discover.js`, `src/parsers/*`, `src/redact.js`, `scripts/gen-fixtures.mjs`, `fixtures/demo/**`, `test/fixtures/holdout/**`, `test/parsers.test.js`, `test/redact.test.js` | Interface A | Criteria 7, 9; parser tests assert event counts per fixture file; manifest and expected.json committed |
| **WP2 engine + CLI** | `src/cli.js`, `src/pipeline.js`, `src/detect/*`, `src/cluster/*`, `src/rules/*`, `src/apply.js`, `src/hooks.js`, `bin/`, `package.json`, the remaining tests, CI workflow | Interface A (start against 3 hand-written mini sessions in `test/fixtures/mini/` until WP1 lands), Interface B | Criteria 1 to 6 |
| **WP3 report + site** | `src/report/*`, `test/report.test.js`, `test/fixtures/report.sample.json`, `docs/**`, `assets/**`, `skills/**`, `.claude-plugin/**`, README and other markdown | Interface B only | HTML/card/terminal render from the sample and from real demo JSON; HTML has zero external URLs loaded; README claims match test numbers |

Sequence: all three start at once from sections 3 and 8. WP1 delivers the Claude parser and corpus first (Codex, Gemini after; Cursor last or cut). WP2 integrates and tunes thresholds. WP3 regenerates the demo report and records GIFs after WP2 is green. The lead then runs a review pass against section 10 before release. `package.json` and `bin/` are WP2's alone; WP3 requests changes to them through the lead.

Risks to watch: fixture overfitting (hence the holdout numbers published as measured); fuzzy clusters C/D/F drifting when thresholds change (keep the plus or minus 1 tolerance only for those); Codex/Gemini format drift (tolerant parsers, notes instead of crashes); the hook contract (verify before shipping `--hooks`, or ship it marked experimental).

### Critical Files for Implementation
- /home/user/sayitonce/src/cluster/cluster.js (to be created; staged clustering, the quality-deciding part)
- /home/user/sayitonce/src/detect/signals.js (to be created; cue weights and benign filters)
- /home/user/sayitonce/src/parsers/claude.js (to be created; human-vs-synthetic filtering and resume dedupe)
- /home/user/sayitonce/scripts/gen-fixtures.mjs (to be created; corpus, manifest and expected counts)
- /home/user/sayitonce/src/pipeline.js (to be created; the Report contract between WP2 and WP3)
- /home/user/digsite/package.json (existing sibling; reference for packaging conventions)