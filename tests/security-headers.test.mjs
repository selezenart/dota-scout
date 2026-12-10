// The hosted site must send browser security headers on every page: a Content-Security-Policy
// that only allows what the app really loads, no framing, no MIME sniffing, a strict referrer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { HERO_PORTRAIT_BASE, LOCAL_HELPER_ORIGIN } from '../web/constants.js';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const pageRule = (config.headers || []).find(rule => rule.source === '/(.*)');
const header = name => pageRule?.headers.find(h => h.key.toLowerCase() === name.toLowerCase())?.value;
const csp = () => Object.fromEntries((header('Content-Security-Policy') || '').split(';').map(part => {
  const [name, ...values] = part.trim().split(/\s+/);
  return [name, values];
}).filter(([name]) => name));

test('security headers: every path gets the hardening headers', () => {
  assert.ok(pageRule, 'vercel.json needs a headers rule for "/(.*)"');
  assert.equal(header('X-Frame-Options'), 'DENY');
  assert.equal(header('X-Content-Type-Options'), 'nosniff');
  assert.equal(header('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.match(header('Permissions-Policy') || '', /camera=\(\)/);
});

test('security headers: CSP blocks framing, plugins, base tag and foreign form posts', () => {
  const p = csp();
  assert.deepEqual(p['default-src'], ["'self'"]);
  assert.deepEqual(p['frame-ancestors'], ["'none'"]);
  assert.deepEqual(p['object-src'], ["'none'"]);
  assert.deepEqual(p['base-uri'], ["'self'"]);
  assert.deepEqual(p['form-action'], ["'self'"]);
});

test('security headers: scripts are self plus the exact hash of each inline page script', () => {
  const scripts = csp()['script-src'] || [];
  assert.ok(scripts.includes("'self'"));
  assert.ok(!scripts.includes("'unsafe-inline'") && !scripts.includes("'unsafe-eval'"), 'no unsafe script sources');
  const pages = readdirSync(new URL('../web/', import.meta.url)).filter(f => f.endsWith('.html'));
  const needed = new Set();
  for (const page of pages) {
    const html = readFileSync(new URL(`../web/${page}`, import.meta.url), 'utf8');
    // Any <script> without src is inline, whatever its other attributes.
    for (const [, body] of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
      assert.ok(scripts.includes(hash), `${page} inline script changed: put ${hash} in vercel.json script-src`);
      needed.add(hash);
    }
  }
  const listed = scripts.filter(s => s.startsWith("'sha256-"));
  assert.deepEqual(listed.filter(h => !needed.has(h)), [], 'remove stale script hashes from vercel.json');
});

test('security headers: CSP allows the hosts the app talks to, and nothing broader', () => {
  const p = csp();
  const connect = p['connect-src'] || [];
  for (const source of ["'self'", 'https://*.supabase.co', 'https://api.opendota.com', LOCAL_HELPER_ORIGIN]) {
    assert.ok(connect.includes(source), `connect-src needs ${source}`);
  }
  assert.ok((p['img-src'] || []).includes(new URL(HERO_PORTRAIT_BASE).origin), 'img-src needs the hero image CDN');
  assert.ok((p['img-src'] || []).includes('data:'), 'img-src needs data: for team images');
  assert.ok((p['img-src'] || []).includes('blob:'), 'img-src needs blob: for team image previews');
  for (const [name, values] of Object.entries(p)) {
    assert.ok(!values.some(v => v === '*' || v === 'https:' || v === 'http:'), `${name} must not allow any host`);
  }
});
