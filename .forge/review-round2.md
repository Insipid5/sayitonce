# sayitonce launch review, round 2 (2026-12-07)

## Verdict: NOT YET

The round-1 fixes are real: rule text is now built from the redacted quote, control characters and marker text are neutralised, the sort order and the hero visuals match the CLI, and README numbers match `npm test` and `--demo` exactly. Two things still block a public post: the fix commit turned CI red on all three Windows jobs (the README badge is red on `main`), and redaction still prints the most common shell secret shape (`PGPASSWORD=…`, `DB_PASS=…`, `PRIVATE_KEY=…`) into the report and into the proposed CLAUDE.md rule. The one-off gate works on the demo (it hides nothing there) but on everyday messages it both lets pointing-word junk through ("Never delete that file.") and hides real standing preferences ("don't tell me what you're going to do").

Counts: P0 = 2, P1 = 5, P2 = 12

## What was run

No `forge.yaml`, `.forge/check.json` or `.forge/contact-sheet.png` exist, so there is no forge_check table; everything was run by hand. Checklist sections A to C (web auth, third-party APIs) mostly do not apply to a local CLI; the applicable parts (redaction, writes, numbers, claims) were covered. Probe scripts are in the session scratchpad, not in the repo.

| Check | Result |
|---|---|
| `npm test` (Node 22.23, Linux) | 97 pass, 0 fail |
| `node bin/sayitonce.js --demo` | exit 0; 32 sessions, 5 projects, 145 messages; 23x/9, 11x/6, 8x/6, 7x/5, 6x/4, 5x/4, 4x/4, 4x/3 plus covered 3x. Sorted by count. 0 one-offs: the gate hides no demo rule |
| `apply --demo` | 4 rules for acme-web, footer "Demo mode: nothing is written…"; identical to the right-hand hero panel |
| `npm pack` + `npm i <tgz>` in an empty dir + `npx sayitonce --version`, `--demo`, `--html`, `--card` | all work; 66 files, 0 vulnerabilities |
| Fresh `--demo --html` vs `docs/demo-report.html` | byte-identical apart from `generatedAt` |
| README accuracy table vs test output and `.forge/accuracy.md` | match (1.00 / 0.99 / 9 of 9; 0.895 -> 0.90 / 0.85); held-out row now says synthetic; real-log paragraph present |
| Gate probe A: 20 good standing preferences x 3 sessions | 7 proposed, 4 hidden as one-offs, 9 never detected (item 4) |
| Gate probe B: 20 situational messages x 3 sessions | 6 proposed as rules, incl. a 12x merged cluster (item 3) |
| Redaction probe: 16 messages + 4 failing commands with 19 secret shapes | 10 of 19 printed; 6 reach the `apply` diff (item 2) |
| Marker / escape / HTML probe, `apply --write` three times, `--no-redact` | block stays balanced, second and third run "already up to date", no ESC or BEL bytes in any output, `<script>` escaped in HTML |
| All-one-off corpus | see item 8 |
| Visuals: own contact sheet of `hero.png`, last frames of `hero.gif` and `terminal.gif`, `banner.png`, `social-preview.png` | real CLI text; both window titles now say `--demo`; hand-written line gone (item 9 for a small mismatch) |
| `gh run view` for both CI runs | first commit 9 of 9 green; fix commit `baec609`: ubuntu green, all 3 windows jobs failed at `npm test`, macOS still running at review time |
| Windows job log (`actions/jobs/146837870655/logs`) | tests 81, 83, 85 fail with `ENOENT … mkdir …\claude\projects\C:-Users-RUNNER~1-…` (item 1) |
| `gh api repos/Insipid5/sayitonce` | public, Pages on, description fixed, homepage set, 9 topics, 0 issues |
| `npm view sayitonce` | 404 (publish is planned after this review) |
| `looselips`, `baitrepo` | not reachable from this session (session policy), still unverified; `digsite` is public |

## P0: blocks launch

1. **CI is red on Windows for the commit on `main`.** `test/review.test.js:24`: the helper builds the log directory with `proj.replace(/[\\/]/g, '-')`, which leaves the drive colon in the name (`C:-Users-…`), so `mkdirSync` throws ENOENT on Windows and tests 81 (planted secrets), 83 (control characters) and 85 (everyday messages) fail on Node 18, 20 and 22. The README badge at `README.md:6` now shows failing, and the three tests that guard the round-1 P0 have never passed on Windows. Fix: `proj.replace(/[\\/:]/g, '-')` (Claude Code itself replaces the colon), push, and wait for 9 of 9 green before tagging or publishing.

2. **Redaction misses env-style secrets, and they reach the proposed CLAUDE.md.** `src/redact.js:15`: the key list only matches names that end in `password|passwd|pwd|secret|token|api_key|access_key|client_secret`, and the optional prefix must end in `_`. Printed unmasked in the terminal, `--json`, HTML and the `apply` diff: `Never export PGPASSWORD=Zq7pgSecretPw in the scripts.`, `Never put DB_PASS=Tr0ub4dorPw in docker compose.`, `Never log PRIVATE_KEY=privKeyVal9981 to the console.`, `Never use CREDENTIALS=CredVal4455 in the makefile.`, a 34-character Twilio-style SID and a short `tok_…` value. Printed in quotes only (terminal, JSON, HTML): a 32-character lower-case hex key (Datadog/Mailgun shape; `src/redact.js:69-70` keep anything under 40 chars without an upper-case letter), `mysql -u root -pRootPw991`, `curl -u admin:<base64>`, `--token <value>`. README line 64 and SECURITY.md say passwords and tokens are redacted and this tool sits in a "safety kit" beside a leak scanner. Fix: (a) replace the key pattern with any assignment whose name contains a secret word: `\b([A-Za-z0-9_.-]*(?:pass(?:word|wd)?|pwd|secret|token|key|cred(?:ential)?s?|auth)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)[^\s"',;]+\2` (case-insensitive); (b) mask the value after `--password|--token|--secret|--api-key|--key` with a space or `=`, `-p<value>` after `mysql|mysqldump|psql`, and `-u user:<value>` after `curl`; (c) in the catch-all treat 32+ hex characters as a secret; (d) extend the `SECRETS` list in `test/review.test.js:52` with these shapes.

## P1: should fix before launch

3. **The gate lets pointing-word junk through, and clustering merges unrelated "file" messages.** `src/rules/templates.js:150-151,165-166` (`VAGUE`, `content.length < 2`): a rule passes when two words are not in the vague list, so `Never delete that file.`, `Never use that one.`, `Never run it yet.`, `Never commit yet.`, `Never merge this PR until the tests pass.` and `Never proceed until I confirm.` were all proposed for CLAUDE.md. Worse, "don't delete that file", "don't touch the other file", "stop, that's the wrong file" and "don't change anything else in this file" merged into one 12x cluster that became the headline: `Your agent was told "never delete that file" 12 times`. Fix: in `ruleQuality` reject a body that contains a pointing word with no named object: `\b(?:that|this|these|those|the other|the same)\s+(?:one|file|function|test|line|change|PR|branch|commit|thing)\b`, a bare `\b(?:it|them|that|this)\b` as the verb's object, or `\b(?:yet|until (?:i|we|the|it))\b`; reason "points at something in that session". In `src/cluster/config.js` add `file`, `one`, `other`, `else`, `wrong` to the low-weight tokens so they cannot carry a merge alone. Add these ten sentences to the `EVERYDAY` test.

4. **The gate hides real standing preferences.** `src/rules/templates.js:169-170,177`: `Never tell me what you are going to do.`, `Never show me the full diff every time.` and `Never write lines longer than 100 characters.` are filed as one-offs ("is about the current task", "mentions a specific number"), yet these are among the corrections people repeat most. Fix: apply the `give|show|tell|send me` test only when the rule does not start with `Never` (the task request in accuracy.md was "just give me …", a positive request); allow a number that is followed by a unit word (`characters|chars|lines|spaces|columns|words|%|ms|seconds|minutes`). Print the one-off section with the hint "say it as a rule in CLAUDE.md yourself if it is one". Also note in README Limitations that positive imperatives without a cue ("write tests first", "keep functions under 50 lines", "we use British spelling") are not detected: 9 of 20 good preferences in the probe never became a signal.

5. **Unknown gerunds are cut to non-words.** `src/rules/templates.js:11-16` (`baseVerb`): "stop giving me long summaries" becomes `Never giv me long summaries at the end.` and "stop pasting …" becomes `Never past …`; both passed the gate and were in the `apply` diff (the first also slips past the "give me" test because of the typo). Fix: add the common e-drop verbs to `VERB_BASE` in `src/detect/lexicon.js:124` (giving, making, taking, pasting, saving, leaving, hiding, closing, merging, storing, updating, replacing, including, assuming, exposing, caching, ignoring is regular) and in the fallback restore the `e` when the stem ends in consonant + `v|z|c|g|s|t|k|r|p|d|m|n|l` after a single vowel followed by one consonant (giv, mak, past is ambiguous: prefer the lexicon); otherwise keep the user's gerund and write `Stop <gerund> …` instead of `Never <stem> …`. Add both sentences to the casing test.

6. **Owner step: no run on one person's multi-week history yet.** `.forge/accuracy.md` (last line), `README.md:78`: the public-log sample is a fair robustness check and the README now says so plainly, but it produced 0 clusters, so rule quality on real history is still unmeasured; items 3 to 5 show where it is likely to hurt. Accepted by the lead as an owner step. Fix: before any post, the owner runs `npx sayitonce --since all` and `apply` on their own history, judges the top 10 keep/drop, and records the count in `.forge/accuracy.md` and one sentence in the README.

7. **Release order and the plugin skill.** `skills/sayitonce/SKILL.md:15,23,29,36,37`: every step still runs `npx sayitonce`, which is a 404 until `npm publish` and afterwards a network fetch from a tool that advertises no network. `README.md:112-113` and `docs/_landing.template.html:120` link `looselips` and `baitrepo`, which could not be confirmed public from this session. Fix: in the skill use `node "${CLAUDE_PLUGIN_ROOT}/bin/sayitonce.js"`; publish to npm before the GitHub release and before any post; open both sibling links and the live Pages URL once by hand.

## P2: later

8. **All-one-off output contradicts itself.** `src/pipeline.js:252`, `src/report/terminal.js:101`: when every cluster is a one-off the headline says "No repeated corrections found. Your agent is listening." directly above a list of repeated corrections, and the footer says `Run: npx sayitonce apply`, which then prints "No new rules". Use "No rules to propose; N repeated fixes below need your wording." and drop the footer when `rulesProposed` is 0.
9. **Scan visuals show `--top 2` output under a `--demo` title.** `assets/_build-visuals.cjs:21` (`top: 2`) and `docs/_build.mjs:34` (`top: 3`): the frames end with "+6 more (use --top)", which `npx sayitonce --demo` never prints. Title the window `npx sayitonce --demo --top 2` (and `--top 3` on the landing page), or show the full output.
10. **Demo wording.** The third demo rule still reads `Never add comments to everything.` and the sixth `Never create markdown files for every change.` Use `Do not …` when the object is quantified (`everything|every|all|any`).
11. **Forward-slash Windows paths.** `src/redact.js:64-65`: `C:/Users/JaneRoe/keys` becomes `C:~/keys`. Accept `[\\/]` in the drive-letter pattern.
12. **Not masked and not stated:** IP addresses and internal host names (`psql -h 10.20.30.40`, `db.internal`). Either mask private IPv4 ranges or name them in `README.md:64` as not covered.
13. **`--global` ignores `CLAUDE_CONFIG_DIR`** (`src/apply.js:170`, `src/rules/dedupe.js`), carried from round 1 item 16.
14. **A symlinked CLAUDE.md is replaced by a regular file** (`src/apply.js:131-136`: `renameSync` onto the link), carried from item 17.
15. **`apply` from a subdirectory finds nothing** (`src/cli.js`, exact `cwd` match), carried from item 19; harness wrappers such as `<wake>` still count as user text (`src/parsers/claude.js:6`), carried from item 20.
16. **Landing page is dark only** (`docs/_landing.template.html`: no `prefers-color-scheme`) and fonts are 2.0 MB of OTF/TTF (`docs/fonts/`), carried from items 24 and 25.
17. **Launch hygiene.** No `.github/ISSUE_TEMPLATE`, 0 issues (no good-first or roadmap issue), `CHANGELOG.md:3` has no date; `actions/checkout@v4` and `setup-node@v4` print a Node 20 deprecation warning in every job (`.github/workflows/ci.yml:21-22`, move to v5).
18. **Skill wording** (`skills/sayitonce/SKILL.md:8`: "nothing uploaded" while the model reads the JSON), carried from item 28.
19. **Duplicate `parseSince`** (`src/discover.js:23`, `src/pipeline.js:33`), carried from item 29.

## Re-tested from the previous round

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Rule text bypasses redaction (P0) | FIXED | `src/pipeline.js:206-208`, `templates.js:102`: quote redacted first, rule redacted again; AWS secret, Stripe, Google, GitLab, Slack, `janeroe` absent from all five outputs. Remaining leaks are pattern gaps (item 2), not a bypass |
| 2 | No run on real logs (P0) | PARTLY | 34 public session files recorded in `accuracy.md`, README honest about it; 0 clusters, so rule quality is unmeasured. Owner run pending (item 6) |
| 3 | Redaction misses key shapes | PARTLY | `sk_live`, `AIza`, `glpat-`, `npm_`, Slack webhook, prose password, `/mnt/c/Users` now masked; env-style names and 32-hex keys are not (item 2) |
| 4 | Control characters printed raw | FIXED | no ESC/BEL in terminal, HTML, `--no-redact` output |
| 5 | Marker text bricks `apply` | FIXED | three `--write` runs, block balanced, marker text rewritten to `sayitonce-marker` |
| 6 | Situational messages become rules | PARTLY | the five round-1 examples are now one-offs; six new ones pass and four good rules are hidden (items 3, 4) |
| 7 | Rules lower-cased | FIXED | `Never edit src/components/UI/Button.tsx by hand.`; new stemming defect in item 5 |
| 8 | Sort order | FIXED | demo sorted 23, 11, 8, 7, 6, 5, 4, 4 in terminal and HTML |
| 9 | Hero shows output the tool never prints | FIXED | title `npx sayitonce apply --demo`, text equals real output; small leftover in item 9 |
| 10 | Held-out row hides "synthetic" | FIXED | `README.md:74,76` |
| 11 | CI never finished | NOT FIXED | first commit 9 of 9 green, but the fix commit fails on all Windows jobs (item 1) |
| 12 | Repo description, topics, homepage | FIXED | `gh api` shows corrected text, homepage and 9 topics |
| 13 | Release order, skill uses npx, sibling links | NOT FIXED | npm 404 (planned after review), skill unchanged, siblings unverifiable from here (item 7) |
| P2 | 14, 15, 18, 21 (plural, gerund), 22 | FIXED | demo footer, first backup kept, guard prefixes, "1 session", `$` prefix on command quotes |
| P2 | 16, 17, 19, 20, 24, 25, 26, 28, 29 | NOT FIXED | carried as items 13 to 19 |
