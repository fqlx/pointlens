import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { build, context } from 'esbuild';
import type { BuildOptions, Plugin } from 'esbuild';
import initialManifest from '../PointLens-Auto/manifest.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
const checkOnly = process.argv.includes('--check');
const watch = process.argv.includes('--watch');
const development = watch || process.argv.includes('--dev');
const publicDir = join(root, 'PointLens-Auto');
const outdir = development ? join(root, 'PointLens-Dev') : publicDir;
const entries = ['content', 'flights', 'worker', 'popup'];
const placeholder = '__POINTLENS_SHA256_BEFORE_STAMPING__';
const packagePath = join(root, 'package.json');
const license = join(root, 'vendor', 'fli-js', 'LICENSE');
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

// Only the developer copy needs a build ID. Hash the exact assets and unstamped bundles.
async function publishDevelopment(files: Map<string, Buffer>, bundles: Map<string, string>) {
  const hash = createHash('sha256');
  for (const [name, bytes] of files) hash.update(name + ':' + bytes.length + '\0').update(bytes);
  for (const name of [...bundles.keys()].sort()) {
    const text = bundles.get(name)!;
    hash.update(name + ':' + Buffer.byteLength(text) + '\0').update(text);
  }
  const id = hash.digest('hex');
  await mkdir(outdir, { recursive: true });
  for (const [name, bytes] of files) await publish(join(outdir, name), bytes);
  for (const [name, text] of bundles)
    await publish(join(outdir, name), Buffer.from(text.replaceAll(placeholder, id)));
  // A failed build must never signal a reload of partially written bundles.
  await publish(join(outdir, 'build.json'), Buffer.from(JSON.stringify({ id }) + '\n'));
}

const verifyExtension: Plugin = {
  name: 'verify-extension',
  setup(builder) {
    builder.onLoad({ filter: /[/\\]worker\.ts$/ }, () => ({
      watchFiles: [packagePath, license, ...assets.map((file) => join(publicDir, file))],
    }));
    builder.onEnd(async (result) => {
      if (result.errors.length || !result.outputFiles) return;
      const files = new Map<string, Buffer>();
      for (const name of assets) files.set(name, await readFile(join(publicDir, name)));
      files.set('fli-js-LICENSE.txt', await readFile(license));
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
      const bundles = new Map(result.outputFiles.map((file) => [basename(file.path), file.text]));
      if (bundles.size !== referenced.size || [...referenced].some((name) => !bundles.has(name)))
        throw new Error('Manifest and popup scripts must match the build entries');
      for (const meta of Object.values(result.metafile?.outputs ?? {})) {
        if (meta.imports.length) throw new Error('Extension bundles must be self-contained');
      }
      if (development) {
        if (
          !bundles.get(worker)?.includes(placeholder) ||
          !bundles.get('content.js')?.includes(placeholder)
        )
          throw new Error('Missing development build ID');
        manifest.name += ' (Dev)';
        manifest.action.default_title += ' (Dev)';
        files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
        return publishDevelopment(files, bundles);
      }
      await publish(join(outdir, 'fli-js-LICENSE.txt'), files.get('fli-js-LICENSE.txt')!);
      for (const [name, text] of bundles) await publish(join(outdir, name), Buffer.from(text));
      // Older public builds used this marker. Remove it when migrating a checkout.
      const legacy = join(publicDir, 'build.json');
      if (checkOnly) {
        if (existsSync(legacy)) throw new Error('Unexpected build.json. Run npm run build.');
      } else await rm(legacy, { force: true });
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
  // Fold the development guards and tree-shake the reload modules out of public bundles.
  minifySyntax: !development,
  define: {
    __POINTLENS_DEV__: String(development),
    __POINTLENS_BUILD_ID__: JSON.stringify(placeholder),
  },
  legalComments: 'none',
  charset: 'utf8',
  banner: { js: '// Generated from src/. Edit the TypeScript source.' },
  plugins: [verifyExtension],
  logLevel: 'info',
};
if (watch) {
  const dev = await context(options);
  await dev.watch();
} else {
  await build(options);
}
