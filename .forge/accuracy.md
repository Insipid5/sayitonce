# sayitonce accuracy (measured, WP2)

Measured 2026-12-07 with `node --test` (lines starting `# demo accuracy` / `# holdout accuracy`).

## Demo corpus (fixtures/demo) - constants were tuned on this set

- 9 clusters, exactly. A 23/9, B 11/6, D 7/5, E 6/4, G 4/4 exact; C 8/6 (expected 9, tolerance 1),
  F 5/4, H 4/3, I 3/3 and `covered: true` (acme-web/CLAUDE.md line 8).
- Signal precision 1.000, recall 0.986 (71 of 72 planted signals land in the right cluster; 0 noise signals in any cluster).
  The one miss: "can you stop writing `// increment i` style comments" (C) stays a singleton.
- Scan time about 0.1 s.

## Holdout (test/fixtures/holdout/holdout.jsonl, labelled by WP1 without seeing the rules) - NOT tuned on

- 120 messages (60 corrections, 60 others). Detection-level only: each row is one message plus the kind of
  event before it, so this measures "is this a correction", not clustering.
- precision 0.895, recall 0.850 (tp 51, fp 6, fn 9, tn 54). Run once after tuning finished; no changes were made after.
- Harness choices: a row with no prevKind is preceded by an assistant reply; tool_use rows use a neutral `ls` command,
  so context inference ("we use pnpm" after `npm install`) is never credited.

## Constants (src/cluster/config.js)
T_MERGE 0.34 (average link), lead-token weighting (first 2 content tokens at full idf, rest 0.4),
T_RESCUE 0.28 for fragments that cannot survive alone, T_CENTROID 0.4 centroid-cosine merge pass, T_ATTACH 0.55.

## Public real-world logs (2026-12-07, launch review round 1)

Source: Claude Code session transcripts that people committed to public GitHub repos, found with GitHub code search
(`"Request interrupted by user"` / `"sessionId"`, `extension:jsonl`). Downloaded to a scratch directory only; nothing
was executed, committed or quoted into this repo. Repos and people are not named here.

- Input: 34 `.jsonl` files from 7 repos (two of them are whole `~/.claude` backups of one person each). After
  session de-duplication: 24 distinct sessions, 14 projects, 113 user messages. Scanned per person and all together.
- Robustness: 0 crashes, 0 parse errors, about 0.15 s for the whole set. Windows paths (`C:\Users\<name>\...`) in
  failing commands are now masked.
- Clusters: 0 in every run (per person and combined). Nobody in this sample repeated a correction in 2+ sessions,
  so no rule was proposed. That is the right answer for this data, and also means rule precision on real history
  is still unmeasured.
- Signals: 34 (after de-duplication); 16 came from typed messages, the rest from failing commands. Judged by hand:
  12 of the 16 are real corrections or redirections, 4 are noise (praise, a self-correction, a status note, a
  sentence fragment after an interrupt). Signal-level precision on this small sample is about 0.75, below the
  0.90 of the synthetic held-out set.
- Rule wording: every one of the 16 was fed through the rule template and the new quality gate as if it had
  repeated. 14 were classed as one-off fixes (task-specific, questions, statements), 2 passed. One of those 2 was
  a task request ("don't implement anything, just give me ...") that read as a rule; the gate now rejects
  rules addressed at the current task ("give me", "for now", "this time") and bodies made only of vague words.
  The other is a terse but real preference ("don't bother with linting").
- Misses seen: "you're supposed to use the subagent" and "the dev server is already running" were not detected
  as corrections. Left as is for now (recall, not precision).
- Still needed: one run on a single person's multi-week history, with the top 10 rules judged keep / drop.
