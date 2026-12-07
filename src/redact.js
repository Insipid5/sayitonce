// Redaction of secrets, emails and home paths. Applied to every quote and rule text.
//   redact(text, {home})              -> string (no truncation)
//   redactQuote(text, {home, max})    -> redact + truncate to `max` chars (default 160)
//   truncate(text, max)               -> string, ends with "…" when cut

const MASK = '<redacted>';

const RULES = [
  // PEM blocks
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '<redacted-key>'],
  [/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, '<redacted-key>'],
  // URL userinfo: scheme://user:pass@host
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, `$1${MASK}@`],
  // key = value / key: value (keep the key, mask the value)
  [/\b((?:[A-Za-z0-9_-]*_)?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["']?\s*[:=]\s*)(["']?)[^\s"',;]+\2/gi, `$1${MASK}`],
  // known token shapes
  [/\bsk-[A-Za-z0-9_-]{20,}/g, MASK],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, MASK],
  [/\bgithub_pat_\w{20,}/g, MASK],
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK],
  [/\bxox[baprs]-[\w-]{10,}/g, MASK],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, MASK],
  [/\b(Bearer\s+)\S{16,}/gi, `$1${MASK}`],
];

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
// Long opaque strings (api keys, hashes, base64 blobs). Paths with many "/" are left alone.
const LONG = /[A-Za-z0-9+/=_-]{40,}/g;

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function redact(text, opts = {}) {
  if (text == null) return '';
  let s = String(text);
  for (const [re, rep] of RULES) s = s.replace(re, rep);
  s = s.replace(EMAIL, (m) => (/^git@/i.test(m) ? m : '<email>'));
  // home directory first (exact), then any /Users/<name>/ or /home/<name>/
  const home = opts.home;
  if (home && home.length > 1 && home !== '/') {
    const h = home.replace(/[\\/]+$/, '');
    s = s.replace(new RegExp(escapeRe(h) + '(?=[\\\\/]|$|[^\\w.-])', 'g'), '~');
  }
  s = s.replace(/(?<![\w.~\/-])\/(?:Users|home)\/[^/\s"'`]+(\/|(?=[\s"'`)]|$))/g, (m, slash) => (slash ? '~/' : '~'));
  s = s.replace(/\b[A-Za-z]:\\Users\\[^\\\s"'`]+\\/g, '~\\');
  s = s.replace(LONG, (m) => {
    if ((m.match(/\//g) || []).length > 2) return m;
    if (!/[0-9]/.test(m) && !/[A-Z]/.test(m)) return m; // plain-words-with-dashes, keep
    return MASK;
  });
  return s;
}

export function truncate(text, max = 160) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 1)).replace(/\s+\S*$/, (m) => (m.length < 20 ? '' : m)) + '…';
}

export function redactQuote(text, opts = {}) {
  return truncate(redact(text, opts), opts.max ?? 160);
}

export default redact;
