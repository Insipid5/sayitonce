<p align="center"><img src="assets/banner.png" alt="sayitonce: Say it once. Your agent remembers." width="100%"></p>

<p align="center"><b>Find the corrections you keep repeating to your coding agent, and write them down as rules.</b><br>Local. Deterministic. No LLM, no network, zero dependencies.</p>

<p align="center">
<a href="https://github.com/Insipid5/sayitonce/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Insipid5/sayitonce/ci.yml?branch=main&label=CI&color=3DDC97&labelColor=0B0D10"></a>
<img alt="0 dependencies" src="https://img.shields.io/badge/dependencies-0-3DDC97?labelColor=0B0D10">
<img alt="node 18+" src="https://img.shields.io/badge/node-18%2B-3DDC97?labelColor=0B0D10">
<img alt="MIT" src="https://img.shields.io/badge/license-MIT-3DDC97?labelColor=0B0D10">
</p>

```
npx sayitonce --demo
```

<p align="center"><img src="assets/hero.png" alt="sayitonce terminal report beside the generated CLAUDE.md diff" width="100%"></p>

You told your agent "use pnpm, not npm". Then again next week. And in another repo. sayitonce reads the sessions already on your disk, groups the same correction across phrasings and projects, ranks it, and proposes a rule for `CLAUDE.md` or `AGENTS.md`. You see a diff first. Nothing is written until you say so.

[Live demo report](https://insipid5.github.io/sayitonce/demo-report.html) · [Landing page](https://insipid5.github.io/sayitonce/)

## What it finds

- Explicit corrections: "no, use pnpm not npm", "I told you, stop adding comments".
- Interrupts and rejected tool calls, with your reason when you gave one.
- Rules you restate: "always run the linter first".
- Commands that keep failing in the same way, plus the command that fixed them (`python: command not found`, then `python3`).
- Corrections your `CLAUDE.md` already covers, listed as "still corrected" instead of being rewritten.

## How it works

1. Reads Claude Code, Codex and Gemini CLI session logs from their default locations (or paths you pass).
2. Detects correction signals with weighted cues and a list of benign phrases ("no problem", "don't worry") to ignore.
3. Clusters them: exact keys for swaps like `pnpm > npm`, then average-link fuzzy clustering over normalised text.
4. Ranks by count, number of sessions and recency. Needs 2+ sessions to count as a repeat.
5. Writes a rule from a template and previews a diff. No model is called at any point.

## Apply, and the optional hook

```
npx sayitonce apply                 # print a diff, write nothing
npx sayitonce apply --write         # back up, then write the marked block
npx sayitonce apply --target agents # AGENTS.md instead of CLAUDE.md
npx sayitonce apply --global        # global rules to ~/.claude/CLAUDE.md
npx sayitonce apply --hooks         # experimental: Claude Code PreToolUse guard
```

Only the block between `<!-- sayitonce:start -->` and `<!-- sayitonce:end -->` is touched. Running it twice gives the same file. The original is saved to `<file>.sayitonce.bak`.

Other output: `--html report.html` (single file, light and dark, copy buttons, share card), `--card card.svg`, `--json`, `--since 30d`, `--project <path>`, `--agent claude|codex|gemini`, `--no-color`.

## Supported agents

| Agent | Where it looks | Status |
|---|---|---|
| Claude Code | `~/.claude/projects` (`CLAUDE_CONFIG_DIR`) | supported |
| Codex CLI | `~/.codex/sessions` (`CODEX_HOME`) | supported |
| Gemini CLI | `~/.gemini/tmp` (`GEMINI_HOME`) | supported |
| Cursor | local SQLite store | best effort, needs Node 22.5+ |

## Privacy

- No network code and no dependencies. A test fails the build if `src/` or `bin/` references `http`, `https`, `net`, `dgram`, `fetch(` or `child_process`.
- Common key formats (OpenAI, GitHub, AWS, Stripe, Google, GitLab, npm, Slack), any `NAME=value` whose name holds a secret word (`PGPASSWORD`, `DB_PASS`, `PRIVATE_KEY`, `*_TOKEN`, `*_SID`), secret CLI flags (`--password`, `--token`, `--api-key`, `mysql -p…`, `curl -u user:…`), long hex keys, JWTs, emails and home paths are redacted before anything is printed, and rules are built from the redacted text. Terminal escape codes from logs are stripped. IP addresses and internal host names are not masked. Redaction is heuristic: skim a report before you share it.
- The HTML report is one file with zero external requests. The share card shows one rule, a count and a session total. No quotes, no project names.

## Accuracy

Measured by the test suite (`npm test`), not estimated. Details in [.forge/accuracy.md](.forge/accuracy.md).

| Set | What it checks | Result |
|---|---|---|
| Demo corpus (synthetic, 32 sessions, thresholds tuned here) | planted corrections land in the right cluster | precision 1.00, recall 0.99, 9 of 9 clusters found |
| Held-out set (120 synthetic messages, written and labelled before the rules existed, never tuned on) | "is this message a correction?" | precision 0.90, recall 0.85 |

Both sets are synthetic: the messages were written by hand for this project, not taken from real users. Real logs vary, so read the diff before you write it.

**Tested on real logs?** Only a little so far. We ran it on 34 public Claude Code session files from 7 public repos (24 distinct sessions, 113 user messages): no crashes, and no rules proposed, because none of those people repeated a correction across sessions in the files we had. That shows it stays quiet on ordinary history; it does not yet show how good the rules are on months of real use. Messages that repeat but read as one-off fixes ("the total should be 42", "why did you do that?") are listed separately and never written by `apply`. If you run it on your own history, an issue with your counts (no quotes needed) helps a lot.

## Limitations

- Detection is English-only heuristics. Other languages will be missed.
- It sees what you typed in sessions that still exist on disk. Deleted or rotated logs are invisible.
- A correction needs to show up in 2+ sessions to become a rule.
- Rules are templated, not written by a model, so wording can be blunt. You review the diff.
- Positive preferences need a cue to be noticed: "keep functions under 50 lines", "use British spelling in this repo" or anything with "every time" / "from now on" is picked up, but a bare "write tests first" or "we use British spelling" is not.

## Use it as a Claude Code plugin

```
/plugin marketplace add Insipid5/sayitonce
/plugin install sayitonce@sayitonce
```

Then ask: "what do I keep correcting?" The skill runs the scan, shows the dry-run diff and writes only after you confirm.

## FAQ

**Does it send my logs anywhere?** No. There is no network code.

**Is it using an AI model to guess?** No. It is heuristics and clustering, so the same logs give the same result.

**How is it different from `/insights`?** `/insights` is a model-written report with suggestions. sayitonce produces a rules diff you approve, runs locally, and also reads Codex and Gemini logs. They work well together.

**Will it overwrite my CLAUDE.md?** No. It edits only its own marked block, after a backup, and only with `--write`.

## Agent safety kit

Three small local tools for working with coding agents:

| | |
|---|---|
| [looselips](https://github.com/Insipid5/looselips) | Scan agent logs and configs for leaked secrets |
| [baitrepo](https://github.com/Insipid5/baitrepo) | A prompt-injection range to test your agent against |
| **sayitonce** | Turn the corrections you keep repeating into rules |

Also by Insipid5: [digsite](https://github.com/Insipid5/digsite)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). MIT licensed.
