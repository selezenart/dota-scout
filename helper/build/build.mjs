// Builds the single-file helper for this system: node helper/build/build.mjs [--target t] [--node path]
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chmod, copyFile, mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';
import {FUSE, MIN_NODE_BYTES, bundleHelper, executableName, pageAssets, seaConfig, targetFor} from './sea-build.mjs';

const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const helperDir = dirname(dirname(fileURLToPath(import.meta.url)));
const repoDir = dirname(helperDir);
const nodePath = arg('--node') || process.execPath;
const out = join(helperDir, 'build', 'out');

async function main() {
  const size = await stat(nodePath).then(s => s.size, () => 0);
  if (size < MIN_NODE_BYTES) throw new Error(`Use an official Node.js binary from nodejs.org (or actions/setup-node); ${nodePath} is ${size} bytes. Homebrew's node cannot be used for a single-file build.`);
  const target = arg('--target') || targetFor(process.platform, process.arch);
  const assets = await pageAssets(join(helperDir, 'setup-page', 'dist'));
  await mkdir(out, {recursive: true});
  const bundle = join(out, 'helper.cjs');
  await bundleHelper({helperDir, outfile: bundle});
  const manifestPath = join(out, 'manifest.json');
  await writeFile(manifestPath, JSON.stringify(assets.map(a => a.key)));
  const configPath = join(out, 'sea-config.json');
  const blob = join(out, 'sea-prep.blob');
  await writeFile(configPath, JSON.stringify(seaConfig({main: bundle, output: blob, assets, manifestPath}), null, 2));
  execFileSync(process.execPath, ['--experimental-sea-config', configPath], {stdio: 'inherit'});
  const exe = join(out, executableName(target));
  await copyFile(nodePath, exe);
  await chmod(exe, 0o755);
  const mac = target.startsWith('macos');
  if (mac) execFileSync('codesign', ['--remove-signature', exe], {stdio: 'inherit'});
  const postject = join(repoDir, 'node_modules', 'postject', 'dist', 'cli.js');
  execFileSync(process.execPath, [postject, exe, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', FUSE, ...(mac ? ['--macho-segment-name', 'NODE_SEA'] : [])], {stdio: 'inherit'});
  if (mac) execFileSync('codesign', ['-s', '-', exe], {stdio: 'inherit'});
  const sha = createHash('sha256').update(await readFile(exe)).digest('hex');
  console.log(`${sha}  ${executableName(target)}`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
