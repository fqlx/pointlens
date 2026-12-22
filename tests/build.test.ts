import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Run the real build against a private copy, never the folder Chrome is using.
test('public and development builds stay separate and only completed changes trigger hot reload', (t) => {
  const root = join(import.meta.dirname, '..');
  const cwd = mkdtempSync(join(tmpdir(), 'pointlens-build-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of [
    'package.json',
    'tsconfig.json',
    'scripts',
    'src',
    'vendor',
    'PointLens-Auto',
  ])
    cpSync(join(root, file), join(cwd, file), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction');
  const build = (...args: string[]) =>
    execFileSync(process.execPath, ['scripts/build.ts', ...args], { cwd, stdio: 'pipe' });
  const publicDir = join(cwd, 'PointLens-Auto');
  const devDir = join(cwd, 'PointLens-Dev');
  const legacy = join(publicDir, 'build.json');
  const marker = join(devDir, 'build.json');
  const snapshot = (dir: string) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ name }) => [name, readFileSync(join(dir, name))]);
  const current = () => {
    const text = readFileSync(marker, 'utf8');
    assert.match(text, /^\{"id":"[a-f0-9]{64}"\}\n$/);
    const { id }: { id: string } = JSON.parse(text);
    for (const name of ['worker.js', 'content.js'])
      assert.ok(readFileSync(join(devDir, name), 'utf8').includes(id));
    return id;
  };
  assert.equal(existsSync(legacy), false);
  appendFileSync(legacy, '{}');
  assert.throws(() => build('--check'), /Unexpected build.json/);
  build();
  assert.equal(existsSync(legacy), false);
  assert.equal(existsSync(devDir), false);
  const published = snapshot(publicDir);
  build('--dev');
  assert.deepEqual(snapshot(publicDir), published);
  assert.deepEqual(
    readdirSync(devDir).sort(),
    [
      ...readdirSync(publicDir).filter((name) => !name.startsWith('.') && name !== '_metadata'),
      'build.json',
    ].sort(),
  );
  const manifest = (dir: string) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest(devDir), {
    ...manifest(publicDir),
    name: manifest(publicDir).name + ' (Dev)',
    action: {
      ...manifest(publicDir).action,
      default_title: manifest(publicDir).action.default_title + ' (Dev)',
    },
  });
  const initial = current();
  const before = statSync(marker);
  build('--dev');
  assert.equal(current(), initial);
  assert.equal(statSync(marker).mtimeMs, before.mtimeMs);

  appendFileSync(join(publicDir, 'popup.css'), '\nbody { margin: 1px; }\n');
  assert.equal(current(), initial);
  build('--dev');
  const styled = current();
  assert.notEqual(styled, initial);
  assert.deepEqual(
    readFileSync(join(devDir, 'popup.css')),
    readFileSync(join(publicDir, 'popup.css')),
  );

  appendFileSync(join(cwd, 'src', 'popup.ts'), '\ndocument.title = "New title";\n');
  build('--dev');
  const changed = current();
  assert.notEqual(changed, styled);
  assert.throws(() => build('--check'), /Outdated/);
  const dev = snapshot(devDir);
  build();
  build('--check');
  assert.deepEqual(snapshot(devDir), dev);
  assert.equal(existsSync(legacy), false);
  appendFileSync(join(cwd, 'src', 'popup.ts'), '\nconst invalid = ;\n');
  assert.throws(() => build('--dev'), /Build failed/);
  assert.equal(current(), changed);
});
