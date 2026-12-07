# Changelog

## 0.1.0

First release.

- Scans Claude Code, Codex and Gemini CLI logs locally (Cursor on Node 22.5+ is best effort).
- Detects explicit corrections, interrupts, tool rejections, restated rules and repeated failing commands.
- Clusters them deterministically (no LLM, no network) and sorts by count, then sessions, then recency.
- `apply` previews a diff of a marked block for CLAUDE.md / AGENTS.md; `--write` backs up first. Opt-in `--hooks` guard.
- Terminal report, single-file HTML report with a share card, `--json`, `--demo`.
- Claude Code plugin with a `sayitonce` skill.
- Rules are built from the redacted quote and keep your casing; repeated messages that read as one-off fixes are listed separately and never written.
