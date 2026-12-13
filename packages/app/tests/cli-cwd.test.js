import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));

function fixture(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'cxv-cli-cwd-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd, encoding: 'utf8', timeout: 10000, env: { ...process.env, LANG: 'en_US.UTF-8' },
  });
  return { cwd, run };
}

test('--cwd creates nested directories before launching and preserves wrapped arguments', t => {
  const { cwd, run } = fixture(t);
  const path = join('nested space', 'project');
  const child = 'console.log(JSON.stringify({cwd:process.cwd(), pwd:process.env.PWD, args:process.argv.slice(1)}))';
  const result = run('--cwd', path, 'run', '--', process.execPath, '-e', child, '--', '--cwd', 'wrapped');
  assert.equal(result.status, 0, result.stderr);
  const state = JSON.parse(result.stdout);
  const target = resolve(cwd, path);
  assert.equal(state.cwd, target);
  if (process.platform !== 'win32') assert.equal(state.pwd, target);
  assert.deepEqual(state.args, ['--cwd', 'wrapped']);
  assert.equal(existsSync(join(target, 'wrapped')), false);
});

test('--cwd retains an existing directory and advertises the option in help', t => {
  const { cwd, run } = fixture(t);
  const target = join(cwd, 'existing');
  mkdirSync(target, { mode: 0o700 });
  const sentinel = join(target, 'sentinel');
  writeFileSync(sentinel, 'original');
  const result = run('--cwd', target, '--help');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--cwd <dir>/);
  if (process.platform !== 'win32') assert.equal(statSync(target).mode & 0o777, 0o700);
  assert.equal(existsSync(sentinel), true);
});

test('--cwd rejects a missing value, a file, and a filesystem root', t => {
  const { cwd, run } = fixture(t);
  const file = join(cwd, 'file');
  writeFileSync(file, 'data');
  for (const [args, message] of [
    [[], /requires a directory argument/],
    [['--help'], /requires a directory argument/],
    [[file], /not a directory/],
    [[parse(cwd).root], /filesystem root/],
  ]) {
    const result = run('--cwd', ...args);
    assert.equal(result.status, 1, result.error?.message);
    assert.match(result.stderr, message);
  }
});

test('--cwd rejects a link that resolves to the filesystem root', t => {
  const { cwd, run } = fixture(t);
  const link = join(cwd, 'absolute-root');
  symlinkSync(parse(cwd).root, link, process.platform === 'win32' ? 'junction' : 'dir');
  const result = run('--cwd', link, '--help');
  assert.equal(result.status, 1, result.error?.message);
  assert.match(result.stderr, /filesystem root/);
});


test('run without a separator passes --cwd to the wrapped command', t => {
  const { cwd, run } = fixture(t);
  writeFileSync(join(cwd, 'child.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)));');
  const result = run('run', process.execPath, 'child.cjs', '--cwd', 'wrapped');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), ['--cwd', 'wrapped']);
  assert.equal(existsSync(join(cwd, 'wrapped')), false);
});
