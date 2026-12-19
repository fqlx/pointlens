import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { build, context } from 'esbuild';
import type { BuildOptions, Plugin } from 'esbuild';
import initialManifest from '../PointLens-Auto/manifest.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
const outdir = join(root, 'PointLens-Auto');
const checkOnly = process.argv.includes('--check');
const watch = process.argv.includes('--watch');
const entries = ['content', 'flights', 'worker', 'popup'];
const placeholder = '__POINTLENS_SHA256_BEFORE_STAMPING__';
const packagePath = join(root, 'package.json');
const assets = [
  'manifest.json',
  'content.css',
  'popup.css',
  initialManifest.action.default_popup,
  ...Object.values(initialManifest.icons),
].sort();

async function publish(path: string, contents: Uint8Array) {
  const previous = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (previous?.equals(contents)) return;
  if (checkOnly) throw new Error('Outdated ' + basename(path) + '. Run npm run build.');
  const temp = path + '.' + process.pid + '.tmp';
  try {
    await writeFile(temp, contents);
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

// The ID covers the packaged files before stamping, independent of paths and timestamps.
const verifyExtension: Plugin = {
  name: 'verify-extension',
  setup(builder) {
    builder.onLoad({ filter: /[/\\]worker\.ts$/ }, () => ({
      watchFiles: [packagePath, ...assets.map((file) => join(outdir, file))],
    }));
    builder.onEnd(async (result) => {
      if (result.errors.length || !result.outputFiles) return;
      const hash = createHash('sha256');
      const add = (name: string, bytes: Uint8Array) =>
        hash.update(name + ':' + bytes.length + '\0').update(bytes);
      const files = new Map<string, Buffer>();
      for (const name of assets) {
        const bytes = await readFile(join(outdir, name));
        files.set(name, bytes);
        add(name, bytes);
      }
      const manifest: typeof initialManifest = JSON.parse(files.get('manifest.json')!.toString());
      const pkg: { version: string } = JSON.parse(await readFile(packagePath, 'utf8'));
      if (manifest.version !== pkg.version || manifest.manifest_version !== 3)
        throw new Error('Check the manifest version');
      const popup = files.get(manifest.action.default_popup)?.toString();
      if (!popup) throw new Error('Missing popup');
      const worker = manifest.background.service_worker;
      const referenced = new Set([
        worker,
        ...manifest.content_scripts.flatMap((script) => script.js),
        ...Array.from(popup.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), (m) => m[1]!),
      ]);
      const bundles = new Map(result.outputFiles.map((file) => [basename(file.path), file]));
      if (bundles.size !== referenced.size || [...referenced].some((name) => !bundles.has(name)))
        throw new Error('Manifest and popup scripts must match the build entries');
      for (const meta of Object.values(result.metafile?.outputs ?? {})) {
        if (meta.imports.length) throw new Error('Extension bundles must be self-contained');
      }
      for (const name of [...bundles.keys()].sort()) add(name, bundles.get(name)!.contents);
      const id = hash.digest('hex');
      if (!bundles.get(worker)?.text.includes(placeholder))
        throw new Error('Missing worker build ID');
      for (const file of bundles.values()) {
        await publish(file.path, Buffer.from(file.text.replaceAll(placeholder, id)));
      }
      // A failed build must never signal a reload of partially written bundles.
      await publish(join(outdir, 'build.json'), Buffer.from(JSON.stringify({ id }) + '\n'));
    });
  },
};

const options: BuildOptions = {
  absWorkingDir: root,
  entryPoints: entries.map((name) => 'src/' + name + '.ts'),
  outdir,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome' + initialManifest.minimum_chrome_version,
  write: false,
  metafile: true,
  define: { __POINTLENS_BUILD_ID__: JSON.stringify(placeholder) },
  legalComments: 'none',
  charset: 'utf8',
  banner: { js: '// Generated from src/ with npm run build. Edit the TypeScript source.' },
  plugins: [verifyExtension],
  logLevel: 'info',
};
if (watch) {
  const dev = await context(options);
  await dev.watch();
} else {
  await build(options);
}
