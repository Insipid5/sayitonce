// Redaction of secrets, emails and home paths. Applied to every quote and rule text.
//   redact(text, {home})              -> string (no truncation)
//   redactQuote(text, {home, max})    -> redact + truncate to `max` chars (default 160)
//   truncate(text, max)               -> string, ends with "…" when cut

const MASK = '<redacted>';

const URL_RULE = 2;
const PROSE_RULE = 22;
const RULES = [
  // PEM blocks
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '<redacted-key>'],
  [/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, '<redacted-key>'],
  // URL userinfo: scheme://user:pass@host (index URL_RULE)
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, `$1${MASK}@`],
  // key = value / key: value / export KEY=value for any name holding a secret word (keep the key, mask the value)
  [/(?<![\w.-])([A-Za-z_][A-Za-z0-9_.-]*)(["']?\s*[:=]\s*)(["']?)([^\s"',;]+)\3/g, (m, name, sepr, q, val) => (isSecretName(name) && !/^<redacted/.test(val) ? `${name}${sepr}${MASK}` : m)],
  // CLI flags: --password x, --token=x, --api-key x; mysql -p<value>; curl -u user:<value>
  [/(?<![\w-])(--(?:[a-z0-9]+-)*(?:password|passwd|pass|pwd|token|secret|api-?key|apikey|key|auth|credentials?)(?:=|\s+))(?!-)(["']?)[^\s"']+\2/gi, `$1${MASK}`],
  [/(\b(?:mysql|mysqldump|mysqladmin|mysqlimport|mariadb|mariadb-dump)\b[^\n;|&]*?\s-p)(?![\s-])[^\s"']+/gi, `$1${MASK}`],
  [/((?:^|\s)(?:-u|--user)\s+["']?[^\s:"'@]+:)(?!<redacted)[^\s"']+/g, `$1${MASK}`],
  // known token shapes
  [/\bsk-[A-Za-z0-9_-]{20,}/g, MASK],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, MASK],
  [/\bgithub_pat_\w{20,}/g, MASK],
  [/\bAKIA[0-9A-Z]{16}\b/g, MASK],
  [/\bxox[baprs]-[\w-]{10,}/g, MASK],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, MASK],
  [/\b(Bearer\s+)\S{16,}/gi, `$1${MASK}`],
  [/\b(Basic\s+)[A-Za-z0-9+/=]{12,}/g, `$1${MASK}`],
  [/\btok_[A-Za-z0-9]{6,}/g, MASK],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g, MASK],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, MASK],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\bnpm_[A-Za-z0-9]{30,}/g, MASK],
  [/\bhttps?:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/gi, MASK],
  [/\bhttps?:\/\/(?:discord(?:app)?\.com)\/api\/webhooks\/[A-Za-z0-9/_-]+/gi, MASK],
  // prose form: "the password hunter2", "password is hunter2"
  [/\b((?:password|passwd|passphrase)\s+(?:is\s+|was\s+)?)(?![<(])[^\s"',;]+/gi, `$1${MASK}`],
];

// Name parts that mark a value as secret: PGPASSWORD, DB_PASS, PRIVATE_KEY, CREDENTIALS, AUTH_TOKEN, ACCOUNT_SID.
const SECRET_PART = /^(?:pass|passwd|password|passphrase|pwd|pw|secret|secrets|token|tokens|key|keys|apikey|privatekey|accesskey|cred|creds|credential|credentials|auth|sid|pat)$/i;
const SECRET_SUFFIX = /(?:pass|passwd|password|passphrase|pwd|secret|token|apikey|key|credentials?|auth|sid)$/;
function isSecretName(name) {
  const parts = String(name).split(/[_.-]+/).filter(Boolean);
  if (parts.some((p) => SECRET_PART.test(p))) return true;
  // glued env names such as PGPASSWORD or APIKEY count only in upper case, so "monkey" or "keyboard" stay
  return parts.some((p) => /^[A-Z0-9]+$/.test(p) && /[A-Z]/.test(p) && SECRET_SUFFIX.test(p.toLowerCase()));
}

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
  // Windows drive paths with either slash (C:\Users\x\ or C:/Users/x/), before the POSIX form
  s = s.replace(/\b[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`]+([\\/]|(?=[\s"'`)]|$))/gi, (m, sl) => (sl ? `~${sl}` : '~'));
  s = s.replace(/(?<![\w.~\/-])\/(?:Users|home)\/[^/\s"'`]+(\/|(?=[\s"'`)]|$))/g, (m, slash) => (slash ? '~/' : '~'));
  s = s.replace(/(?<![\w.~\/-])\/mnt\/[a-z]\/Users\/[^/\s"'`]+(\/|(?=[\s"'`)]|$))/gi, (m, slash) => (slash ? '~/' : '~'));
  s = s.replace(LONG, (m) => (isOpaque(m) ? MASK : m));
  return s;
}

function isOpaque(m) {
  if ((m.match(/\//g) || []).length > 2) return false;
  if (!/[0-9]/.test(m) && !/[A-Z]/.test(m)) return false; // plain-words-with-dashes, keep
  if (/[0-9]/.test(m) && /[0-9a-f]{32,}/i.test(m)) return true; // 32+ hex: api keys, SIDs, hashes
  if (m.length < 40 && !(/[0-9]/.test(m) && /[A-Z]/.test(m) && /[a-z]/.test(m))) return false;
  return true;
}

// Values that are references or examples, not secrets: $TOKEN, ${{ secrets.X }}, <your-key>, xxx, ...
const PLACEHOLDER = /^(?:\$|<|\{\{|%|\*{3}|\.{3}|x{3,}|your[-_]|changeme|example|placeholder|dummy|redacted)/i;
const ENV_REF = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/; // --token GITHUB_TOKEN names a variable, it is not one

function removedPart(a, b) {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  return a.slice(p, a.length - q);
}

/**
 * What a line would lose to redaction, without the value itself: a sorted list of kinds
 * ('secret', 'email', 'home path'). Stricter than redact() to keep rules files quiet:
 * placeholders ($TOKEN, <key>), "the password file" prose, git@ / noreply addresses
 * and pinned commit SHAs (uses: x@<sha>) are not reported.
 */
export function findSensitive(line, opts = {}) {
  const s = stripControls(line);
  const kinds = new Set();
  RULES.forEach(([re, rep], i) => {
    if (kinds.has('secret')) return;
    s.replace(re, (...args) => {
      const m = args[0];
      const one = new RegExp(re.source, re.flags.replace('g', ''));
      const after = typeof rep === 'function' ? rep(...args) : m.replace(one, rep);
      if (after === m) return m;
      const gone = removedPart(m, after).replace(/^["']|["']$/g, '');
      if (!gone || PLACEHOLDER.test(gone) || ENV_REF.test(gone)) return m;
      if (i === URL_RULE && !gone.includes(':')) return m; // ssh://git@host has no password
      if (i === PROSE_RULE && !/\b(?:is|was)\s/i.test(m)) return m; // "the password file"
      kinds.add('secret');
      return m;
    });
  });
  for (const m of s.matchAll(LONG)) {
    const before = s[m.index - 1];
    if (before === '@' && /^[0-9a-f]{40}$/i.test(m[0])) continue; // uses: owner/action@<commit sha>
    if (isOpaque(m[0])) kinds.add('secret');
  }
  for (const m of s.matchAll(EMAIL)) if (!/^git@|noreply/i.test(m[0])) kinds.add('email');
  const home = opts.home && opts.home.length > 1 && opts.home !== '/' ? opts.home.replace(/[\\/]+$/, '') : null;
  if ((home && s.includes(home)) || /\b[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`]+/i.test(s) || /(?<![\w.~\/-])\/(?:Users|home)\/[^/\s"'`]+/.test(s)) kinds.add('home path');
  return [...kinds].sort();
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
