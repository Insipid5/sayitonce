# Security

sayitonce reads your local agent logs, so what it does with them matters.

- It makes no network calls and has no dependencies. A test fails the build if `src/` or `bin/` references `http`, `https`, `net`, `dgram`, `fetch(` or `child_process`.
- Quotes and rules are redacted (common API key formats, `NAME=value` pairs whose name holds a secret word, secret CLI flags, long hex keys, JWTs, emails, home paths; not IP addresses or host names) before they reach any output; rule text is generated from the already-redacted quote, and control characters are stripped. Redaction is heuristic; review a report before sharing it.
- The HTML report is one file with no external requests. The share card contains only the headline rule, count and session total.
- `apply` writes nothing unless you pass `--write`, and it backs up the file first. It only edits the block between its own markers.

## Reporting a vulnerability

Please open a private security advisory on GitHub (Security tab, "Report a vulnerability") for https://github.com/Insipid5/sayitonce, or open an issue if it is not sensitive. Include the version and a minimal reproduction. Do not paste real logs.
