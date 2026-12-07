import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redact, redactQuote, truncate } from '../src/redact.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SECRETS = [
  ['openai', 'key is sk-test-FAKEFAKEFAKE0000000000000000 ok', 'sk-test-FAKE'],
  ['anthropic', 'sk-ant-api03-FAKEfakeFAKEfake1234567890abcd', 'sk-ant'],
  ['github classic', 'ghp_FAKE0000000000000000000000000000000000', 'ghp_'],
  ['github oauth', 'gho_abcdefghijklmnopqrstuvwxyz0123456789', 'gho_'],
  ['github pat', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnop', 'github_pat_'],
  ['aws', 'AKIAIOSFODNN7EXAMPLE', 'AKIA'],
  ['slack', 'xoxb-1234567890-abcdefghij', 'xoxb-'],
  ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl', 'eyJhbGci'],
  ['bearer', 'Authorization: Bearer abcdef0123456789abcdef', 'abcdef0123456789abcdef'],
  ['long blob', 'blob Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4MTIz end', 'Zm9vYmFy'],
];

for (const [name, input, leak] of SECRETS) {
  test(`masks ${name}`, () => {
    const out = redact(input);
    assert.ok(!out.includes(leak), `${name} leaked: ${out}`);
    assert.match(out, /<redacted/);
  });
}

test('key = value keeps the key and masks the value', () => {
  assert.equal(redact('password=hunter2'), 'password=<redacted>');
  assert.equal(redact('DB_PASSWORD: "s3cr3t!"'), 'DB_PASSWORD: <redacted>');
  assert.equal(redact('api_key = abc123'), 'api_key = <redacted>');
  assert.equal(redact('GITHUB_TOKEN=ghp_FAKE0000000000000000000000000000000000 in it'), 'GITHUB_TOKEN=<redacted> in it');
  assert.equal(redact('the token is expired'), 'the token is expired');
});

test('PEM blocks and URL userinfo', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\nabc\n-----END RSA PRIVATE KEY-----';
  assert.equal(redact(`key:\n${pem}\nafter`), 'key: <redacted-key> after'); // newlines become spaces
  assert.equal(redact('postgres://admin:pa55@db.internal:5432/app'), 'postgres://<redacted>@db.internal:5432/app');
  assert.ok(!redact('https://user:tok@github.com/x').includes('tok@'));
});

test('emails become <email>', () => {
  assert.equal(redact('mail dev@example.com or a.b+c@sub.example.co.uk'), 'mail <email> or <email>');
});

test('home paths become ~', () => {
  assert.equal(redact('/home/dev/code/acme-web/src', {}), '~/code/acme-web/src');
  assert.equal(redact('/Users/jane/projects/x'), '~/projects/x');
  assert.equal(redact('cd /opt/build/home/x'), 'cd /opt/build/home/x');
  assert.equal(redact('see /srv/me/file', { home: '/srv/me' }), 'see ~/file');
  assert.equal(redact('C:\\Users\\jane\\repo'), '~\\repo');
  assert.equal(redact('in /home/dev'), 'in ~');
});

test('ordinary text and commands are untouched', () => {
  for (const s of [
    'use pnpm, not npm',
    'Use `vitest`, not `jest`.',
    'git push --force origin fix/cart-rounding',
    'python3 -m pytest tests/test_ledger.py -q',
    'never add comments unless I ask',
    'src/components/very-long-component-name-for-the-dashboard-area.tsx',
  ]) assert.equal(redact(s), s);
});

test('truncate and redactQuote', () => {
  assert.equal(truncate('short', 160), 'short');
  const long = 'word '.repeat(60);
  const t = truncate(long, 160);
  assert.ok(t.length <= 160);
  assert.ok(t.endsWith('…'));
  const q = redactQuote(`${'x '.repeat(70)} sk-test-FAKEFAKEFAKE0000000000000000 ${'y '.repeat(40)}`);
  assert.ok(q.length <= 160);
  assert.ok(!q.includes('sk-test'));
  assert.equal(redact(null), '');
});

test('no planted fake secret, email or home path survives redaction of demo quotes', () => {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'fixtures', 'demo', 'manifest.json'), 'utf8')).entries;
  const planted = manifest.filter((m) => /FAKE|@example\.com|\/home\//.test(m.text));
  assert.ok(planted.length >= 4, 'demo corpus plants fake secrets');
  for (const m of manifest) {
    const out = redactQuote(m.text, { home: '/home/dev' });
    assert.doesNotMatch(out, /sk-test-FAKE|ghp_FAKE|@example\.com|\/home\/dev/, out);
  }
});
