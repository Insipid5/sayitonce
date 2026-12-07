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
