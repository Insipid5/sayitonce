# Changelog

## 0.2.0

- New `sayitonce check`: lints every `CLAUDE.md`, `AGENTS.md` and `.claude/CLAUDE.md` in a repo. Flags broken or duplicated sayitonce markers, secrets, emails and home paths (line numbers only, values never printed; `sayitonce:ignore` accepts a line), and CLAUDE.md / AGENTS.md pairs whose sayitonce rules have drifted apart. `--sync` shows the diff that copies the newer block over, `--write` applies it. Exits 1 on problems; `--json` supported.
- GitHub Action (`uses: Insipid5/sayitonce@v0.2.0`): runs the check on PRs with annotations and a job summary table, optionally scans agent logs (e.g. `~/.claude/projects` after claude-code-action) into the summary and an HTML report. Outputs `problems`, `clusters`, `report`.
- `--markdown <file>` writes the scan or check result as markdown (redacted, table cells escaped).
- Log paths starting with `~` are expanded by sayitonce itself.

## 0.1.0

First release.

- Scans Claude Code, Codex and Gemini CLI logs locally (Cursor on Node 22.5+ is best effort).
- Detects explicit corrections, interrupts, tool rejections, restated rules and repeated failing commands.
- Clusters them deterministically (no LLM, no network) and sorts by count, then sessions, then recency.
- `apply` previews a diff of a marked block for CLAUDE.md / AGENTS.md; `--write` backs up first. Opt-in `--hooks` guard.
- Terminal report, single-file HTML report with a share card, `--json`, `--demo`.
- Claude Code plugin with a `sayitonce` skill.
- Rules are built from the redacted quote and keep your casing; repeated messages that read as one-off fixes are listed separately and never written.
