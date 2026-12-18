import { readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { build, context } from 'esbuild';
import type { BuildOptions, Plugin } from 'esbuild';
import manifest from '../PointLens-Auto/manifest.json' with { type: 'json' };
import pkg from '../package.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
const outdir = join(root, 'PointLens-Auto');
const checkOnly = process.argv.includes('--check');
const watch = process.argv.includes('--watch');
const entries = ['content', 'flights', 'worker', 'popup'];

// Run after bundling, before writing. A broken manifest or unexpected external
// dependency must never replace the unpacked extension with a partial build.
const verifyExtension: Plugin = {
  name: 'verify-extension',
  setup(builder) {
    builder.onEnd(async (result) => {
      if (result.errors.length || !result.outputFiles) return;
      if (manifest.version !== pkg.version || manifest.manifest_version !== 3)
        throw new Error('Check the manifest version');
      const popup = await readFile(join(outdir, manifest.action.default_popup), 'utf8');
      const referenced = new Set([
        manifest.background.service_worker,
        ...manifest.content_scripts.flatMap((script) => script.js),
        ...Array.from(popup.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g), (m) => m[1]),
      ]);
      const files = result.outputFiles;
      if (
        files.length !== referenced.size ||
        files.some((file) => !referenced.has(basename(file.path)))
      )
        throw new Error('Manifest and popup scripts must match the build entries');
      for (const meta of Object.values(result.metafile?.outputs ?? {})) {
        if (meta.imports.length) throw new Error('Extension bundles must be self-contained');
      }
      if (checkOnly) {
        for (const file of files) {
          const current = await readFile(file.path);
          if (!current.equals(file.contents))
            throw new Error('Outdated ' + basename(file.path) + '. Run npm run build.');
        }
      } else {
        await Promise.all(files.map((file) => writeFile(file.path, file.contents)));
      }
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
  target: 'chrome' + manifest.minimum_chrome_version,
  write: false,
  metafile: true,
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
