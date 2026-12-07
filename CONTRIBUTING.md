# Contributing

Thanks for helping. sayitonce is zero-dependency Node 18+ ESM; please keep it that way.

```
git clone https://github.com/Insipid5/sayitonce && cd sayitonce
node --test          # all tests
node bin/sayitonce.js --demo
```

## Ground rules

- No dependencies, no network, no LLM calls. Output must be deterministic (same logs, same report).
- No scoring tweaks tuned on the holdout set (`test/fixtures/holdout`). Tune on `fixtures/demo` only, and report holdout numbers as measured.
- New correction phrasing that we miss or wrongly catch: add a case to the holdout set with a label, not a regex that matches only that string.
- New agent parser: it must never throw on a bad line, and needs a fixture and an event-count test.
- Any user-facing text or HTML change: check it with `NO_COLOR=1` and in a narrow terminal; the HTML report must stay a single file with zero external requests (a test enforces this).

## Pull requests

Keep them small, include a test, and describe what you ran. Use synthetic fixtures only; never commit real logs.
