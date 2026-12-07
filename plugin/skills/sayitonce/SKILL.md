---
name: sayitonce
description: Find the corrections the user keeps repeating to their coding agent and turn them into CLAUDE.md / AGENTS.md rules. Use when the user asks "what do I keep correcting", "update CLAUDE.md from my corrections", "stop repeating myself", "why do I keep telling you the same thing", or wants rules mined from their past Claude Code, Codex or Gemini CLI sessions.
---

# sayitonce

sayitonce reads the user's local agent logs (Claude Code, Codex, Gemini CLI), clusters the corrections they repeat ("use pnpm, not npm", "stop adding comments") and proposes rules. It is local and deterministic: no LLM, no network, nothing uploaded.

## Steps

The `sayitonce` command-line tool must be installed. If running `sayitonce --version` fails, stop and point the user to the install instructions at https://github.com/Insipid5/sayitonce#install-and-use instead of installing anything yourself.


1. Scan this project and summarise. Run:

   ```
   sayitonce --json --project "$PWD"
   ```

   Read the JSON. Each entry in `clusters` has `rule`, `count`, `sessions`, `lastSeen`, `scope` (`project` or `global`) and `covered` (already in their rules but still corrected). Report the top clusters in plain language. Some entries carry extra flags: `unfixed: true` is a command that keeps failing with no known fix (mention these separately), and `oneOff: true` is a repeated one-task fix that `apply` never writes (do not present it as a rule). Do not print raw `quotes` unless the user asks; they are redacted but still the user's words.

2. Show the dry run. Run:

   ```
   sayitonce apply
   ```

   This prints a diff and writes nothing. Show it to the user.

3. Write only after the user confirms. Run `sayitonce apply --write`. It backs up the file to `<file>.sayitonce.bak` and only edits the block between the `sayitonce:start` / `sayitonce:end` markers. Add `--target agents` for AGENTS.md, `--global` for global rules in `~/.claude/CLAUDE.md`.

4. The optional `--hooks` flag also writes a Claude Code PreToolUse guard that blocks the avoided command. It is opt-in and experimental. Do not add it unless the user asks.

## Notes

- If nothing is found, say so. Do not invent rules.
- For a sample without touching the user's logs: `sayitonce --demo`.
- To get a shareable page: `sayitonce --html report.html` (single file, no external requests).
- To lint the rules files themselves: `sayitonce check` (broken markers, secrets, CLAUDE.md / AGENTS.md drift; exit 1 on problems). If CLAUDE.md and AGENTS.md have drifted, `sayitonce check --sync` shows the fix as a diff; add `--write` only after the user confirms.
