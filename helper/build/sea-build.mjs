// helper/build/sea-build.mjs
// Everything the single-file build decides: target names, dependency patches, the SEA config and
// the page files to embed. build.mjs runs it; tests check it without building a binary.
import {readdir, readFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {build} from 'esbuild';

export const TARGETS = Object.freeze(['windows-x64', 'macos-arm64', 'macos-x64', 'linux-x64']);
export const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
export const MIN_NODE_BYTES = 20 * 1024 * 1024;
const PAGE_MARK = '%%CAPTAINS_SETUP_TOKEN%%';

export function targetFor(platform, arch) {
  const target = {'win32/x64': 'windows-x64', 'darwin/arm64': 'macos-arm64', 'darwin/x64': 'macos-x64', 'linux/x64': 'linux-x64'}[`${platform}/${arch}`];
  if (!target) throw new Error(`Unsupported system: ${platform} ${arch}`);
  return target;
}

// The blob is made by the running Node and injected into --node: both must be the same version and system.
export function checkNodeMatches({nodeVersion, hostVersion, nodePlatformArch, target}) {
  const version = String(nodeVersion).trim();
  const platformArch = String(nodePlatformArch).trim();
  if (version !== hostVersion) return `The Node binary (${version}) must match the Node running the build (${hostVersion}).`;
  const [platform, arch] = platformArch.split('/');
  let actual = null;
  try { actual = targetFor(platform, arch); } catch { /* reported below */ }
  if (actual !== target) return `--target ${target} does not match the Node binary (${platformArch}).`;
  return null;
}

export function executableName(target) {
  if (!TARGETS.includes(target)) throw new Error(`Unsupported target: ${target}`);
  return `captains-helper-${target}${target.startsWith('windows') ? '.exe' : ''}`;
}

// steam-crypto reads its public key from disk when it loads; a single file has no disk copy.
const PEM_LINE = "require('fs').readFileSync(__dirname + '/system.pem')";
export function inlineSteamPem(source, pem) {
  if (source.split(PEM_LINE).length !== 2) throw new Error('steam-crypto pattern changed; check the single-file build patches');
  return source.replace(PEM_LINE, () => `Buffer.from(${JSON.stringify(pem)})`);
}

// steam-user picks an LZMA library by name at run time; it is only used for CDN depot downloads.
const LZMA_CALL = "requireWithFallback('lzma-native', 'lzma')";
export function stubLzma(source) {
  if (source.split(LZMA_CALL).length !== 2) throw new Error('cdn_compression pattern changed; check the single-file build patches');
  return source.replace(LZMA_CALL, 'null');
}

export async function pageAssets(distDir) {
  const html = await readFile(join(distDir, 'index.html'), 'utf8').catch(() => null);
  if (!html || !html.includes(PAGE_MARK)) throw new Error('Setup page not built. Run npm run build:helper-page first.');
  const entries = [{key: 'setup-page/index.html', path: join(distDir, 'index.html')}];
  for (const entry of await readdir(join(distDir, 'assets'), {withFileTypes: true}).catch(() => [])) {
    if (entry.isFile()) entries.push({key: `setup-page/assets/${entry.name}`, path: join(distDir, 'assets', entry.name)});
  }
  return entries;
}

export function seaConfig({main, output, assets, manifestPath}) {
  return {
    main,
    output,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    useSnapshot: false,
    assets: {...Object.fromEntries(assets.map(a => [a.key, a.path])), 'setup-page/manifest.json': manifestPath},
  };
}

const patches = {
  name: 'captains-helper-patches',
  setup(b) {
    b.onLoad({filter: /[\\/]@doctormckay[\\/]steam-crypto[\\/]index\.js$/}, async args => ({
      contents: inlineSteamPem(await readFile(args.path, 'utf8'), await readFile(join(dirname(args.path), 'system.pem'), 'utf8')),
      loader: 'js',
    }));
    b.onLoad({filter: /[\\/]steam-user[\\/]components[\\/]cdn_compression\.js$/}, async args => ({
      contents: stubLzma(await readFile(args.path, 'utf8')),
      loader: 'js',
    }));
  },
};

export async function bundleHelper({helperDir, outfile}) {
  await build({
    entryPoints: [join(helperDir, 'sea-entry.mjs')],
    absWorkingDir: helperDir,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outfile,
    logLevel: 'warning',
    plugins: [patches],
    banner: {js: 'const __captainsImportMetaUrl = require("node:url").pathToFileURL(__filename).href;'},
    define: {'import.meta.url': '__captainsImportMetaUrl', 'globalThis.__CAPTAINS_HELPER_BUNDLE__': 'true'},
  });
}
