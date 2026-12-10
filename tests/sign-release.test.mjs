// helper/build/sign-release.sh, run for real against a copy of the repository layout and a fake
// `gh`: it signs SHA256SUMS, checks the signature against the installers' key, and only then uploads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { setInstallerKey } from '../helper/build/set-installer-key.mjs';

const skip = platform() === 'win32' ? 'sign-release.sh is for macOS and Linux' : false;
const pem = key => key.export({ type: key.type === 'private' ? 'pkcs8' : 'spki', format: 'pem' });

function repoWith(installerKey) {
  const root = mkdtempSync(join(tmpdir(), 'ch-sign-'));
  mkdirSync(join(root, 'helper/build'), { recursive: true });
  mkdirSync(join(root, 'web/public'), { recursive: true });
  copyFileSync(resolve('helper/build/sign-release.sh'), join(root, 'helper/build/sign-release.sh'));
  for (const name of ['install.sh', 'install.ps1']) copyFileSync(resolve('web/public', name), join(root, 'web/public', name));
  setInstallerKey(pem(installerKey.publicKey), join(root, 'web/public'));
  // Fake gh: "release download" serves SHA256SUMS, "release upload" records the file.
  const bin = join(root, 'bin'), uploads = join(root, 'uploads');
  mkdirSync(bin); mkdirSync(uploads);
  writeFileSync(join(root, 'SHA256SUMS'), `${'a'.repeat(64)}  captains-helper-windows-x64.exe\n`);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
set -eu
case "$1 $2" in
  "release download") while [ $# -gt 0 ]; do [ "$1" = --dir ] && cp "${root}/SHA256SUMS" "$2/SHA256SUMS"; shift; done ;;
  "release upload") cp "$4" "${uploads}/" ;;
  *) echo "unexpected gh call: $*" >&2; exit 2 ;;
esac
`);
  chmodSync(join(bin, 'gh'), 0o755);
  return { root, bin, uploads };
}

function sign(repo, privateKey) {
  const keyFile = join(repo.root, 'key.pem');
  writeFileSync(keyFile, pem(privateKey), { mode: 0o600 });
  return spawnSync('sh', [join(repo.root, 'helper/build/sign-release.sh'), 'helper-v9.9.9', keyFile], {
    env: { PATH: `${repo.bin}:${process.env.PATH}` }, encoding: 'utf8',
  });
}

test('sign-release.sh signs SHA256SUMS with the key the installers trust and uploads the signature', { skip }, () => {
  const release = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const repo = repoWith(release);
  try {
    const r = sign(repo, release.privateKey);
    assert.equal(r.status, 0, r.stderr);
    const sig = readFileSync(join(repo.uploads, 'SHA256SUMS.sig'));
    assert.ok(verify('sha256', readFileSync(join(repo.root, 'SHA256SUMS')), release.publicKey, sig));
    assert.match(r.stdout, /Signed helper-v9\.9\.9/);
  } finally { rmSync(repo.root, { recursive: true, force: true }); }
});

test('sign-release.sh refuses a key the installers do not trust and uploads nothing', { skip }, () => {
  const release = generateKeyPairSync('rsa', { modulusLength: 3072 }), other = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const repo = repoWith(release);
  try {
    const r = sign(repo, other.privateKey);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /does not match the public key in the installers/);
    assert.equal(existsSync(join(repo.uploads, 'SHA256SUMS.sig')), false);
  } finally { rmSync(repo.root, { recursive: true, force: true }); }
});
