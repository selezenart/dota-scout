import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const file = new URL('../web/public/install.ps1', import.meta.url);
const read = () => readFileSync(file, 'utf8');

test('install.ps1 installs into LOCALAPPDATA\\CaptainsHelper as captains-helper.exe', () => {
  const s = read();
  assert.match(s, /\$env:LOCALAPPDATA/);
  assert.match(s, /CaptainsHelper/);
  assert.match(s, /captains-helper\.exe/);
});

test('install.ps1 downloads the Windows asset and SHA256SUMS and verifies with SHA256', () => {
  const s = read();
  assert.match(s, /captains-helper-windows-x64\.exe/);
  assert.match(s, /SHA256SUMS/);
  assert.match(s, /Get-FileHash -Algorithm SHA256/);
  assert.match(s, /releases\/latest\/download/);
});

test('install.ps1 refuses a base URL that is not http(s)', () => {
  const s = read();
  assert.match(s, /CAPTAINS_HELPER_BASE_URL/);
  assert.ok(s.includes("'^https?://'"));
});

test('install.ps1 refuses non-64-bit Windows before downloading', () => {
  const s = read();
  const guard = s.indexOf('[Environment]::Is64BitOperatingSystem');
  assert.ok(guard > 0);
  assert.ok(guard < s.indexOf('Invoke-WebRequest'));
});

test('install.ps1 stops the old helper before the move and runs --setup after', () => {
  const s = read();
  const stop = s.indexOf('--stop');
  const move = s.indexOf('Move-Item');
  const setup = s.indexOf('--setup');
  assert.ok(stop > 0 && move > stop && setup > move);
});

test('install.ps1 never exits the caller session and runs in a local script block', () => {
  const s = read();
  assert.doesNotMatch(s, /\bexit\b/i);
  assert.match(s, /^& \{/m);
  assert.match(s, /\$global:LASTEXITCODE = 1/);
  assert.match(s, /Install stopped: /);
});

test('install.ps1 enables TLS 1.2, retries the move, and wraps downloads and start', () => {
  const s = read();
  assert.match(s, /SecurityProtocol -bor \[Net\.SecurityProtocolType\]::Tls12/);
  assert.match(s, /for \(\$i = 0; \$i -lt 10/);
  assert.match(s, /Start-Sleep -Milliseconds 500/);
  assert.match(s, /The helper is still running\. Close it and run the installer again\./);
  assert.match(s, /could not download/);
  assert.match(s, /but it could not be started: /);
  assert.match(s, /& \{ \$ErrorActionPreference = 'Continue'; & \$exe --stop \*> \$null \} 2>\$null/);
});

test('install.ps1 keeps the relaxed error preference scoped to the --stop call', () => {
  const s = read();
  assert.equal(s.match(/\$ErrorActionPreference = 'Continue'/g).length, 1);
  assert.match(s, /Move-Item -Force -ErrorAction Stop/);
  assert.match(s, /Copy-Item -Force -ErrorAction Stop/);
});

test('install.ps1 waits for /status to stop before the move and to answer after start', () => {
  const s = read();
  assert.match(s, /\$env:HELPER_PORT/);
  assert.doesNotMatch(s, /CAPTAINS_HELPER_PORT/);
  assert.match(s, /\^\\d\+\$/);
  assert.match(s, /\/status/);
  assert.match(s, /-TimeoutSec 1/);
  assert.match(s, /but the helper did not start\. Start it with: \$exe --setup/);
  assert.match(s, /Remove-Item -Force -ErrorAction SilentlyContinue \$new/);
  const stop = s.indexOf('--stop');
  assert.ok(s.indexOf('Wait-Status $false') > stop && s.indexOf('Wait-Status $false') < s.indexOf('Move-Item'));
  assert.ok(s.indexOf('Wait-Status $true') > s.indexOf('Start-Process'));
});

test('install.ps1 verifies the checksum before touching the install folder', () => {
  const s = read();
  assert.ok(s.indexOf('Get-FileHash') < s.indexOf('Move-Item'));
  assert.ok(s.indexOf('Get-FileHash') < s.indexOf('Copy-Item'));
});

test('install.ps1 never evaluates downloaded content', () => {
  const s = read();
  assert.doesNotMatch(s, /Invoke-Expression/i);
  assert.doesNotMatch(s.replace(/\| iex/g, ''), /\biex\b/i);
});

const hasPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', '1']).status === 0;
test('install.ps1 refuses a hostile base URL when run for real', { skip: !hasPwsh && 'pwsh not installed' }, () => {
  const r = spawnSync('pwsh', ['-NoProfile', '-Command', `& '${fileURLToPath(file)}'; exit $LASTEXITCODE`], {
    env: { ...process.env, CAPTAINS_HELPER_BASE_URL: 'file:///etc' }, encoding: 'utf8',
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /must start with http/);
});
