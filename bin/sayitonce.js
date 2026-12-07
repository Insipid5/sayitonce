#!/usr/bin/env node
import { main } from '../src/cli.js';

// `sayitonce | head` closes the pipe early; that is not an error.
process.stdout.on('error', (e) => { if (e && e.code === 'EPIPE') process.exit(0); throw e; });

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code ?? 0; },
  (err) => {
    process.stderr.write(`sayitonce: ${err && err.message ? err.message : err}\n`);
    if (process.env.SAYITONCE_DEBUG) process.stderr.write(`${err && err.stack}\n`);
    process.exitCode = 1;
  },
);
