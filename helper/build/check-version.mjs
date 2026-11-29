// Fails a release whose tag does not match the helper version. Prints GitHub step outputs.
import {readFile} from 'node:fs/promises';
import {VERSION} from '../version.mjs';

const tag = process.argv[2] || '';
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const match = /^helper-v(\d+\.\d+\.\d+)(-rc\.\d+)?$/.exec(tag);
if (!match || match[1] !== VERSION || pkg.version !== VERSION) {
  console.error(`Tag "${tag}" does not match the helper version ${VERSION} (helper/package.json says ${pkg.version}).`);
  process.exit(1);
}
console.log(`prerelease=${match[2] ? 'true' : 'false'}`);
console.log(`version=${VERSION}`);
