// Writes the release signing public key into both installers.
//   node helper/build/set-installer-key.mjs path/to/release-public.pem [dir-with-installers]
// Refuses anything but an RSA key of 3072 bits or more. Only the public key ever goes in here;
// the private key stays with the owner (see helper/build/sign-release.sh).
import {readFileSync, writeFileSync} from 'node:fs';
import {createPublicKey, createHash} from 'node:crypto';
import {join} from 'node:path';

export function installerKeyForms(pem) {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'rsa') throw new Error('The release key must be RSA.');
  const bits = key.asymmetricKeyDetails.modulusLength;
  if (bits < 3072) throw new Error(`The release key must be at least 3072 bits (this one is ${bits}).`);
  const spki = key.export({type: 'spki', format: 'pem'}).trim();
  const {n, e} = key.export({format: 'jwk'});
  const b64 = value => Buffer.from(value, 'base64url').toString('base64');
  const fingerprint = createHash('sha256').update(key.export({type: 'spki', format: 'der'})).digest('hex');
  return {spki, modulus: b64(n), exponent: b64(e), bits, fingerprint};
}

const between = (text, body) => {
  const pattern = /(# BEGIN CAPTAINS HELPER PUBLIC KEY\n)[\s\S]*?(\n\s*# END CAPTAINS HELPER PUBLIC KEY)/;
  if (!pattern.test(text)) throw new Error('Public key markers not found.');
  return text.replace(pattern, (_, start, end) => start + body + end);
};

export function setInstallerKey(pem, dir = 'web/public') {
  const forms = installerKeyForms(pem);
  const sh = join(dir, 'install.sh'), ps1 = join(dir, 'install.ps1');
  writeFileSync(sh, between(readFileSync(sh, 'utf8'), `  PUBLIC_KEY='${forms.spki}'`));
  writeFileSync(ps1, between(readFileSync(ps1, 'utf8'), `  $keyModulus = '${forms.modulus}'\n  $keyExponent = '${forms.exponent}'`));
  return forms;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [pemPath, dir] = process.argv.slice(2);
  if (!pemPath) { console.error('Usage: node helper/build/set-installer-key.mjs release-public.pem [dir]'); process.exit(2); }
  const forms = setInstallerKey(readFileSync(pemPath, 'utf8'), dir);
  console.log(`Installers now trust RSA-${forms.bits} key sha256:${forms.fingerprint}`);
}
