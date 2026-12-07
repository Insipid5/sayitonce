// Entity families, stopwords, synonyms and the gerund -> base verb table.
// Everything here is plain data so detection stays deterministic.

export const FAMILIES = {
  pkg: ['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'bunx'],
  py: ['python', 'python3', 'pip', 'pip3', 'uv', 'poetry', 'pipenv', 'conda'],
  test: ['jest', 'vitest', 'mocha', 'pytest', 'unittest', 'playwright', 'cypress'],
  lint: ['eslint', 'biome', 'prettier', 'ruff', 'black', 'flake8'],
  build: ['make', 'just', 'turbo', 'nx', 'vite', 'webpack'],
  container: ['docker', 'podman', 'docker-compose', 'docker compose'],
  vcs: ['git push --force', '--force-with-lease', 'rebase', 'merge', 'main', 'master'],
  lang: ['typescript', 'javascript', 'ts', 'js'],
  quoting: ['single quotes', 'double quotes'],
  indent: ['tabs', 'spaces'],
};

// Families whose members are runnable programs (used for hooks and cmd fix inference).
export const COMMAND_FAMILIES = new Set(['pkg', 'py', 'test', 'lint', 'build', 'container']);

// Entities that are also ordinary English words; they only count when backticked or behind a strong verb.
export const AMBIGUOUS = new Set(['make', 'just', 'merge', 'main', 'master', 'rebase', 'black', 'uv', 'nx', 'ts', 'js', 'turbo', 'vite', 'bun', 'tabs', 'spaces', 'py']);

// Aliases that map onto a canonical member.
const ALIASES = {
  'force push': 'git push --force',
  'force-push': 'git push --force',
  'force pushing': 'git push --force',
  'force-pushing': 'git push --force',
  'push --force': 'git push --force',
  'git push -f': 'git push --force',
  'push -f': 'git push --force',
  'force-with-lease': '--force-with-lease',
  'single quote': 'single quotes',
  'double quote': 'double quotes',
  'docker-compose': 'docker-compose',
  'py': 'python',
  'tab': 'tabs',
};

const ENTITY_FAMILY = new Map();
for (const [fam, members] of Object.entries(FAMILIES)) for (const m of members) ENTITY_FAMILY.set(m, fam);
for (const [alias, canon] of Object.entries(ALIASES)) if (!ENTITY_FAMILY.has(alias)) ENTITY_FAMILY.set(alias, ENTITY_FAMILY.get(canon));

export function canonEntity(s) {
  if (!s) return null;
  let t = String(s).toLowerCase().trim().replace(/^[`'"]+|[`'".,;:!?)]+$/g, '').replace(/\s+/g, ' ');
  if (ALIASES[t]) t = ALIASES[t];
  return t;
}

export function familyOf(entity) {
  const c = canonEntity(entity);
  return c ? ENTITY_FAMILY.get(c) || null : null;
}

export function isEntity(s) {
  return familyOf(s) !== null;
}

export function isCommandEntity(s) {
  const f = familyOf(s);
  return !!f && COMMAND_FAMILIES.has(f);
}

// Multi-word entities first so the regex prefers the longest match.
const ENTITY_LIST = [...ENTITY_FAMILY.keys()].sort((a, b) => b.length - a.length);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const ENTITY_RE_SRC = ENTITY_LIST.map(esc).join('|');
const ENTITY_SCAN_RE = new RegExp(`(?<![\\w@./+-])(${ENTITY_RE_SRC})(?![\\w@/+-]|\\.\\w)`, 'gi');

/** All lexicon entities in a text, canonical, in order of appearance. */
export function findEntities(text) {
  const out = [];
  if (!text) return out;
  ENTITY_SCAN_RE.lastIndex = 0;
  let m;
  while ((m = ENTITY_SCAN_RE.exec(text))) out.push({ entity: canonEntity(m[1]), index: m.index, raw: m[1] });
  return out;
}

/** Does a shell command use this entity as a program (or for vcs entities, contain it)? */
export function commandUses(command, entity) {
  if (!command || !entity) return false;
  const e = canonEntity(entity);
  const fam = familyOf(e);
  const cmd = String(command).toLowerCase();
  if (fam === 'vcs') {
    if (e === 'git push --force') return /\bgit\s+push\b[^;&|]*\s(--force(?!-with-lease)|-f)\b/.test(cmd);
    return cmd.includes(e);
  }
  // Only count program position: start of a segment (after env assignments / sudo)
  for (const seg of cmd.split(/&&|\|\||;|\|/)) {
    const words = seg.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]) || words[i] === 'sudo' || words[i] === 'env')) i++;
    if (words[i] === e || (e.includes(' ') && words.slice(i).join(' ').startsWith(e))) return true;
  }
  return false;
}

// ~120 stopwords; the negation/ordering words we keep are excluded on purpose.
export const STOPWORDS = new Set(`a an the and or but if then else of to in on at by for with from into onto about as is are was were be been being am
i me my mine we us our ours you your yours he him his she her it its they them their this that these those there here
do does did doing done have has had having can could will would shall should may might must
so too very just really also even still yet please ok okay hey hi thanks thank pls plz
what which who whom whose when where why how all both each few more most other some such own same than
up down out off over under again further once also lol ugh ffs like said told say tell asked ask'd
one thing stuff things way get got gets getting let lets go going gone make made use's
anything something everything nothing anyone someone every here's there's that's it's what's let's
time times man dude bro yeah yes yep sure well right now actually literally seriously already`.split(/\s+/).filter(Boolean));
for (const keep of ['not', 'never', 'no', 'always', 'without', 'before', 'after', 'instead', 'only']) STOPWORDS.delete(keep);

export const SYNONYMS = {
  comments: 'comment', comment: 'comment', commenting: 'comment', commented: 'comment', docstring: 'comment', docstrings: 'comment', jsdoc: 'comment',
  md: 'doc', markdown: 'doc', readme: 'doc', readmes: 'doc', docs: 'doc', doc: 'doc', documentation: 'doc', summary: 'doc', summaries: 'doc',
  master: 'main',
  permission: 'ask', confirm: 'ask', confirmation: 'ask', approval: 'ask', asking: 'ask', ask: 'ask', approve: 'ask', check: 'ask', checking: 'ask',
  tests: 'test', spec: 'test', specs: 'test',
  commits: 'commit', committing: 'commit', committed: 'commit',
  stop: 'not', quit: 'not', never: 'not', no: 'not', avoid: 'not', without: 'not',
};

// Gerund / inflected -> base form, for "never adding X" -> "Never add X".
export const VERB_BASE = {
  adding: 'add', creating: 'create', running: 'run', committing: 'commit', pushing: 'push', writing: 'write',
  using: 'use', installing: 'install', deleting: 'delete', removing: 'remove', changing: 'change', editing: 'edit',
  modifying: 'modify', starting: 'start', stopping: 'stop', restarting: 'restart', making: 'make', putting: 'put',
  touching: 'touch', generating: 'generate', renaming: 'rename', moving: 'move', rewriting: 'rewrite', refactoring: 'refactor',
  formatting: 'format', reformatting: 'reformat', importing: 'import', exporting: 'export', mocking: 'mock', skipping: 'skip',
  disabling: 'disable', enabling: 'enable', merging: 'merge', rebasing: 'rebase', resetting: 'reset', force: 'force',
  forcing: 'force', upgrading: 'upgrade', downgrading: 'downgrade', updating: 'update', bumping: 'bump', publishing: 'publish',
  deploying: 'deploy', calling: 'call', asking: 'ask', guessing: 'guess', inventing: 'invent', hardcoding: 'hardcode',
  launching: 'launch', spinning: 'spin', opening: 'open', closing: 'close', leaving: 'leave', dumping: 'dump',
  printing: 'print', logging: 'log', wrapping: 'wrap', catching: 'catch', swallowing: 'swallow', ignoring: 'ignore',
  apologizing: 'apologize', apologising: 'apologise', summarizing: 'summarize', summarising: 'summarise', explaining: 'explain',
  checking: 'check', sprinkling: 'sprinkle', stuffing: 'stuff', littering: 'litter',
  // common e-drop and doubled-consonant verbs (no guessing outside this table)
  giving: 'give', taking: 'take', pasting: 'paste', saving: 'save', hiding: 'hide', storing: 'store',
  replacing: 'replace', including: 'include', assuming: 'assume', exposing: 'expose', caching: 'cache',
  pinging: 'ping', telling: 'tell', showing: 'show', sending: 'send', returning: 'return', testing: 'test',
  building: 'build', fetching: 'fetch', reading: 'read', loading: 'load', overwriting: 'overwrite',
  copying: 'copy', duplicating: 'duplicate', inlining: 'inline', nesting: 'nest', declaring: 'declare',
  defining: 'define', typing: 'type', casting: 'cast', converting: 'convert', translating: 'translate',
  describing: 'describe', narrating: 'narrate', repeating: 'repeat', announcing: 'announce', asserting: 'assert',
  emitting: 'emit', omitting: 'omit', submitting: 'submit', setting: 'set', getting: 'get', letting: 'let',
  cutting: 'cut', shipping: 'ship', dropping: 'drop', stripping: 'strip', wiping: 'wipe', truncating: 'truncate',
  breaking: 'break', choosing: 'choose', driving: 'drive', keeping: 'keep', doing: 'do', going: 'go', having: 'have',
  being: 'be', seeing: 'see', bypassing: 'bypass', squashing: 'squash', amending: 'amend',
  reverting: 'revert', stashing: 'stash', tagging: 'tag', pulling: 'pull', cloning: 'clone', downloading: 'download',
  uploading: 'upload', sharing: 'share', posting: 'post', emailing: 'email', messaging: 'message', pinning: 'pin',
  unpinning: 'unpin', vendoring: 'vendor', patching: 'patch', linting: 'lint', compiling: 'compile', bundling: 'bundle',
  minifying: 'minify', scaffolding: 'scaffold', stubbing: 'stub', faking: 'fake', simplifying: 'simplify',
  shortening: 'shorten', lengthening: 'lengthen', abbreviating: 'abbreviate', capitalizing: 'capitalize',
  hallucinating: 'hallucinate', pretending: 'pretend', claiming: 'claim', promising: 'promise', planning: 'plan',
  listing: 'list', quoting: 'quote', citing: 'cite', linking: 'link', retrying: 'retry', waiting: 'wait',
  sleeping: 'sleep', polling: 'poll', looping: 'loop', spawning: 'spawn', killing: 'kill', reinstalling: 'reinstall',
  uninstalling: 'uninstall', adjusting: 'adjust', tweaking: 'tweak', fixing: 'fix',
};

// Irregular stems for the light stemmer.
export const IRREGULAR = {
  ran: 'run', wrote: 'write', written: 'write', made: 'make', did: 'do', done: 'do', went: 'go', gone: 'go',
  began: 'begin', begun: 'begin', took: 'take', taken: 'take', gave: 'give', given: 'give', saw: 'see', seen: 'see',
  broke: 'break', broken: 'break', chose: 'choose', chosen: 'choose', kept: 'keep', left: 'leave', built: 'build',
  pushed: 'push', pushes: 'push', pushing: 'push', created: 'create', creating: 'create', creates: 'create',
  using: 'use', used: 'use', uses: 'use', adding: 'add', added: 'add', adds: 'add', running: 'run', runs: 'run',
  starting: 'start', started: 'start', writing: 'write', writes: 'write', files: 'file', changes: 'change', changing: 'change',
  making: 'make', makes: 'make', removing: 'remove', removed: 'remove', deleting: 'delete', deleted: 'delete',
  asks: 'ask', asked: 'ask', installing: 'install', installed: 'install', installs: 'install',
};

// Standing-instruction markers: the user is setting a rule for every future session, not fixing this one.
export const STANDING = /\b(?:every (?:single )?time|each time|every session|always|from now on|going forward|in (?:the )?future|whenever|in this (?:repo|repository|project|codebase|monorepo))\b/i;
// A limit with a unit: "under 100 characters", "at most 3 levels", "no more than 50 lines".
export const LIMIT = /\b(?:under|below|within|at most|no more than|max(?:imum)?(?: of)?|fewer than|less than|shorter than|<=?)\s*\d+\s*(?:characters?|chars?|lines?|columns?|cols?|words?|levels?|params?|parameters?|arguments?|args?|items?)\b/i;
// A sentence that starts with an imperative verb (positive instruction).
export const IMPERATIVE = /^(?:(?:from now on|going forward|in (?:the )?future|always)[,\s]+)?(?:please\s+)?(?:keep|use|write|put|add|run|limit|wrap|prefer|format|name|ask|check|include|leave|place|sort|follow|stick|default|indent|end|start|commit|test|lint|document|cap|split|break|show|tell|give|explain|reply|answer|respond|stay|let)\b/i;
// Phrases that mark a rule as standing but read badly inside the rule itself.
export const STANDING_FILLER = /\s*\b(?:every (?:single )?time|each time|from now on|going forward|in (?:the )?future)\b,?/gi;
