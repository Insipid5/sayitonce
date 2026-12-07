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
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g, MASK],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, MASK],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\bnpm_[A-Za-z0-9]{30,}/g, MASK],
  [/\bhttps?:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/gi, MASK],
  [/\bhttps?:\/\/(?:discord(?:app)?\.com)\/api\/webhooks\/[A-Za-z0-9/_-]+/gi, MASK],
  // prose form: "the password hunter2", "password is hunter2"
  [/\b((?:password|passwd|passphrase)\s+(?:is\s+|was\s+)?)(?![<(])[^\s"',;]+/gi, `$1${MASK}`],
];

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
// Long opaque strings (api keys, hashes, base64 blobs): 40+ chars, or 32+ when mixed case with digits. Paths with many "/" are left alone.
const LONG = /[A-Za-z0-9+/=_-]{32,}/g;

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// ANSI / OSC escape sequences and other control characters (C0, DEL, C1).
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const CSI = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g;
const ESC2 = /\x1b[@-Z\\-_]/g;
const CTRL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** Remove terminal escape sequences and control characters; newlines and tabs become spaces. */
export function stripControls(text) {
  if (text == null) return '';
  return String(text).replace(OSC, '').replace(CSI, '').replace(ESC2, '').replace(/[\r\n\t]+/g, ' ').replace(CTRL, '');
}

export function redact(text, opts = {}) {
  if (text == null) return '';
  let s = String(text);
  for (const [re, rep] of RULES) s = s.replace(re, rep);
  s = stripControls(s);
  s = s.replace(EMAIL, (m) => (/^git@/i.test(m) ? m : '<email>'));
  // home directory first (exact), then any /Users/<name>/ or /home/<name>/
  const home = opts.home;
  if (home && home.length > 1 && home !== '/') {
    const h = home.replace(/[\\/]+$/, '');
    s = s.replace(new RegExp(escapeRe(h) + '(?=[\\\\/]|$|[^\\w.-])', 'g'), '~');
  }
  s = s.replace(/(?<![\w.~\/-])\/(?:Users|home)\/[^/\s"'`]+(\/|(?=[\s"'`)]|$))/g, (m, slash) => (slash ? '~/' : '~'));
  s = s.replace(/\b[A-Za-z]:\\Users\\[^\\\s"'`]+(\\|(?=[\s"'`)]|$))/gi, (m, sl) => (sl ? '~\\' : '~'));
  s = s.replace(/(?<![\w.~\/-])\/mnt\/[a-z]\/Users\/[^/\s"'`]+(\/|(?=[\s"'`)]|$))/gi, (m, slash) => (slash ? '~/' : '~'));
  s = s.replace(LONG, (m) => {
    if ((m.match(/\//g) || []).length > 2) return m;
    if (!/[0-9]/.test(m) && !/[A-Z]/.test(m)) return m; // plain-words-with-dashes, keep
    if (m.length < 40 && !(/[0-9]/.test(m) && /[A-Z]/.test(m) && /[a-z]/.test(m))) return m;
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
