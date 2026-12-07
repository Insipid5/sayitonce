// Turn a cluster into a one-line rule.
import { CONFIG } from '../cluster/config.js';
import { cleanText, stripFillers } from '../cluster/normalize.js';
import { VERB_BASE, isCommandEntity, familyOf } from '../detect/lexicon.js';

const TRIM_TAIL = /\s*(?:,|;|\s-\s|\s—\s|\bbecause\b|\bsince\b|\bas\b(?= (?:it|that|this|we|i)\b)|\bit is already\b|\bthat is\b|\bthe\b(?= user\b)).*$/;

function baseVerb(w) {
  return VERB_BASE[w] || w;
}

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

// Restore a few proper names in generated rules.
const PROPER = { typescript: 'TypeScript', javascript: 'JavaScript', github: 'GitHub', claude: 'Claude', pr: 'PR', prs: 'PRs', readme: 'README', api: 'API', json: 'JSON', css: 'CSS', html: 'HTML', sql: 'SQL', ci: 'CI', i: 'I' };
function properCase(s) {
  return s.replace(/\b[a-z]+\b/g, (w) => PROPER[w] || w).replace(/`([^`]*)`/g, (_, x) => `\`${x.toLowerCase()}\``);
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

/** Strip the conversational wrapper from a quote, keep the instruction. */
export function coreInstruction(quote) {
  let t = cleanText(quote).replace(/`/g, '`');
  t = stripFillers(t, { keepStop: true });
  t = t.replace(/^(?:(?:i|we) (?:want|need) you to|can you|could you|would you|you should|you must|please)\s+/, '');
  t = t.replace(/^(?:seriously|again|for the (?:last|nth|\d+\w*) time)[\s,]*/, '');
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
 * Returns {rule, template, kind}
 */
export function ruleFor(cluster) {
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
  const core = coreInstruction(med.quote);
  let m = /^(?:do not|never|not to|stop|quit|no more)\s+(.+)$/.exec(core) || /^(?:you )?(?:should not|must not|can not|do not need to)\s+(.+)$/.exec(core);
  const av = /^avoid\s+(.+)$/.exec(core);
  if (av) {
    const rest = tidy(av[1].replace(TRIM_TAIL, ''));
    if (rest) return { rule: clip(`Avoid ${properCase(backtickEntities(rest, ents))}.`), template: 'never', kind: 'never' };
  }
  if (m) {
    let rest = m[1].replace(TRIM_TAIL, '');
    const words = rest.split(' ');
    words[0] = baseVerb(words[0]);
    if (words[0] === 'ever') words.shift();
    rest = tidy(words.join(' '));
    if (rest.split(' ').length >= 2 || ents.length) {
      return { rule: clip(`Never ${properCase(backtickEntities(rest, ents))}.`), template: 'never', kind: 'never' };
    }
  }
  m = /^(?:always|make sure (?:to|you)|remember to|you (?:need|have) to)\s+(.+)$/.exec(core);
  if (m) {
    const rest = tidy(m[1].replace(TRIM_TAIL, ''));
    if (rest.split(' ').length >= 2) return { rule: clip(`Always ${properCase(backtickEntities(rest, ents))}.`), template: 'always', kind: 'always' };
  }
  if (avoid && !prefer) {
    return { rule: `Never use \`${avoid}\`.`, template: 'never', kind: 'never' };
  }
  if (prefer && !avoid) {
    return { rule: `Use \`${prefer}\`.`, template: 'always', kind: 'always' };
  }
  let fb = tidy(core.replace(/\s*\b(?:because|since)\b.*$/, ''));
  if (!fb) fb = tidy(med.quote);
  return { rule: clip(`${capitalise(properCase(backtickEntities(fb, ents)))}.`), template: 'fallback', kind: 'freeform' };
}

/** The short phrase used in the headline, e.g. "use pnpm, not npm". */
export function headlinePhrase(cluster) {
  if (cluster.prefer && cluster.avoid) return `use ${cluster.prefer}, not ${cluster.avoid}`;
  const r = cluster.rule.replace(/`/g, '').replace(/\s*\([^)]*\)\.?$/, '').replace(/\.$/, '');
  return r.charAt(0).toLowerCase() + r.slice(1);
}
