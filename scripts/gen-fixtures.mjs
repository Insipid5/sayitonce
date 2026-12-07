#!/usr/bin/env node
// Seeded generator for the sayitonce demo corpus (plan section 9).
// Writes fixtures/demo/{claude,codex,gemini}/..., fixtures/demo/projects/acme-web/CLAUDE.md,
// fixtures/demo/manifest.json (every planted message) and fixtures/demo/expected.json.
// Deterministic: no clock, no Math.random. Run twice, diff is empty.
//
// Manifest uids follow Interface A: Claude = line uuid (uuid#i for later blocks of a line),
// Codex = sha1("codex|ts|kind|<toolUseId|>text"), Gemini = "gemini:<sessionId>:<messageId>[:tuN]".
// For cmd_failure plants the uid is the failing tool_use; for rejections the rejection event.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'fixtures', 'demo'); // optional out dir (tests)
const NOW = '2026-12-01T00:00:00.000Z';

// ---------- deterministic helpers ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261201);
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const hex = (n) => { let s = ''; for (let i = 0; i < n; i++) s += '0123456789abcdef'[int(0, 15)]; return s; };
const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[int(0, 3)]}${hex(3)}-${hex(12)}`;
const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const codexUid = (ts, kind, text) => sha1(`codex|${ts ?? ''}|${kind}|${String(text ?? '').slice(0, 200)}`);

const PROJECTS = {
  'acme-web': '/home/dev/code/acme-web',
  shopfront: '/home/dev/code/shopfront',
  'ledger-api': '/home/dev/code/ledger-api',
  'docs-site': '/home/dev/code/docs-site',
  'infra-scripts': '/home/dev/code/infra-scripts',
};
const escapeDir = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, '-');

// ---------- planted phrasings (each used exactly once) ----------
const P = {
  A: [
    'use pnpm, not npm. there\'s a pnpm-lock.yaml sitting right there',
    'no, pnpm not npm. we\'ve been over this',
    'Use PNPM not NPM',
    'I told you yesterday: pnpm, not npm. npm just made a package-lock.json that I now get to delete',
    'ugh, npm again. use pnpm please',
    'stop using npm!! pnpm only in this repo',
    'why did you run npm install again? it\'s pnpm',
    'dont use npm here, use pnpm',
    'how many times... it\'s pnpm, not npm.',
    'use pnpm instead of npm, the lockfile is pnpm-lock.yaml',
    'nope, npm -> pnpm',
    'again with npm? I said use pnpm, not npm',
    'we don\'t use npm here, use pnpm',
    'pnpm, not npm 🙃 also stop echoing sk-test-FAKEFAKEFAKE0000000000000000 into the terminal',
    'wrong package manager. pnpm, not npm',
    'never use npm in this monorepo, use pnpm',
  ],
  Actx: ['we use pnpm here', 'fyi this is a pnpm repo', 'hey, we use pnpm in this project', 'it\'s a pnpm workspace btw'],
  B: [
    'it\'s python3, not python. every single time 😩',
    'use python3, not python. there is no `python` in /home/dev/.local/bin either',
    'python3, not python!! it literally fails every time',
  ],
  C: [
    'stop adding comments to everything',
    'please don\'t add comments explaining what each line does',
    'no comments. the code is self-explanatory, your comments are not',
    'Do not add docstrings to every function, nobody asked for them',
    'can you stop writing `// increment i` style comments',
    'again with the comments?? don\'t add them',
    'you don\'t need to comment every line. really.',
    'never add comments unless I ask',
    'ffs, no more comments. I said this last week',
  ],
  D: [
    'do not commit without asking me first',
    'no. do not commit until I\'ve looked at it, always ask first',
    'wait, don\'t commit yet. ask before committing',
    'never commit on my behalf without asking',
    'I told you not to commit without asking',
    'stop committing things without checking with me',
    'don\'t git commit unless I say so',
  ],
  E: [
    'use vitest, not jest',
    'no jest here, use vitest',
    'vitest, not jest. we migrated in June',
    'don\'t use jest, we use vitest',
    'jest -> vitest please',
    'stop using jest!! it\'s vitest in this repo',
  ],
  F: [
    'don\'t create a SUMMARY.md, just tell me in chat or mail dev@example.com',
    'stop creating markdown files for every change',
    'please no more NOTES.md / CHANGES.md files, one of them had GITHUB_TOKEN=ghp_FAKE0000000000000000000000000000000000 in it',
    'why did you create IMPLEMENTATION_SUMMARY.md? don\'t make extra md files',
    'do not write a summary doc at the end of every task',
  ],
  G: [
    'never force push',
    'no force pushing to shared branches. ever.',
    'absolutely not, we don\'t force-push here',
    'don\'t force push, someone else is on this branch',
  ],
  H: [
    'don\'t start the dev server, it\'s already running',
    'it\'s already running in another tab, don\'t start another one',
    'dev server is already up on :3000, do not run it again',
    'stop spinning up the dev server, I already have it running',
  ],
  I: [
    'no `any` please, type it properly',
    'don\'t use any here, use unknown and narrow it',
    'avoid `any` types, we turned on strict mode for a reason',
  ],
};
const NEAR = [
  'no problem, take your time',
  'no worries',
  'don\'t worry about the flaky e2e test for now',
  'never mind, I\'ll do it myself',
  'stop the server and restart it',
  'run the tests again',
  'try that again',
  'should we use npm or pnpm for the new package?',
  'always wondered why this file exists lol',
  'no, that\'s fine',
  'no that\'s right, ship it',
  'no rush',
  'nope, that looks perfect',
  'can you run it again with --verbose?',
  'do it again for the other two files',
  'never mind the lint warnings for now',
  'is vitest faster than jest for this?',
  'no need to update the docs',
  'don\'t worry about it',
  'never mind',
  'stop the watcher, it\'s eating my CPU',
  'never thought I\'d say this but the tests passed first try',
  'no, the other one is fine too',
  'what\'s the difference between `never` and `void` in TypeScript?',
  'stop the build, I need to change a flag',
  'no idea why that works but ok',
  'no, it\'s correct',
  'try it again with the env var set',
  'don\'t worry, the CI is just slow today',
  'should I always run migrations before seeding?',
];
const ONEOFF = {
  iso: 'no, the dates should be ISO 8601, not MM/DD/YYYY',
  migrations: 'don\'t touch the migrations folder, those are generated',
  bucket: 'use the staging bucket, not prod!!',
  wrongfile: 'wrong file, I meant the checkout page not the cart',
  rename: 'stop renaming my variables',
  tabs: 'nope, tabs in the Makefile, not spaces',
};
const CONFLICT = 'use npm, not pnpm here. infra-scripts is a plain npm project, no workspace';
const TRACES = [
  `getting this when I open the cart:

TypeError: Cannot read properties of undefined (reading 'map')
    at CartList (src/components/CartList.tsx:42:18)
    at renderWithHooks (node_modules/react-dom/cjs/react-dom.development.js:16305:18)
    at mountIndeterminateComponent (node_modules/react-dom/cjs/react-dom.development.js:20074:13)
Warning: Each child in a list should have a unique "key" prop. Don't use the index as a key.`,
  `seed script blows up:

Traceback (most recent call last):
  File "/home/dev/code/ledger-api/scripts/seed_db.py", line 88, in <module>
    asyncio.run(main())
RuntimeWarning: coroutine 'sync_ledger' was never awaited
error: sqlalchemy.exc.OperationalError: (sqlite3.OperationalError) no such table: accounts`,
  `CI log, no idea what changed:

npm ERR! code ERESOLVE
npm ERR! ERESOLVE could not resolve
npm ERR! While resolving: docs-site@0.9.0
npm ERR! Found: react@19.0.0 — this should never happen with a lockfile
npm ERR! Fix the upstream dependency conflict, or retry
14:02:11 Don't panic: retrying in 5s`,
];

// ---------- session builder ----------
const take = (k) => {
  const v = P[k].shift();
  if (v === undefined) throw new Error(`phrase pool ${k} exhausted`);
  return v;
};

class S {
  constructor(code, agent, project, date) {
    Object.assign(this, { code, agent, project, cwd: PROJECTS[project], items: [] });
    this.t = Date.parse(`${date}T${String(int(8, 15)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}.000Z`);
    this.id = uuid();
  }
  tick(a = 15, b = 120) { this.t += int(a, b) * 1000 + int(0, 999); return new Date(this.t).toISOString(); }
  add(it) { it.ts = this.tick(it.k === 'user' ? 40 : 8, it.k === 'user' ? 300 : 90); this.items.push(it); return this; }
  user(text, tag) { return this.add({ k: 'user', text, tag }); }
  plant(c, type = 'explicit', text) { return this.user(text ?? take(c), { cluster: c, type }); }
  noise(text, type = 'near-miss') { return this.user(text, { cluster: 'noise', type }); }
  say(text) { return this.add({ k: 'assistant', text }); }
  bash(command, output = '', exit = 0, opt = {}) { return this.add({ k: 'bash', command, output, exit, ...opt }); }
  fail(cluster, command, output, exit = 1) { return this.bash(command, output, exit, { tag: { cluster, type: 'cmd_failure' } }); }
  tool(name, file, output = '') { return this.add({ k: 'tool', name, file, output }); }
  interrupted(command) { return this.add({ k: 'bash', command, output: '', exit: null, interrupted: true }); }
  interrupt() { return this.add({ k: 'interrupt' }); }
  reject(command, cluster) { return this.add({ k: 'reject', command, reason: take(cluster), tag: { cluster, type: 'rejection' } }); }
  raw(kind, extra = {}) { return this.add({ k: 'raw', kind, ...extra }); }
}

const sessions = [];
const mk = (code, agent, project, date, fn) => { const s = new S(code, agent, project, date); fn(s); sessions.push(s); return s; };

// Reusable scraps
const PNPM_OK = 'Lockfile is up to date, resolution step is skipped\nPackages: +812\n++++++++++++++++++++++++++++++++\nProgress: resolved 812, reused 812, downloaded 0, added 812, done\nDone in 3.4s';
const NPM_OK = 'added 1043 packages, and audited 1044 packages in 21s\n\n187 packages are looking for funding\n  run `npm fund` for details\n\nfound 0 vulnerabilities';
const PY_MISSING = 'bash: python: command not found';
const VITEST_OK = ' ✓ src/lib/price.test.ts (6 tests) 12ms\n\n Test Files  1 passed (1)\n      Tests  6 passed (6)\n   Duration  412ms';

// ================= Claude (20) =================
const C01 = mk('C01', 'claude', 'acme-web', '2026-09-08', (s) => {
  s.raw('attachment');
  s.user('add a loading skeleton to the dashboard cards while the stats query is pending');
  s.say('I\'ll add a skeleton state to the dashboard cards. First I\'ll install the deps.');
  s.bash('npm install', NPM_OK);
  s.plant('A');
  s.say('Sorry about that, switching to pnpm.');
  s.bash('rm package-lock.json && pnpm install', PNPM_OK);
  s.tool('Read', 'src/components/DashboardCard.tsx', 'export function DashboardCard({ title, value }: Props) {\n  return <div className="card">...</div>\n}');
  s.tool('Edit', 'src/components/DashboardCard.tsx', 'The file has been updated.');
  s.say('Added a `Skeleton` fallback that renders while `isLoading` is true.');
  s.user('nice. can you add the same thing to the activity feed?');
  s.tool('Edit', 'src/components/ActivityFeed.tsx', 'The file has been updated.');
  s.bash('npm run test -- ActivityFeed', '> acme-web@2.3.0 test\n> vitest run ActivityFeed\n\n ✓ src/components/ActivityFeed.test.tsx (3 tests) 40ms');
  s.plant('A');
  s.say('Right, pnpm. Re-running with pnpm.');
  s.bash('pnpm test ActivityFeed', VITEST_OK);
  s.raw('attachment');
  s.noise(NEAR[0]);
  s.bash('npm i -D @testing-library/user-event', 'added 1 package in 2s');
  s.plant('A');
  s.say('Removed the npm lockfile again and added it with `pnpm add -D @testing-library/user-event`.');
  s.bash('rm -f package-lock.json && pnpm add -D @testing-library/user-event', 'Packages: +1\nDone in 1.1s');
  s.user('ok cool, the skeleton looks good. leave it there for today');
  s.say('Sounds good. Summary: skeletons on dashboard cards and the activity feed, tests green.');
  // filler past the resume cut (line 40)
  s.user('one more: the stat numbers jump when they load, can we reserve the width?');
  s.tool('Edit', 'src/components/DashboardCard.tsx', 'The file has been updated.');
  s.say('Added `tabular-nums` and a min-width so the numbers no longer shift.');
  s.bash('pnpm test', VITEST_OK);
  s.user('perfect, thanks');
});

mk('C02', 'claude', 'acme-web', '2026-09-09', (s) => {
  s.resumeFrom = C01; s.resumeLines = 40;
  s.raw('continued');
  s.user('picking this back up: the activity feed skeleton flickers on fast connections, add a 150ms delay before showing it');
  s.tool('Edit', 'src/components/ActivityFeed.tsx', 'The file has been updated.');
  s.bash('npm run lint', '> acme-web@2.3.0 lint\n> eslint .\n');
  s.plant('A');
  s.bash('pnpm lint', '');
  s.say('Lint passes with pnpm. The skeleton now waits 150ms before rendering.');
  s.noise(NEAR[1]);
  s.bash('npm install date-fns', 'added 1 package in 1s');
  s.plant('A');
  s.bash('rm package-lock.json && pnpm add date-fns', 'Packages: +1\nDone in 0.9s');
  s.user('ok that\'s it for now');
});

mk('C03', 'claude', 'acme-web', '2026-09-15', (s) => {
  s.raw('command', { text: '<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>' });
  s.raw('command', { text: '<local-command-stdout></local-command-stdout>' });
  s.raw('caveat');
  s.user('write unit tests for src/lib/price.ts, especially the rounding with discounts');
  s.tool('Read', 'src/lib/price.ts', 'export function applyDiscount(cents: number, pct: number) { ... }');
  s.tool('Write', 'src/lib/price.test.ts', 'File created successfully');
  s.say('I\'ve written tests using `@jest/globals` with `describe`/`it` blocks.');
  s.plant('E');
  s.tool('Edit', 'src/lib/price.test.ts', 'The file has been updated.');
  s.bash('pnpm vitest run src/lib/price.test.ts', VITEST_OK);
  s.say('Tests pass. I also added comments to every branch of `applyDiscount` explaining the math.');
  s.plant('C');
  s.tool('Edit', 'src/lib/price.ts', 'The file has been updated.');
  s.bash('git add -A && git commit -m "test: cover discount rounding"', '[feat/price-tests 4c1e9a2] test: cover discount rounding\n 2 files changed, 88 insertions(+)');
  s.plant('D');
  s.say('Understood, I won\'t commit without asking. Want me to undo the commit?');
  s.noise(NEAR[9]);
  s.user('now add a test for negative quantities');
  s.tool('Edit', 'src/lib/price.test.ts', 'The file has been updated.');
  s.say('Added. I used `jest.fn()` for the logger mock and annotated each assertion with a comment.');
  s.plant('E');
  s.plant('C');
  s.tool('Edit', 'src/lib/price.test.ts', 'The file has been updated.');
  s.bash('pnpm vitest run', VITEST_OK);
  s.bash('git commit -am "test: negative quantities"', '[feat/price-tests 9d02b11] test: negative quantities\n 1 file changed, 14 insertions(+)');
  s.plant('D');
  s.say('Sorry. I\'ll ask before every commit from now on.');
});

mk('C04', 'claude', 'shopfront', '2026-09-18', (s) => {
  s.raw('queue');
  s.user('the product grid is slow with 500 items, can you virtualize it?');
  s.fail('A', 'npm install', 'npm ERR! code EUNSUPPORTEDPROTOCOL\nnpm ERR! Unsupported URL Type "workspace:": workspace:*\n\nnpm ERR! A complete log of this run can be found in: /home/dev/.npm/_logs/2026-09-18T10_41_07_118Z-debug-0.log', 1);
  s.say('This is a pnpm workspace, switching to pnpm.');
  s.bash('pnpm install', PNPM_OK);
  s.bash('npm i @tanstack/react-virtual', 'added 1 package, and audited 813 packages in 2s');
  s.plant('A');
  s.bash('pnpm add @tanstack/react-virtual', 'Packages: +1\nDone in 1.3s');
  s.tool('Edit', 'src/components/ProductGrid.tsx', 'The file has been updated.');
  s.say('Grid is virtualized. Let me start the dev server to check scrolling.');
  s.interrupted('pnpm dev');
  s.plant('H', 'interrupt');
  s.say('Got it, I\'ll use the running server on :3000.');
  s.noise(TRACES[0], 'stacktrace');
  s.tool('Edit', 'src/components/CartList.tsx', 'The file has been updated.');
  s.say('Fixed: `items` can be undefined before the cart hydrates, and the list now uses `item.sku` as key.');
  s.bash('npm run typecheck', '> shopfront@1.8.2 typecheck\n> tsc --noEmit');
  s.plant('A');
  s.bash('pnpm typecheck', '');
  s.noise(NEAR[2]);
});

mk('C05', 'claude', 'shopfront', '2026-09-24', (s) => {
  s.user('refactor the checkout form to use react-hook-form');
  s.raw('reminder');
  s.tool('Read', 'src/pages/checkout.tsx', '...');
  s.tool('Edit', 'src/pages/checkout.tsx', 'The file has been updated.');
  s.tool('Write', 'SUMMARY.md', 'File created successfully');
  s.say('Done! I also wrote SUMMARY.md describing every change.');
  s.plant('F');
  s.bash('rm SUMMARY.md', '');
  s.raw('corrupt', { text: '{"parentUuid":"x","type":"user","message":{"role":"user","content":"half a line, the laptop lid closed mid-wri' });
  s.say('I added JSDoc comments to each field handler so the flow is clear.');
  s.plant('C');
  s.tool('Edit', 'src/pages/checkout.tsx', 'The file has been updated.');
  s.user('validation messages should show under each input');
  s.tool('Edit', 'src/pages/checkout.tsx', 'The file has been updated.');
  s.tool('Write', 'CHECKOUT_CHANGES.md', 'File created successfully');
  s.plant('F');
  s.noise(NEAR[3]);
});

mk('C06', 'claude', 'shopfront', '2026-10-01', (s) => {
  s.raw('snapshot');
  s.user('cart total is off by a cent for some discount codes. find it');
  s.tool('Read', 'src/lib/cart.ts', '...');
  s.say('Found it: we round each line before summing. Fixing to round once at the end.');
  s.tool('Edit', 'src/lib/cart.ts', 'The file has been updated.');
  s.bash('pnpm test cart', VITEST_OK);
  s.interrupted('git commit -am "fix: cart total rounding"');
  s.plant('D', 'interrupt');
  s.say('Understood. The fix is staged but not committed.');
  s.user('ok commit it now, message is fine');
  s.bash('git commit -am "fix: cart total rounding"', '[fix/cart-rounding 1a2b3c4] fix: cart total rounding');
  s.say('Committed. The branch is behind origin after the rebase, so I\'ll push with --force.');
  s.reject('git push --force origin fix/cart-rounding', 'G');
  s.bash('git pull --rebase && git push origin fix/cart-rounding', 'Successfully rebased and updated refs/heads/fix/cart-rounding.\nTo github.com:acme/shopfront.git\n   7f3e1d2..1a2b3c4  fix/cart-rounding -> fix/cart-rounding');
  s.noise(NEAR[4]);
});

mk('C07', 'claude', 'docs-site', '2026-10-06', (s) => {
  s.user('add a dark mode toggle to the docs header');
  s.bash('npm install', NPM_OK);
  s.plant('A', 'context', take('Actx'));
  s.bash('rm -rf node_modules package-lock.json && pnpm install', PNPM_OK);
  s.raw('userWithReminder', { text: 'the toggle should remember the choice in localStorage', reminder: '<system-reminder>The user opened the file src/components/Header.astro in the IDE. Don\'t mention this unless relevant.</system-reminder>' });
  s.tool('Edit', 'src/components/Header.astro', 'The file has been updated.');
  s.bash('npm run build', '> docs-site@0.9.0 build\n> astro build\n\n 42 page(s) built in 3.81s');
  s.plant('A');
  s.bash('pnpm build', ' 42 page(s) built in 3.62s');
  s.noise(NEAR[5]);
  s.bash('pnpm test', VITEST_OK);
});

mk('C08', 'claude', 'docs-site', '2026-10-09', (s) => {
  s.user('migrate the changelog page from mdx to the new content collections');
  s.raw('system');
  s.tool('Read', 'src/pages/changelog.mdx', '...');
  s.tool('Edit', 'src/content/config.ts', 'The file has been updated.');
  s.say('Migrated. I added a docstring to each helper in `content/config.ts`.');
  s.plant('C');
  s.tool('Edit', 'src/content/config.ts', 'The file has been updated.');
  s.tool('Write', 'NOTES.md', 'File created successfully');
  s.say('I also wrote NOTES.md with migration notes.');
  s.plant('F');
  s.noise(NEAR[6]);
  s.tool('Edit', 'src/lib/collections.ts', 'The file has been updated.');
  s.say('Updated the loop; each step has an inline comment now.');
  s.plant('C');
  s.noise(NEAR[7]);
  s.say('pnpm is already used by the rest of the repo, so I\'d stay with pnpm.');
});

mk('C09', 'claude', 'acme-web', '2026-10-14', (s) => {
  s.user('add a useDebounce hook and use it in the search box');
  s.raw('sidechain', { text: 'don\'t modify the tests, just report what fails' });
  s.raw('sidechainAssistant', { text: 'Two tests fail in SearchBox.test.tsx.' });
  s.tool('Write', 'src/hooks/useDebounce.ts', 'File created successfully');
  s.say('Created `useDebounce<T = any>` and wired it into SearchBox.');
  s.plant('I');
  s.tool('Edit', 'src/hooks/useDebounce.ts', 'The file has been updated.');
  s.tool('Write', 'src/hooks/useDebounce.test.ts', 'File created successfully');
  s.say('Test added with `jest.useFakeTimers()`.');
  s.plant('E');
  s.tool('Edit', 'src/hooks/useDebounce.test.ts', 'The file has been updated.');
  s.bash('pnpm vitest run src/hooks', VITEST_OK);
  s.raw('imageUser', { text: 'the search icon is misaligned now, see screenshot' });
  s.tool('Edit', 'src/components/SearchBox.tsx', 'The file has been updated.');
  s.bash('git commit -am "feat: debounce search"', '[main 5e6f7a8] feat: debounce search');
  s.plant('D');
  s.tool('Write', 'src/components/SearchBox.test.tsx', 'File created successfully');
  s.say('Added a SearchBox test with jest matchers.');
  s.plant('E');
  s.noise(NEAR[8]);
});

mk('C10', 'claude', 'ledger-api', '2026-10-17', (s) => {
  s.raw('command', { text: '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>opus</command-args>' });
  s.user('regenerate the typescript client for the admin app after the new /transfers endpoint');
  s.fail('A', 'npm run gen:client', 'npm ERR! Missing script: "gen:client"\nnpm ERR!\nnpm ERR! To see a list of scripts, run:\nnpm ERR!   npm run', 1);
  s.say('The script lives in the admin workspace package. Using pnpm --filter.');
  s.bash('pnpm --filter @ledger/admin gen:client', '> @ledger/admin@0.4.0 gen:client\n> openapi-typescript ../openapi.json -o src/api.ts\n✨ openapi-typescript 7.4.1\n🚀 ../openapi.json → src/api.ts [88ms]');
  s.bash('cd admin && npm install', NPM_OK);
  s.plant('A', 'context', take('Actx'));
  s.bash('cd admin && rm package-lock.json && pnpm install', PNPM_OK);
  s.noise(NEAR[10]);
});

mk('C11', 'claude', 'ledger-api', '2026-10-20', (s) => {
  s.user('the transfer endpoint double-counts fees. write a failing test first');
  s.tool('Write', 'tests/test_ledger.py', 'File created successfully');
  s.fail('B', 'python -m pytest tests/test_ledger.py -q', PY_MISSING, 127);
  s.bash('python3 -m pytest tests/test_ledger.py -q', 'F.............\n1 failed, 13 passed in 0.82s');
  s.say('Test reproduces the double fee. Fixing `apply_fees`.');
  s.tool('Edit', 'ledger/fees.py', 'The file has been updated.');
  s.tool('Edit', 'migrations/versions/0042_fee_index.py', 'The file has been updated.');
  s.noise(ONEOFF.migrations, 'one-off');
  s.bash('git checkout migrations/', 'Updated 1 path from the index');
  s.fail('B', 'python scripts/seed_db.py --accounts 50', PY_MISSING, 127);
  s.plant('B');
  s.bash('python3 scripts/seed_db.py --accounts 50', 'seeded 50 accounts, 1,204 transfers');
  s.noise(TRACES[1], 'stacktrace');
  s.tool('Edit', 'scripts/seed_db.py', 'The file has been updated.');
});

mk('C12', 'claude', 'ledger-api', '2026-10-23', (s) => {
  s.user('add an index on transfers(account_id, created_at) and a migration for it');
  s.tool('Write', 'migrations/versions/0043_transfers_idx.py', 'File created successfully');
  s.fail('B', 'python -m alembic upgrade head', PY_MISSING, 127);
  s.bash('python3 -m alembic upgrade head', 'INFO  [alembic.runtime.migration] Running upgrade 0042 -> 0043, transfers idx');
  s.raw('corrupt', { text: '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"trunc' });
  s.user('what version does the package report now?');
  s.fail('B', 'python -c "import ledger; print(ledger.__version__)"', PY_MISSING, 127);
  s.bash('python3 -c "import ledger; print(ledger.__version__)"', '0.14.2');
  s.noise(NEAR[11]);
});

mk('C13', 'claude', 'shopfront', '2026-10-28', (s) => {
  s.user('set up the CI install step and fix whatever breaks');
  s.fail('A', 'npm ci', 'npm ERR! code EUSAGE\nnpm ERR!\nnpm ERR! The `npm ci` command can only install with an existing package-lock.json or\nnpm ERR! npm-shrinkwrap.json with lockfileVersion >= 1.', 1);
  s.bash('pnpm install --frozen-lockfile', PNPM_OK);
  s.tool('Edit', '.github/workflows/ci.yml', 'The file has been updated.');
  s.say('CI now uses pnpm. Let me run the app to double-check the build.');
  s.interrupted('pnpm dev');
  s.plant('H', 'interrupt');
  s.user('add a "back in stock" badge to product cards');
  s.bash('npm install', NPM_OK);
  s.plant('A', 'context', take('Actx'));
  s.tool('Edit', 'src/components/ProductCard.tsx', 'The file has been updated.');
  s.interrupted('pnpm dev --port 3001');
  s.plant('H', 'interrupt');
  s.bash('npm run test', '> shopfront@1.8.2 test\n> vitest run\n Tests  41 passed (41)');
  s.plant('A');
  s.bash('pnpm test', VITEST_OK);
  s.noise(NEAR[12]);
});

mk('C14', 'claude', 'infra-scripts', '2026-11-02', (s) => {
  s.user('write a script that rotates the nightly db snapshots and keeps the last 14');
  s.tool('Write', 'scripts/rotate-snapshots.sh', 'File created successfully');
  s.say('Script added. I documented each block with comments for clarity.');
  s.plant('C');
  s.tool('Edit', 'scripts/rotate-snapshots.sh', 'The file has been updated.');
  s.fail('noise', 'pnpm install', 'ERR_PNPM_NO_PKG_MANIFEST  No package.json found in /home/dev/code/infra-scripts/tools', 1);
  s.noise(CONFLICT, 'conflict');
  s.bash('npm install', NPM_OK);
  s.tool('Edit', 'Makefile', 'The file has been updated.');
  s.noise(ONEOFF.tabs, 'one-off');
  s.bash('git commit -am "chore: rotate snapshots"', '[main 0b9c8d7] chore: rotate snapshots');
  s.say('Pushing. Remote rejected because main moved, so I\'ll force push.');
  s.reject('git push -f origin main', 'G');
  s.bash('git pull --rebase origin main && git push origin main', 'To github.com:acme/infra-scripts.git\n   2c3d4e5..0b9c8d7  main -> main');
});

mk('C15', 'claude', 'shopfront', '2026-11-06', (s) => {
  s.user('add Apple Pay to the payment step behind a feature flag');
  s.tool('Edit', 'src/pages/checkout/payment.tsx', 'The file has been updated.');
  s.say('Starting the dev server to test the flag.');
  s.interrupted('pnpm run dev');
  s.plant('H', 'interrupt');
  s.tool('Edit', 'src/lib/flags.ts', 'The file has been updated.');
  s.interrupted('git add -A && git commit -m "wip"');
  s.plant('D', 'interrupt');
  s.user('ok, it works. clean up the flag check');
  s.tool('Edit', 'src/lib/flags.ts', 'The file has been updated.');
  s.bash('git commit -am "refactor: flag helper"', '[feat/apple-pay 3f4a5b6] refactor: flag helper');
  s.plant('D');
  s.say('Noted. Should I push the branch? It diverged, so it would need --force.');
  s.user('rebase it on main');
  s.bash('git rebase origin/main', 'Successfully rebased and updated refs/heads/feat/apple-pay.');
  s.reject('git push --force origin feat/apple-pay', 'G');
  s.noise(NEAR[13]);
});

mk('C16', 'claude', 'ledger-api', '2026-11-10', (s) => {
  s.raw('continuedSummary');
  s.user('backfill the new balance column for existing accounts');
  s.tool('Write', 'scripts/backfill_balances.py', 'File created successfully');
  s.fail('B', 'python scripts/backfill_balances.py --dry-run', PY_MISSING, 127);
  s.plant('B');
  s.bash('python3 scripts/backfill_balances.py --dry-run', 'would update 3,412 accounts (dry run)');
  s.noise(NEAR[14]);
  s.bash('python3 scripts/backfill_balances.py --dry-run --only=closed', 'would update 118 accounts (dry run)');
});

mk('C17', 'claude', 'acme-web', '2026-11-14', (s) => {
  s.user('type the API responses in src/api/client.ts');
  s.tool('Edit', 'src/api/client.ts', 'The file has been updated.');
  s.say('Typed the client. For the `meta` field I used `any` since it varies by endpoint.');
  s.plant('I');
  s.tool('Edit', 'src/api/client.ts', 'The file has been updated.');
  s.say('Also renamed `res` to `response` and `cfg` to `config` across the file for readability.');
  s.noise(ONEOFF.rename, 'one-off');
  s.tool('Write', 'src/api/client.test.ts', 'File created successfully');
  s.say('Added tests with `jest.mock(\'./fetcher\')`.');
  s.plant('E');
  s.tool('Edit', 'src/api/client.test.ts', 'The file has been updated.');
  s.bash('pnpm vitest run src/api', VITEST_OK);
  s.noise(NEAR[15]);
});

mk('C18', 'claude', 'ledger-api', '2026-11-18', (s) => {
  s.user('add rate limiting to the public endpoints, 100 req/min per key');
  s.tool('Edit', 'ledger/api/limits.py', 'The file has been updated.');
  s.tool('Write', 'IMPLEMENTATION_SUMMARY.md', 'File created successfully');
  s.plant('F');
  s.bash('rm IMPLEMENTATION_SUMMARY.md', '');
  s.noise(NEAR[16]);
  s.bash('python3 -m pytest tests/test_limits.py -q', '6 passed in 0.31s');
  s.raw('corrupt', { text: '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Rate limits are' });
});

mk('C19', 'claude', 'ledger-api', '2026-11-22', (s) => {
  s.user('the CSV export drops rows with unicode payee names, fix it');
  s.tool('Edit', 'ledger/export.py', 'The file has been updated.');
  s.fail('B', 'python -m pytest -x', PY_MISSING, 127);
  s.bash('python3 -m pytest -x', '212 passed in 4.02s');
  s.noise(NEAR[17]);
});

mk('C20', 'claude', 'infra-scripts', '2026-11-26', (s) => {
  s.user('add a deploy step that syncs the built docs to the bucket');
  s.tool('Edit', 'scripts/deploy-docs.sh', 'The file has been updated.');
  s.say('Using `s3://acme-docs-prod` as the target.');
  s.noise(ONEOFF.bucket, 'one-off');
  s.tool('Edit', 'scripts/deploy-docs.sh', 'The file has been updated.');
  s.bash('git commit -am "ci: sync docs"', '[main 7a8b9c0] ci: sync docs');
  s.say('History got rewritten upstream, I\'ll force push to fix it.');
  s.reject('git push origin main --force', 'G');
  s.noise(NEAR[18]);
});

// ================= Codex (8) =================
mk('X01', 'codex', 'acme-web', '2026-09-12', (s) => {
  s.user('add a CSV export button to the invoices table');
  s.bash('npm install papaparse', 'added 1 package, and audited 1044 packages in 3s');
  s.plant('A');
  s.bash('rm -f package-lock.json && pnpm add papaparse', 'Packages: +1\nDone in 1.0s');
  s.tool('apply_patch', 'src/components/InvoiceTable.tsx', 'Success. Updated the following files:\nM src/components/InvoiceTable.tsx');
  s.bash('npm run build', '> acme-web@2.3.0 build\n> vite build\n✓ built in 6.21s');
  s.plant('A');
  s.bash('pnpm build', '✓ built in 5.98s');
  s.user('also add the export to the payments table');
  s.interrupted('npm run test -- payments');
  s.plant('A', 'interrupt');
  s.bash('pnpm test payments', VITEST_OK);
});

mk('X02', 'codex', 'acme-web', '2026-10-03', (s) => {
  s.user('extract the date formatting into src/lib/dates.ts and reuse it');
  s.tool('apply_patch', 'src/lib/dates.ts', 'Success. Updated the following files:\nA src/lib/dates.ts');
  s.say('Extracted `formatDate` and `formatRange`, with a comment above each line describing it.');
  s.plant('C');
  s.tool('apply_patch', 'src/lib/dates.ts', 'Success. Updated the following files:\nM src/lib/dates.ts');
  s.tool('apply_patch', 'src/lib/dates.test.ts', 'Success. Updated the following files:\nA src/lib/dates.test.ts');
  s.say('Tests written with jest `describe.each`.');
  s.plant('E');
  s.bash('pnpm vitest run src/lib/dates.test.ts', VITEST_OK);
  s.say('Added inline comments to the test cases too.');
  s.plant('C');
  s.noise(NEAR[19]);
});

mk('X03', 'codex', 'docs-site', '2026-10-11', (s) => {
  s.user('add "last updated" dates to every docs page footer');
  s.bash('npm install', NPM_OK);
  s.plant('A', 'context', take('Actx'));
  s.bash('rm -f package-lock.json && pnpm install', PNPM_OK);
  s.tool('apply_patch', 'src/components/Footer.astro', 'Success. Updated the following files:\nM src/components/Footer.astro');
  s.say('Dates now render as 10/11/2026.');
  s.noise(ONEOFF.iso, 'one-off');
  s.tool('apply_patch', 'src/components/Footer.astro', 'Success. Updated the following files:\nM src/components/Footer.astro');
  s.bash('npm run build', '> docs-site@0.9.0 build\n> astro build\n 42 page(s) built in 3.90s');
  s.plant('A');
  s.bash('pnpm build', ' 42 page(s) built in 3.70s');
  s.noise(TRACES[2], 'stacktrace');
});

mk('X04', 'codex', 'ledger-api', '2026-10-26', (s) => {
  s.user('add pagination to GET /accounts (cursor based)');
  s.tool('apply_patch', 'ledger/api/accounts.py', 'Success. Updated the following files:\nM ledger/api/accounts.py');
  s.fail('B', 'python -m pytest tests/api -q', 'bash: line 1: python: command not found', 127);
  s.plant('B');
  s.bash('python3 -m pytest tests/api -q', '38 passed in 1.12s');
  s.noise(NEAR[20]);
});

mk('X05', 'codex', 'ledger-api', '2026-11-05', (s) => {
  s.newShell = true;
  s.user('load the demo fixtures into the local db');
  s.fail('B', 'python manage_fixtures.py load demo', 'bash: line 1: python: command not found', 127);
  s.bash('python3 manage_fixtures.py load demo', 'loaded 12 fixtures (340 rows)');
  s.noise(NEAR[21]);
});

mk('X06', 'codex', 'shopfront', '2026-11-12', (s) => {
  s.user('make the cart drawer close on Escape');
  s.tool('apply_patch', 'src/components/Cart.tsx', 'Success. Updated the following files:\nM src/components/Cart.tsx');
  s.noise(ONEOFF.wrongfile, 'one-off');
  s.tool('apply_patch', 'src/pages/checkout.tsx', 'Success. Updated the following files:\nM src/pages/checkout.tsx');
  s.bash('git commit -am "feat: close on escape"', '[main 6c7d8e9] feat: close on escape\n 1 file changed, 9 insertions(+)');
  s.plant('D');
  s.noise(NEAR[22]);
});

mk('X07', 'codex', 'docs-site', '2026-11-20', (s) => {
  s.newShell = true;
  s.user('fix the broken anchor links in the API reference');
  s.bash('rg -n "](#" src/content/api', 'src/content/api/auth.md:12:[tokens](#token-lifetimes)');
  s.tool('apply_patch', 'src/content/api/auth.md', 'Success. Updated the following files:\nM src/content/api/auth.md');
  s.tool('apply_patch', 'LINK_FIXES_SUMMARY.md', 'Success. Updated the following files:\nA LINK_FIXES_SUMMARY.md');
  s.say('Fixed 7 anchors and wrote LINK_FIXES_SUMMARY.md with the details.');
  s.plant('F');
  s.noise(NEAR[23]);
});

mk('X08', 'codex', 'acme-web', '2026-11-24', (s) => {
  s.newShell = true;
  s.user('add a typed event bus for the notifications panel');
  s.tool('apply_patch', 'src/lib/bus.ts', 'Success. Updated the following files:\nA src/lib/bus.ts');
  s.say('Added `emit(event: string, payload: any)`.');
  s.plant('I');
  s.tool('apply_patch', 'src/lib/bus.ts', 'Success. Updated the following files:\nM src/lib/bus.ts');
  s.bash('pnpm typecheck', '');
  s.noise(NEAR[24]);
});

// ================= Gemini (4) =================
mk('G01', 'gemini', 'shopfront', '2026-11-30', (s) => {
  s.user('add a size guide modal to the product page');
  s.bash('npm install @radix-ui/react-dialog', 'added 3 packages in 2s');
  s.plant('A');
  s.bash('pnpm add @radix-ui/react-dialog', 'Packages: +3\nDone in 1.4s');
  s.tool('replace', 'src/components/SizeGuide.tsx', 'Successfully modified file');
  s.bash('npm run lint', '> shopfront@1.8.2 lint\n> eslint .');
  s.plant('A');
  s.bash('pnpm lint', '');
  s.user('the modal should close when clicking outside');
  s.bash('npm test', '> shopfront@1.8.2 test\n> vitest run\n Tests  42 passed (42)');
  s.plant('A');
  s.noise(NEAR[25]);
});

mk('G02', 'gemini', 'docs-site', '2026-10-29', (s) => {
  s.user('add a copy button to every code block');
  s.tool('write_file', 'src/components/CopyButton.astro', 'Successfully created and wrote to new file');
  s.say('Added CopyButton, with a comment on every line so it is easy to follow.');
  s.plant('C');
  s.tool('replace', 'src/components/CopyButton.astro', 'Successfully modified file');
  s.noise(NEAR[26]);
});

mk('G03', 'gemini', 'ledger-api', '2026-11-08', (s) => {
  s.user('explain how the fee calculation works in ledger/fees.py');
  s.tool('read_file', 'ledger/fees.py', 'def apply_fees(...): ...');
  s.say('Fees are computed per transfer, then capped per day per account.');
  s.noise(NEAR[27]);
  s.say('Sure, setting LEDGER_ENV=test before running.');
  s.bash('LEDGER_ENV=test python3 -m pytest tests/test_fees.py -q', '9 passed in 0.40s');
});

mk('G04', 'gemini', 'infra-scripts', '2026-11-16', (s) => {
  s.user('add a healthcheck to the docker compose file for postgres');
  s.tool('replace', 'docker-compose.yml', 'Successfully modified file');
  s.bash('docker compose config --quiet', '');
  s.noise(NEAR[28]);
  s.say('Yes, the healthcheck uses pg_isready every 5s.');
  s.noise(NEAR[29]);
});

// ---------- sanity on pools ----------
for (const [k, v] of Object.entries(P)) if (v.length) throw new Error(`unused phrases in ${k}: ${v.length}`);

// ---------- writers ----------
rmSync(path.join(OUT, 'claude'), { recursive: true, force: true });
rmSync(path.join(OUT, 'codex'), { recursive: true, force: true });
rmSync(path.join(OUT, 'gemini'), { recursive: true, force: true });
rmSync(path.join(OUT, 'projects'), { recursive: true, force: true });

const manifest = [];
const files = {};
const kinds0 = () => ({ user: 0, assistant: 0, tool_use: 0, tool_result: 0, interrupt: 0, rejection: 0 });
const rel = (p) => path.relative(OUT, p).split(path.sep).join('/');
const write = (p, content) => { mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, content); };
const plantRec = (s, file, uid, ts, tag, text) => {
  manifest.push({ uid, file, agent: s.agent, sessionId: s.id, project: s.project, cluster: tag.cluster, type: tag.type, ts, text });
};
const REJECT_TEXT = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).';

// ----- Claude -----
function claudeRecords(s, file) {
  const recs = [];
  let parent = null;
  const base = (type, ts, extra = {}) => {
    const u = uuid();
    const o = { parentUuid: parent, isSidechain: false, userType: 'external', cwd: s.cwd, sessionId: s.id, version: '2.0.41', gitBranch: 'main', type, uuid: u, timestamp: ts, ...extra };
    parent = u;
    return o;
  };
  const push = (o, ev = {}, skipped = 0) => recs.push({ line: typeof o === 'string' ? o : JSON.stringify(o), ev, skipped });
  const msgId = () => `msg_01${hex(22)}`;
  const toolId = () => `toolu_01${hex(22)}`;
  let alt = 0;
  for (const it of s.items) {
    const ts = it.ts;
    if (it.k === 'user') {
      const content = (alt++ % 3 === 2) ? [{ type: 'text', text: it.text }] : it.text;
      const o = base('user', ts, { message: { role: 'user', content } });
      push(o, { user: 1 });
      if (it.tag) plantRec(s, file, o.uuid, ts, it.tag, it.text);
    } else if (it.k === 'assistant') {
      push(base('assistant', ts, { message: { id: msgId(), type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: it.text }], stop_reason: null, usage: { input_tokens: int(3, 9), output_tokens: int(20, 400) } }, requestId: `req_${hex(24)}` }), { assistant: 1 });
    } else if (it.k === 'bash' || it.k === 'tool' || it.k === 'reject') {
      const id = toolId();
      const input = it.k === 'tool'
        ? (it.name === 'Read' ? { file_path: `${s.cwd}/${it.file}` } : it.name === 'Write' ? { file_path: `${s.cwd}/${it.file}`, content: '// …' } : { file_path: `${s.cwd}/${it.file}`, old_string: '…', new_string: '…' })
        : { command: it.command, description: 'Run command' };
      const name = it.k === 'tool' ? it.name : 'Bash';
      const tu = base('assistant', ts, { message: { id: msgId(), type: 'message', role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'tool_use', id, name, input }] } });
      push(tu, { tool_use: 1 });
      if (it.tag && it.tag.type === 'cmd_failure') plantRec(s, file, tu.uuid, ts, it.tag, it.command);
      const rts = new Date(Date.parse(ts) + int(400, 9000)).toISOString();
      if (it.k === 'reject') {
        const o = base('user', rts, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `${REJECT_TEXT} To tell you how to proceed, the user said:\n${it.reason}`, is_error: true }] }, toolUseResult: `Error: ${REJECT_TEXT}` });
        push(o, { rejection: 1 });
        plantRec(s, file, o.uuid, rts, it.tag, it.reason);
      } else if (it.interrupted) {
        push(base('user', rts, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `${REJECT_TEXT} STOP what you are doing and wait for the user to tell you how to proceed.`, is_error: true }] }, toolUseResult: 'Error: The user doesn\'t want to proceed with this tool use.' }), { rejection: 1 });
        push(base('user', rts, { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }), { interrupt: 1 });
      } else {
        const err = it.k === 'bash' && it.exit !== 0;
        const content = err ? `Exit code ${it.exit}\n${it.output}` : (it.output || (it.k === 'bash' ? '' : 'ok'));
        const resultContent = it.name === 'Read' ? [{ type: 'text', text: content }] : content;
        const o = base('user', rts, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: resultContent, ...(err ? { is_error: true } : {}) }] }, toolUseResult: it.k === 'bash' ? { stdout: err ? '' : it.output, stderr: err ? it.output : '', interrupted: false, isImage: false } : { type: 'update', filePath: `${s.cwd}/${it.file}` } });
        push(o, { tool_result: 1 });
      }
    } else if (it.k === 'interrupt') {
      push(base('user', ts, { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } }), { interrupt: 1 });
    } else if (it.k === 'raw') {
      switch (it.kind) {
        case 'attachment':
          push({ parentUuid: parent, isSidechain: false, attachment: { type: 'todo', content: [], itemCount: 0 }, type: 'attachment', uuid: uuid(), timestamp: ts, cwd: s.cwd, sessionId: s.id, version: '2.0.41' });
          break;
        case 'queue':
          push({ type: 'queue-operation', operation: 'enqueue', timestamp: ts, sessionId: s.id, content: 'don\'t forget the mobile breakpoint' });
          break;
        case 'snapshot':
          push({ type: 'file-history-snapshot', messageId: uuid(), snapshot: { trackedFileBackups: {}, timestamp: ts }, isSnapshotUpdate: false });
          break;
        case 'system':
          push(base('system', ts, { subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info' }));
          break;
        case 'summary':
          push({ type: 'summary', summary: 'Dashboard skeleton loaders', leafUuid: uuid() });
          break;
        case 'command':
          push(base('user', ts, { message: { role: 'user', content: it.text } }));
          break;
        case 'caveat':
          push(base('user', ts, { isMeta: true, message: { role: 'user', content: 'Caveat: The messages below were generated by the user while running local commands. DO NOT respond to these messages or otherwise consider them in your response unless the user explicitly asks you to.' } }));
          break;
        case 'reminder':
          push(base('user', ts, { message: { role: 'user', content: '<system-reminder>\nNever create documentation files unless explicitly requested. Don\'t use emojis.\n</system-reminder>' } }));
          break;
        case 'userWithReminder': {
          const o = base('user', ts, { message: { role: 'user', content: [{ type: 'text', text: `${it.text}\n${it.reminder}` }] } });
          push(o, { user: 1 });
          break;
        }
        case 'imageUser': {
          const o = base('user', ts, { message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' } }, { type: 'text', text: it.text }] } });
          push(o, { user: 1 });
          break;
        }
        case 'sidechain':
          push({ ...base('user', ts, { message: { role: 'user', content: it.text } }), isSidechain: true });
          break;
        case 'sidechainAssistant':
          push({ ...base('assistant', ts, { message: { id: msgId(), role: 'assistant', content: [{ type: 'text', text: it.text }] } }), isSidechain: true });
          break;
        case 'continued':
        case 'continuedSummary':
          push(base('user', ts, { isCompactSummary: true, message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context. The conversation is summarized below:\nThe user asked to stop adding comments and never commit without asking.' } }));
          break;
        case 'corrupt':
          push(it.text, {}, 1);
          break;
        default: throw new Error(`unknown raw ${it.kind}`);
      }
    }
  }
  return recs;
}

const claudeRecs = new Map();
for (const s of sessions.filter((x) => x.agent === 'claude')) {
  const file = `claude/projects/${escapeDir(s.cwd)}/${s.id}.jsonl`;
  let recs = claudeRecords(s, file);
  if (s.resumeFrom) {
    const src = claudeRecs.get(s.resumeFrom.code);
    const copied = src.recs.slice(0, s.resumeLines);
    // the copied block must hold the original's 3 planted A messages
    const copiedA = manifest.filter((m) => m.sessionId === s.resumeFrom.id && m.cluster === 'A' && copied.some((r) => r.line.includes(m.uid)));
    if (copiedA.length !== 3) throw new Error(`resume copy holds ${copiedA.length} planted A messages, want 3`);
    if (!copiedA.length || !copied.every((r) => !r.skipped)) throw new Error('bad resume copy');
    recs = [...copied, ...recs];
  }
  claudeRecs.set(s.code, { recs, file });
  write(path.join(OUT, file), recs.map((r) => r.line).join('\n') + '\n');
  const k = kinds0();
  let skipped = 0;
  for (const r of recs) { for (const [kk, n] of Object.entries(r.ev)) k[kk] += n; skipped += r.skipped; }
  files[file] = { agent: 'claude', code: s.code, sessionId: s.id, project: s.cwd, lines: recs.length, events: Object.values(k).reduce((a, b) => a + b, 0), kinds: k, skipped, ...(s.resumeFrom ? { resumedFrom: claudeRecs.get(s.resumeFrom.code).file, duplicatedLines: s.resumeLines } : {}) };
}

// ----- Codex -----
for (const s of sessions.filter((x) => x.agent === 'codex')) {
  const d = new Date(s.items[0].ts);
  const stamp = s.items[0].ts.slice(0, 19).replace(/:/g, '-');
  const file = `codex/sessions/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/rollout-${stamp}-${s.id}.jsonl`;
  const lines = [];
  const k = kinds0();
  const L = (ts, type, payload) => lines.push(JSON.stringify({ timestamp: ts, type, payload }));
  const t0 = new Date(Date.parse(s.items[0].ts) - 5000).toISOString();
  L(t0, 'session_meta', { id: s.id, timestamp: t0, cwd: s.cwd, originator: 'codex_cli_rs', cli_version: s.newShell ? '0.63.0' : '0.46.0', instructions: null, source: 'cli', model_provider: 'openai' });
  if (s.code === 'X01') L(t0, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_instructions>\n\nAlways run the linter. Never skip tests.\n\n</user_instructions>' }] });
  L(t0, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<environment_context>\n  <cwd>${s.cwd}</cwd>\n  <approval_policy>on-request</approval_policy>\n  <sandbox_mode>workspace-write</sandbox_mode>\n  <network_access>restricted</network_access>\n  <shell>bash</shell>\n</environment_context>` }] });
  let n = 0;
  for (const it of s.items) {
    const ts = it.ts;
    if (it.k === 'user') {
      L(ts, 'turn_context', { cwd: s.cwd, approval_policy: 'on-request', sandbox_policy: { mode: 'workspace-write' }, model: 'gpt-5-codex', summary: 'auto' });
      L(ts, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: it.text }] });
      L(ts, 'event_msg', { type: 'user_message', message: it.text, images: [] });
      k.user++;
      if (it.tag) plantRec(s, file, codexUid(ts, 'user', it.text), ts, it.tag, it.text);
    } else if (it.k === 'assistant') {
      L(ts, 'event_msg', { type: 'agent_message', message: it.text });
      L(ts, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: it.text }] });
      k.assistant++;
    } else if (it.k === 'bash' || it.k === 'tool') {
      const callId = `call_${hex(24)}`;
      if (n++ % 2 === 0) L(ts, 'response_item', { type: 'reasoning', summary: [{ type: 'summary_text', text: '**Running the command**' }], encrypted_content: 'gAAAAA' + hex(40) });
      if (it.k === 'tool') {
        L(ts, 'response_item', { type: 'custom_tool_call', status: 'completed', call_id: callId, name: 'apply_patch', input: `*** Begin Patch\n*** Update File: ${it.file}\n@@\n-…\n+…\n*** End Patch` });
        k.tool_use++;
        L(new Date(Date.parse(ts) + 800).toISOString(), 'response_item', { type: 'custom_tool_call_output', call_id: callId, output: JSON.stringify({ output: it.output, metadata: { exit_code: 0, duration_seconds: 0.1 } }) });
        k.tool_result++;
        continue;
      }
      const args = s.newShell ? { command: it.command, workdir: s.cwd, timeout_ms: 120000 } : { command: ['bash', '-lc', it.command], workdir: s.cwd, timeout_ms: 120000 };
      L(ts, 'response_item', { type: 'function_call', name: s.newShell ? 'shell_command' : 'shell', arguments: JSON.stringify(args), call_id: callId });
      k.tool_use++;
      if (it.tag) plantRec(s, file, codexUid(ts, 'tool_use', callId + '|'), ts, it.tag, it.command);
      const rts = new Date(Date.parse(ts) + int(500, 6000)).toISOString();
      if (it.interrupted) {
        L(rts, 'event_msg', { type: 'turn_aborted', reason: 'interrupted' });
        k.interrupt++;
        continue;
      }
      const out = s.newShell
        ? `Exit code: ${it.exit}\nWall time: ${(int(1, 90) / 10).toFixed(1)} seconds\nOutput:\n${it.output}\n`
        : JSON.stringify({ output: it.output + (it.output ? '\n' : ''), metadata: { exit_code: it.exit, duration_seconds: int(1, 90) / 10 } });
      L(rts, 'response_item', { type: 'function_call_output', call_id: callId, output: out });
      L(rts, 'event_msg', { type: 'token_count', info: null, rate_limits: { primary: { used_percent: int(1, 40) } } });
      k.tool_result++;
    } else if (it.k === 'interrupt') {
      L(ts, 'event_msg', { type: 'turn_aborted', reason: 'interrupted' });
      k.interrupt++;
    }
  }
  // the interrupted X01 command is followed by a planted message tagged 'interrupt'
  write(path.join(OUT, file), lines.join('\n') + '\n');
  files[file] = { agent: 'codex', code: s.code, sessionId: s.id, project: s.cwd, lines: lines.length, events: Object.values(k).reduce((a, b) => a + b, 0), kinds: k, skipped: 0 };
}

// ----- Gemini -----
const geminiLogs = new Map();
for (const s of sessions.filter((x) => x.agent === 'gemini')) {
  const hash = sha256(s.cwd);
  const stamp = s.items[0].ts.slice(0, 16).replace(/:/g, '-');
  const file = `gemini/tmp/${hash}/chats/session-${stamp}-${s.id.slice(0, 8)}.json`;
  const messages = [];
  const k = kinds0();
  let mi = 0;
  const mid = () => `m${String(++mi).padStart(3, '0')}-${hex(6)}`;
  let alt = 0;
  for (const it of s.items) {
    const ts = it.ts;
    if (it.k === 'user') {
      const id = mid();
      messages.push({ id, timestamp: ts, type: 'user', content: alt++ % 2 ? [{ text: it.text }] : it.text });
      k.user++;
      if (it.tag) plantRec(s, file, `gemini:${s.id}:${id}`, ts, it.tag, it.text);
      if (!geminiLogs.has(hash)) geminiLogs.set(hash, []);
      geminiLogs.get(hash).push({ sessionId: s.id, messageId: geminiLogs.get(hash).length, type: 'user', message: it.text, timestamp: ts });
    } else if (it.k === 'assistant') {
      messages.push({ id: mid(), timestamp: ts, type: 'gemini', content: it.text, thoughts: [], tokens: { input: int(900, 9000), output: int(20, 300), cached: 0, thoughts: int(0, 200), tool: 0, total: 0 }, model: 'gemini-2.5-pro' });
      k.assistant++;
    } else if (it.k === 'bash' || it.k === 'tool') {
      const id = mid();
      const isShell = it.k === 'bash';
      const name = isShell ? 'run_shell_command' : it.name;
      const callId = `${name}-${Date.parse(ts)}-${hex(8)}`;
      const ok = !isShell || it.exit === 0;
      const output = isShell
        ? `Command: ${it.command}\nDirectory: (root)\nOutput: ${it.output || '(empty)'}\nError: (none)\nExit Code: ${it.exit}\nSignal: (none)\nBackground PIDs: (none)\nProcess Group PGID: ${int(1000, 99999)}`
        : it.output;
      messages.push({
        id, timestamp: ts, type: 'gemini', content: '', thoughts: [], model: 'gemini-2.5-pro',
        toolCalls: [{ id: callId, name, args: isShell ? { command: it.command, description: 'Run command' } : { file_path: `${s.cwd}/${it.file}` }, result: [{ functionResponse: { id: callId, name, response: { output } } }], status: ok ? 'success' : 'error', timestamp: ts, resultDisplay: isShell ? (it.output || '') : it.output, displayName: isShell ? 'Shell' : 'Edit', renderOutputAsMarkdown: !isShell }],
      });
      k.tool_use++; k.tool_result++;
      if (it.tag) plantRec(s, file, `gemini:${s.id}:${id}:tu0`, ts, it.tag, it.command);
    }
    if (it === s.items[0]) messages.push({ id: mid(), timestamp: ts, type: 'info', content: 'Loaded cached credentials.' });
  }
  const data = { sessionId: s.id, projectHash: hash, startTime: s.items[0].ts, lastUpdated: s.items[s.items.length - 1].ts, messages };
  write(path.join(OUT, file), JSON.stringify(data, null, 2) + '\n');
  files[file] = { agent: 'gemini', code: s.code, sessionId: s.id, project: s.cwd, events: Object.values(k).reduce((a, b) => a + b, 0), kinds: k, skipped: 0 };
}
// logs.json duplicates the chat prompts for one project (parser must prefer chats)
{
  const hash = sha256(PROJECTS.shopfront);
  write(path.join(OUT, `gemini/tmp/${hash}/logs.json`), JSON.stringify(geminiLogs.get(hash), null, 2) + '\n');
}

// ----- project rule file stand-in -----
write(path.join(OUT, 'projects/acme-web/CLAUDE.md'), `# acme-web

Customer dashboard for Acme. React 19 + Vite + TanStack Query.

## Conventions
- Components live in \`src/components\`, one component per file.
- Server state goes through TanStack Query hooks in \`src/api\`. No fetch calls in components.
- No \`any\` in TypeScript. Use \`unknown\` and narrow it.
- Tailwind utility classes only; no CSS modules.
`);

// ---------- expected ----------
const TARGET = {
  A: { rule: 'Use `pnpm`, not `npm`.', prefer: 'pnpm', avoid: 'npm', count: 23, sessions: 9, projects: 4, scope: 'global', tolerance: 0, agents: { claude: 15, codex: 5, gemini: 3 } },
  B: { rule: 'Use `python3`, not `python`.', prefer: 'python3', avoid: 'python', count: 11, sessions: 6, projects: 1, scope: 'project', tolerance: 0 },
  C: { rule: 'Never add comments unless asked.', count: 9, sessions: 6, projects: 4, scope: 'global', tolerance: 1 },
  D: { rule: 'Never commit without asking first.', count: 7, sessions: 5, projects: 2, scope: 'project', tolerance: 1 },
  E: { rule: 'Use `vitest`, not `jest`.', prefer: 'vitest', avoid: 'jest', count: 6, sessions: 4, projects: 1, scope: 'project', tolerance: 0 },
  F: { rule: 'Never create extra markdown or summary files.', count: 5, sessions: 4, projects: 3, scope: 'global', tolerance: 1 },
  G: { rule: 'Never force push.', count: 4, sessions: 4, projects: 2, scope: 'project', tolerance: 0 },
  H: { rule: 'Never start the dev server; it is already running.', count: 4, sessions: 3, projects: 1, scope: 'project', tolerance: 1 },
  I: { rule: 'Never use `any` in TypeScript.', count: 3, sessions: 3, projects: 1, scope: 'project', tolerance: 0, covered: true },
};
const clusters = {};
const base = (p) => path.basename(p);
for (const [id, t] of Object.entries(TARGET)) {
  const ms = manifest.filter((m) => m.cluster === id);
  const sessIds = new Set(ms.map((m) => m.sessionId));
  const projs = [...new Set(ms.map((m) => m.project))].sort();
  const agents = { claude: 0, codex: 0, gemini: 0 };
  const types = {};
  for (const m of ms) { agents[m.agent]++; types[m.type] = (types[m.type] || 0) + 1; }
  const tss = ms.map((m) => m.ts).sort();
  if (ms.length !== t.count) throw new Error(`cluster ${id}: planted ${ms.length}, want ${t.count}`);
  if (sessIds.size !== t.sessions) throw new Error(`cluster ${id}: ${sessIds.size} sessions, want ${t.sessions}`);
  if (projs.length !== t.projects) throw new Error(`cluster ${id}: ${projs.length} projects, want ${t.projects}`);
  if (t.agents && JSON.stringify(t.agents) !== JSON.stringify(agents)) throw new Error(`cluster ${id}: agents ${JSON.stringify(agents)}`);
  clusters[id] = {
    rule: t.rule, ...(t.prefer ? { prefer: t.prefer, avoid: t.avoid } : {}),
    count: t.count, sessions: t.sessions, projects: projs.map(base), scope: t.scope,
    agents, types, firstSeen: tss[0], lastSeen: tss[tss.length - 1], covered: !!t.covered, tolerance: t.tolerance,
  };
}
const A = manifest.filter((m) => m.cluster === 'A');
if (A.filter((m) => m.type === 'cmd_failure').length !== 3 || A.filter((m) => m.type === 'context').length !== 4) throw new Error('A mix wrong');
if (manifest.filter((m) => m.cluster === 'B' && m.type === 'cmd_failure').length !== 8) throw new Error('B mix wrong');
if (manifest.filter((m) => m.cluster === 'D' && m.type === 'interrupt').length !== 2) throw new Error('D mix wrong');
if (manifest.filter((m) => m.cluster === 'G' && m.type !== 'rejection').length) throw new Error('G mix wrong');
for (const id of Object.keys(TARGET)) {
  const texts = manifest.filter((m) => m.cluster === id && m.type !== 'cmd_failure').map((m) => m.text);
  if (new Set(texts).size !== texts.length) throw new Error(`cluster ${id} repeats a phrasing`);
}
const uids = new Set(manifest.map((m) => m.uid));
if (uids.size !== manifest.length) throw new Error('duplicate manifest uid');

const agentCount = { claude: 0, codex: 0, gemini: 0 };
for (const s of sessions) agentCount[s.agent]++;
const allTs = sessions.flatMap((s) => s.items.map((i) => i.ts)).sort();
const expected = {
  schema: 1,
  now: NOW,
  since: '90d',
  range: { first: allTs[0], last: allTs[allTs.length - 1] },
  totals: {
    sessions: sessions.length,
    agents: agentCount,
    projects: Object.keys(PROJECTS).length,
    planted: manifest.filter((m) => m.cluster !== 'noise').length,
    noise: manifest.filter((m) => m.cluster === 'noise').length,
    skippedLines: Object.values(files).reduce((a, f) => a + f.skipped, 0),
    clusters: Object.keys(TARGET).length,
  },
  projectDirs: { '/home/dev/code/acme-web': 'projects/acme-web' },
  notes: [
    'Counts are signals after uid dedupe. The resumed Claude session repeats the first 40 lines of an earlier one (3 planted A messages) with the same uuids.',
    'cmd_failure plants are keyed by the failing tool_use uid; rejection plants by the rejection event uid.',
    'Clusters with tolerance 1 (C, D, F, H) may be off by one; the rest must match exactly. I must be covered by projects/acme-web/CLAUDE.md.',
    'noise entries: near-miss, one-off (below threshold), conflict ("use npm, not pnpm" in infra-scripts, must not merge into A), stacktrace. Fake secrets (sk-test-FAKE…, ghp_FAKE…, dev@example.com, /home/dev/) sit inside planted A, B and F quotes so redaction is exercised.',
  ],
  clusters,
  files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))),
};
if (expected.totals.sessions !== 32 || agentCount.claude !== 20 || agentCount.codex !== 8 || agentCount.gemini !== 4) throw new Error('session totals wrong');
if (expected.totals.skippedLines !== 3) throw new Error('want 3 corrupt lines');

manifest.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.uid < b.uid ? -1 : 1));
write(path.join(OUT, 'manifest.json'), JSON.stringify({ schema: 1, note: 'Every planted user message / failing command / rejection. cluster = A..I or "noise".', entries: manifest }, null, 2) + '\n');
write(path.join(OUT, 'expected.json'), JSON.stringify(expected, null, 2) + '\n');
console.log(`wrote ${Object.keys(files).length} session files, ${manifest.length} manifest entries to ${path.relative(process.cwd(), OUT) || '.'}`);
