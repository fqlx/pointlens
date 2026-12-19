import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Run the real build against a private copy, never the folder Chrome is using.
test('only completed changes publish a new extension ID', (t) => {
  const root = join(import.meta.dirname, '..');
  const cwd = mkdtempSync(join(tmpdir(), 'pointlens-build-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['package.json', 'tsconfig.json', 'scripts', 'src', 'PointLens-Auto'])
    cpSync(join(root, file), join(cwd, file), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction');
  const build = (...args: string[]) =>
    execFileSync(process.execPath, ['scripts/build.ts', ...args], { cwd, stdio: 'pipe' });
  const out = join(cwd, 'PointLens-Auto');
  const marker = join(out, 'build.json');
  const current = () => {
    const text = readFileSync(marker, 'utf8');
    assert.match(text, /^\{"id":"[a-f0-9]{64}"\}\n$/);
    const { id }: { id: string } = JSON.parse(text);
    for (const name of ['worker.js', 'content.js', 'popup.js'])
      assert.ok(readFileSync(join(out, name), 'utf8').includes(id));
    return id;
  };
  build();
  const initial = current();
  const before = statSync(marker);
  build();
  assert.equal(current(), initial);
  assert.equal(statSync(marker).mtimeMs, before.mtimeMs);

  appendFileSync(join(out, 'popup.css'), '\nbody { margin: 1px; }\n');
  assert.throws(() => build('--check'), /Outdated/);
  assert.equal(current(), initial);
  build();
  const styled = current();
  assert.notEqual(styled, initial);

  appendFileSync(join(cwd, 'src', 'popup.ts'), '\ndocument.title = "New title";\n');
  build();
  const changed = current();
  assert.notEqual(changed, styled);
  appendFileSync(join(cwd, 'src', 'popup.ts'), '\nconst invalid = ;\n');
  assert.throws(() => build(), /Build failed/);
  assert.equal(current(), changed);
});
