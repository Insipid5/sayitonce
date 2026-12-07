// Turn a cluster into a one-line rule.
import { CONFIG } from '../cluster/config.js';
import { cleanText, stripFillers } from '../cluster/normalize.js';
import { VERB_BASE, isCommandEntity, familyOf, STANDING, LIMIT, IMPERATIVE, STANDING_FILLER } from '../detect/lexicon.js';

const TRIM_TAIL = /\s*(?:,|;|\s-\s|\s—\s|\bbecause\b|\bsince\b|\bas\b(?= (?:it|that|this|we|i)\b)|\bit is already\b|\bthat is\b|\bthe\b(?= user\b)).*$/i;

/**
 * Base form of a gerund from the known-verb table only. Returns null for a gerund
 * that is not in the table (the caller keeps the user's own word), and the word
 * itself (lower-cased) when it is not a gerund.
 */
const NOT_GERUND = new Set('string strings spring nothing anything something everything thing things during morning evening ceiling sibling wedding pudding'.split(' '));
function baseVerb(w) {
  const l = String(w || '').toLowerCase();
  if (VERB_BASE[l]) return VERB_BASE[l];
  if (/^[a-z]{3,}ing$/.test(l) && !NOT_GERUND.has(l)) return null;
  return l;
}

// "everything", "every change", "all files": "Never add comments to everything" reads as an absolute; "Do not" reads right.
const QUANTIFIED = /\b(?:everything|every|all|each)\b/i;

function tidy(s) {
  return s.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').replace(/[\s.!?,;:]+$/, '').trim();
}

function capitalise(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

function clip(s, max = CONFIG.RULE_MAX_CHARS) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:]+$/, '')}…`;
}

// Restore a few proper names in generated rules. Only all-lowercase words outside
// backticks are touched; everything else keeps the user's own casing.
const PROPER = { typescript: 'TypeScript', javascript: 'JavaScript', github: 'GitHub', claude: 'Claude', pr: 'PR', prs: 'PRs', readme: 'README', api: 'API', json: 'JSON', css: 'CSS', html: 'HTML', sql: 'SQL', ci: 'CI', i: 'I' };
function properCase(s) {
  return s.split(/(`[^`]*`)/).map((part) => (part.startsWith('`') ? part : part.replace(/(?<![\w./\\-])[a-z]+(?![\w./\\-])/g, (w) => PROPER[w] || w))).join('');
}

function backtickEntities(s, ents) {
  let out = s;
  for (const e of ents) {
    if (!e) continue;
    const re = new RegExp(`(?<![\\w\`-])${e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w\`-])`, 'gi');
    out = out.replace(re, `\`${e}\``);
  }
  return out;
}

/** Strip the conversational wrapper from a quote, keep the instruction (original casing). */
export function coreInstruction(quote) {
  let t = cleanText(quote, { keepCase: true });
  t = stripFillers(t, { keepStop: true });
  t = t.replace(/^(?:(?:i|we) (?:want|need) you to|can you|could you|would you|you should|you must|please)\s+/i, '');
  t = t.replace(/^(?:seriously|again|for the (?:last|nth|\d+\w*) time)[\s,]*/i, '');
  return t;
}

function subcommandsOf(cluster, prog) {
  const subs = new Set();
  for (const s of cluster.signals) {
    const cmds = [s.prev && s.prev.command, s.type === 'cmd_failure' ? s.quote : null].filter(Boolean);
    for (const c of cmds) {
      for (const seg of String(c).split(/&&|\|\||;|\|/)) {
        const w = seg.trim().split(/\s+/);
        let i = 0;
        while (i < w.length && (/^[A-Za-z_]\w*=/.test(w[i]) || w[i] === 'sudo')) i++;
        if (w[i] === prog && w[i + 1] && /^[a-z][a-z-]*$/.test(w[i + 1])) subs.add(w[i + 1]);
      }
    }
  }
  return [...subs].sort();
}

/**
 * Returns {rule, template, kind}. `opts.redact` is applied to the quote before
 * any rule text is built, so nothing masked in a quote can reappear in a rule.
 */
export function ruleFor(cluster, opts = {}) {
  const { prefer, avoid } = cluster;
  const sigs = cluster.signals;
  const explicit = sigs.filter((s) => s.type !== 'cmd_failure');
  if (prefer && avoid) {
    let rule = `Use \`${prefer}\`, not \`${avoid}\`.`;
    if (isCommandEntity(avoid) && familyOf(avoid) === 'pkg') {
      const subs = subcommandsOf(cluster, avoid);
      if (subs.length && subs.length <= 3) rule = `Use \`${prefer}\`, not \`${avoid}\` (${subs.join(', ')}).`;
    }
    if (!explicit.length) {
      const err = sigs.find((s) => s.errSig)?.errSig;
      rule = `Run \`${prefer}\` instead of \`${avoid}\`; \`${avoid}\` fails here${err ? ` (${err})` : ''}.`;
      return { rule, template: 'cmd_fix', kind: 'command' };
    }
    return { rule, template: 'swap', kind: 'swap' };
  }
  if (!explicit.length) {
    const s = sigs[0];
    return { rule: `\`${s.cmdSig}\` keeps failing here (${s.errSig}).`, template: 'cmd_unfixed', kind: 'command', unfixed: true };
  }
  const med = cluster.medoid && cluster.medoid.type !== 'cmd_failure' ? cluster.medoid : explicit[0];
  const ents = [prefer, avoid].filter(Boolean);
  const quote = opts.redact ? opts.redact(med.quote) : String(med.quote || '');
  const core = coreInstruction(quote);
  const base = { core };
  let m = /^(?:do not|never|not to|stop|quit|no more)\s+(.+)$/i.exec(core) || /^(?:you )?(?:should not|must not|can not|do not need to)\s+(.+)$/i.exec(core);
  const av = /^avoid\s+(.+)$/i.exec(core);
  if (av) {
    const rest = tidy(av[1].replace(TRIM_TAIL, ''));
    if (rest) return { ...base, rule: clip(`Avoid ${properCase(backtickEntities(rest, ents))}.`), template: 'never', kind: 'never' };
  }
  if (m) {
    let rest = m[1].replace(TRIM_TAIL, '').replace(STANDING_FILLER, '');
    // "don't forget to X" is a positive rule
    const fg = /^(?:ever\s+)?forget\s+to\s+(.+)$/i.exec(rest);
    if (fg) {
      const r2 = tidy(fg[1]);
      if (r2.split(' ').length >= 2) return { ...base, rule: clip(`Always ${properCase(backtickEntities(r2, ents))}.`), template: 'always', kind: 'always' };
    }
    const words = rest.split(' ');
    if (words[0].toLowerCase() === 'ever') words.shift();
    const bv = baseVerb(words[0]);
    // unknown gerund: keep the user's word ("Stop pasting …") rather than guess a stem
    const lead = bv === null ? 'Stop' : QUANTIFIED.test(words.slice(1).join(' ')) ? 'Do not' : 'Never';
    if (bv !== null) words[0] = bv;
    else words[0] = words[0].toLowerCase();
    rest = tidy(words.join(' '));
    if (rest.split(' ').length >= 2 || ents.length) {
      return { ...base, rule: clip(`${lead} ${properCase(backtickEntities(rest, ents))}.`), template: 'never', kind: 'never' };
    }
  }
  m = /^(?:always|make sure (?:to|you)|remember to|you (?:need|have) to)\s+(.+)$/i.exec(core);
  if (m) {
    const words = tidy(m[1].replace(TRIM_TAIL, '')).split(' ');
    if (/^[A-Z][a-z]+$/.test(words[0])) words[0] = words[0].toLowerCase();
    const rest = words.join(' ');
    if (words.length >= 2) return { ...base, rule: clip(`Always ${properCase(backtickEntities(rest, ents))}.`), template: 'always', kind: 'always' };
  }
  // positive standing preference: "keep lines under 100 characters", "use British spelling from now on"
  if (IMPERATIVE.test(core) && (STANDING.test(core) || LIMIT.test(core)) && !QUESTION.test(core)) {
    const words = tidy(core.replace(STANDING_FILLER, '').replace(/^[\s,]*(?:please\s+)?/i, '').replace(TRIM_TAIL, '').replace(/\balways\s+/i, '')).split(' ');
    if (/^[A-Z][a-z]+$/.test(words[0])) words[0] = words[0].toLowerCase();
    if (words.length >= 3) return { ...base, rule: clip(`Always ${properCase(backtickEntities(words.join(' '), ents))}.`), template: 'always', kind: 'always' };
  }
  if (avoid && !prefer) {
    return { ...base, rule: `Never use \`${avoid}\`.`, template: 'never', kind: 'never' };
  }
  if (prefer && !avoid) {
    return { ...base, rule: `Use \`${prefer}\`.`, template: 'always', kind: 'always' };
  }
  let fb = tidy(core.replace(/\s*\b(?:because|since)\b.*$/i, ''));
  if (!fb) fb = tidy(quote);
  return { ...base, rule: clip(`${capitalise(properCase(backtickEntities(fb, ents)))}.`), template: 'fallback', kind: 'freeform' };
}

// ---- rule-quality gate ----
// A rule goes into CLAUDE.md only if it reads as a standing instruction. Clusters that
// fail stay in the report as "one-off fixes, not rules" and are never applied.
const BAD_START = new Set(`the a an this that these those it its my your our their his her them to with in on at for of from by and or but
if when then is are was were be been am i you we they he she there here some any all no not so just also very what which who why how`.split(/\s+/));
const BAD_END = new Set('the a an to with for of in on at by from and or but that this your my our their its is are was were be if when than as into onto'.split(' '));
const VAGUE = new Set('do that this it again anymore ever so them those these thing things stuff like there here me you anything something nothing else other'.split(' '));
const QUESTION = /^(?:why|what|how|where|when|who|which|did you|do you|are you|is it|is that|is this|was it|can we|should we|should i|could we|have you|does it|does this)\b/i;
const UNIT = /^\s*(?:characters?|chars?|lines?|columns?|cols?|spaces?|words?|%|percent|ms|milliseconds?|seconds?|secs?|minutes?|mins?|px|kb|mb|items?|levels?|params?|parameters?|arguments?|args?)\b/i;
const POINTER_WORDS = 'one|ones|file|files|function|test|tests|line|lines|change|changes|pr|branch|commit|thing|method|class|component|folder|directory|step|part|bit|version';
// "that file", "the other file", "this PR", "in the same function"
const POINTER_NOUN = new RegExp(`\\b(?:that|this|these|those|the other|the same|the wrong)\\s+(?:${POINTER_WORDS})\\b`, 'i');
// object is only "the file" / "that" / "it": "delete the file", "use that one", "run it"
const POINTER_OBJ = new RegExp(`^\\S+\\s+(?:it|them|that|this|those|these|one|here|now|(?:that|this|these|those)\\s+(?:${POINTER_WORDS})|the\\s+(?:one|file|thing|change|pr))(?:\\s+(?:again|here|now|yet|either|anymore|please|today|by hand|until|before|without|unless)\\b.*)?$`, 'i');
const POINTER_TAIL = /\s(?:it|that|this|them)$/i;
const VERSIONED = /\b(?:node|python|java|go|ruby|php|es|ecmascript|port|version|v|ruby|rust|ubuntu|debian|java|jdk|react|vue|angular|next|php|swift|kotlin|scala|perl|lua|dotnet|net|ios|android|api)\s*$/i;

/** Returns {ok: true} or {ok: false, reason}. */
export function ruleQuality(r, cluster = {}) {
  if (r.kind === 'swap' || r.kind === 'command') return { ok: true };
  if (r.kind === 'freeform') return { ok: false, reason: 'does not read as a standing instruction' };
  if (r.core && QUESTION.test(r.core)) return { ok: false, reason: 'is a question' };
  const ents = [cluster.prefer, cluster.avoid].filter(Boolean);
  const lead = (/^(?:Never|Always|Avoid|Do not|Stop)\b/.exec(r.rule) || [''])[0];
  const body = String(r.rule).slice(lead.length).trim().replace(/[.…]+$/, '');
  const plain = body.replace(/`[^`]*`/g, ' X ').replace(/\s+/g, ' ').trim();
  const words = plain.split(' ').filter(Boolean).map((w) => w.toLowerCase().replace(/[^\w'<>~-]/g, ''));
  if (!words.length) return { ok: false, reason: 'is a fragment' };
  if (!/^Avoid /.test(r.rule) && BAD_START.has(words[0])) return { ok: false, reason: 'is a fragment' };
  const content = words.filter((w) => w && !VAGUE.has(w));
  if (content.length < 2 && !ents.length) return { ok: false, reason: 'is too vague' };
  if (BAD_END.has(words[words.length - 1])) return { ok: false, reason: 'is a fragment' };
  // specific numbers / ids: "42 not 40", "#123", "line 88", hashes, uuids
  for (const mm of plain.matchAll(/\b\d{2,}\b/g)) {
    if (VERSIONED.test(plain.slice(0, mm.index))) continue;
    if (UNIT.test(plain.slice(mm.index + mm[0].length))) continue; // "100 characters", "50 lines": a limit, not a value
    return { ok: false, reason: 'mentions a specific number' };
  }
  if (/#\d+|\b(?:line|row|issue|ticket|pr|order|id)\s*#?\d+\b|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-/i.test(plain)) {
    return { ok: false, reason: 'mentions a specific id' };
  }
  if (/<redacted|<email>/.test(plain)) return { ok: false, reason: 'contains a redacted value' };
  // addressed at the task in hand rather than at every future session
  // "Never tell me what you are going to do" is a standing preference; "just give me a list" is a task request
  const meTask = /\b(?:give|show|tell|send|get|bring) me\b/i.exec(plain);
  if ((meTask && !(/^(?:Never|Do not|Stop)$/.test(lead) && meTask.index === 0)) || /\bfor now\b|\bright now\b|\bthis time\b|\b(?:yet|anymore) for\b/i.test(plain)) return { ok: false, reason: 'is about the current task' };
  // points at something in that session: "that file", "this PR", "it yet", "until I confirm"
  if (POINTER_NOUN.test(plain) || POINTER_TAIL.test(plain) || POINTER_OBJ.test(plain) || /\byet\b|\buntil (?:i|we)\b/i.test(plain)) {
    return { ok: false, reason: 'points at something in that session' };
  }
  return { ok: true };
}


/** The short phrase used in the headline, e.g. "use pnpm, not npm". */
export function headlinePhrase(cluster) {
  if (cluster.prefer && cluster.avoid) return `use ${cluster.prefer}, not ${cluster.avoid}`;
  const r = cluster.rule.replace(/`/g, '').replace(/\s*\([^)]*\)\.?$/, '').replace(/\.$/, '');
  return r.charAt(0).toLowerCase() + r.slice(1);
}
