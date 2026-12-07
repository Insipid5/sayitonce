// Text normalisation and features for clustering.
import { STOPWORDS, SYNONYMS, IRREGULAR } from '../detect/lexicon.js';

const CONTRACTIONS = [
  [/\b(don'?t|dont)\b/g, 'do not'],
  [/\b(doesn'?t|doesnt)\b/g, 'does not'],
  [/\b(didn'?t|didnt)\b/g, 'did not'],
  [/\b(can'?t|cant)\b/g, 'can not'],
  [/\bcannot\b/g, 'can not'],
  [/\b(won'?t|wont)\b/g, 'will not'],
  [/\b(isn'?t|isnt)\b/g, 'is not'],
  [/\b(aren'?t|arent)\b/g, 'are not'],
  [/\b(wasn'?t|wasnt)\b/g, 'was not'],
  [/\b(shouldn'?t|shouldnt)\b/g, 'should not'],
  [/\b(wouldn'?t|wouldnt)\b/g, 'would not'],
  [/\b(haven'?t|havent)\b/g, 'have not'],
  [/\b(stop|quit)\s+it\b/g, '$1'],
  [/\bi'?m\b/g, 'i am'],
  [/\b(it|that|what|there)'s\b/g, '$1 is'],
  [/\byou'?re\b/g, 'you are'],
  [/\bwe'?re\b/g, 'we are'],
  [/\bi'?ve\b/g, 'i have'],
  [/\bi'?ll\b/g, 'i will'],
  [/\bi'?d\b/g, 'i would'],
  [/\blet'?s\b/g, 'let us'],
];

const FILLER_RE = /^(?:(?:no+(?! more\b)|nope|nah|stop(?!\s+\w+ing\b)|wait|again|please|pls|ffs|ugh|ok(?:ay)?|hey|dude|man|seriously|come on|jeez|omg|argh|sigh|i told you(?: to)?|i said|i already said|i already told you(?: to)?|like i said|as i said|how many times(?: do i have to (?:say|tell you)(?: this)?)?)\b[\s,.!:;-]*)/i;

/**
 * Lowercase, NFKC, expand contractions, replace URLs/paths.
 * With {keepCase: true} (used for rule text) the original casing, paths and
 * assignments are kept; only contractions and whitespace are normalised.
 */
export function cleanText(text, opts = {}) {
  let t = String(text || '').normalize('NFKC').replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"');
  if (!opts.keepCase) {
    t = t.toLowerCase();
    t = t.replace(/https?:\/\/\S+/g, ' <path> ');
    t = t.replace(/\b[\w.%+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ');
    t = t.replace(/\b[a-z_][a-z0-9_]*=\S+/g, ' ');
    t = t.replace(/(?:~|\.{1,2})?(?:\/[\w.@-]+){2,}\/?/g, ' <path> ');
  }
  for (const [re, rep] of CONTRACTIONS) t = t.replace(new RegExp(re.source, 'gi'), rep);
  return t.replace(/\s+/g, ' ').trim();
}

/** Strip leading fillers (repeatedly). Works on cleaned text. */
export function stripFillers(t, { keepStop = false } = {}) {
  let prev;
  let s = t.trim();
  do {
    prev = s;
    if (keepStop && /^(stop|quit)\s+\w+ing\b/i.test(s)) break;
    s = s.replace(FILLER_RE, '').trim();
  } while (s !== prev && s.length);
  return s;
}

export function stem(w) {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (SYNONYMS[w]) return SYNONYMS[w];
  let s = w;
  if (s.length > 5 && s.endsWith('ing')) {
    s = s.slice(0, -3);
    if (/(.)\1$/.test(s) && !/(ll|ss|zz)$/.test(s)) s = s.slice(0, -1);
  } else if (s.length > 4 && s.endsWith('ied')) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && s.endsWith('ed')) {
    s = s.slice(0, -2);
    if (/(.)\1$/.test(s) && !/(ll|ss|zz)$/.test(s)) s = s.slice(0, -1);
  } else if (s.length > 4 && s.endsWith('ies')) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && /(sh|ch|x|ss|zz)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (SYNONYMS[s]) return SYNONYMS[s];
  return s;
}

const TOKEN_RE = /[a-z0-9][a-z0-9+#._-]*/g;

export function tokenize(cleaned) {
  const out = [];
  for (const m of cleaned.matchAll(TOKEN_RE)) {
    let w = m[0].replace(/[._-]+$/, '');
    if (!w) continue;
    if (w.length > 24 || /\d{6,}/.test(w)) continue;
    if (/\.(md|mdx|markdown|txt|rst)$/.test(w)) { out.push('doc'); continue; }
    if (STOPWORDS.has(w)) continue;
    if (w.length < 2 && !/\d/.test(w)) continue;
    w = stem(w);
    if (STOPWORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

export function shingles(str, n = 4) {
  const s = ` ${str} `;
  const set = new Set();
  for (let i = 0; i + n <= s.length; i++) set.add(s.slice(i, i + n));
  return set;
}

/** Full feature extraction for one sentence. */
export function features(text) {
  const cleaned = cleanText(text);
  const core = stripFillers(cleaned);
  const toks = tokenize(core);
  const tokens = [...new Set(toks)];
  return { cleaned, core, tokens, shingles: shingles(toks.join(' ')) };
}
