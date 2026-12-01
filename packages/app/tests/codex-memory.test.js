import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  CodexMemoryError,
  detectCodexMemoriesCapability,
  filterMemoryFeatureArgs,
  getCodexMemoryDir,
  isCodexMemoryRequestAllowed,
  listCodexMemoryDirectory,
  normalizeCodexMemoryPath,
  parseMemoriesFeatureList,
  readCodexMemoryFile,
  readCodexMemoryOverview,
} from '../lib/codex-memory.js';
import { CREDENTIAL_PATHS } from '../lib/credential-file-policy.js';

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'cxv-memory-'));
  const memoryDir = join(home, 'memories');
  mkdirSync(memoryDir, { recursive: true });
  return { home, memoryDir, env: { CODEX_HOME: home } };
}

function expectCode(fn, code) {
  assert.throws(fn, err => err instanceof CodexMemoryError && err.code === code);
}

test('generated memories reject hard links to private credentials', { skip: process.platform === 'win32' }, t => {
  const { home, memoryDir, env } = fixture();
  mkdirSync(CREDENTIAL_PATHS.root, { recursive: true, mode: 0o700 });
  const secret = join(CREDENTIAL_PATHS.root, 'memory-fixture');
  writeFileSync(secret, 'synthetic memory secret', { mode: 0o600 });
  t.after(() => { rmSync(home, { recursive: true, force: true }); rmSync(secret, { force: true }); });
  linkSync(secret, join(memoryDir, 'MEMORY.md'));
  assert.throws(() => readCodexMemoryFile('MEMORY.md', { env }), { code: 'memory_file_forbidden', status: 403 });
});

test('Codex memory root honors CODEX_HOME and CODEX_CONFIG_DIR', () => {
  assert.equal(getCodexMemoryDir({ CODEX_HOME: '/one', CODEX_CONFIG_DIR: '/two' }), join('/one', 'memories'));
  assert.equal(getCodexMemoryDir({ CODEX_CONFIG_DIR: '/two' }), join('/two', 'memories'));
});

test('memory feature parsing distinguishes enabled, disabled, and unsupported', () => {
  assert.deepEqual(parseMemoriesFeatureList('memories  experimental  true\n'), {
    supported: true, enabled: true, stage: 'experimental',
  });
  assert.equal(parseMemoriesFeatureList('memories\texperimental\tfalse\r\n').enabled, false);
  assert.equal(parseMemoriesFeatureList('hooks stable true\n').supported, false);
});

test('feature detection degrades without throwing when the CLI fails', async () => {
  const result = await detectCodexMemoriesCapability({ runner: async () => { throw new Error('missing'); } });
  assert.equal(result.supported, null);
  assert.equal(result.error, 'feature_detection_failed');
});

test('memory feature detection forwards only relevant profile and memory overrides', async () => {
  assert.deepEqual(filterMemoryFeatureArgs([
    '--profile', 'work', '--enable', 'memories', '--disable', 'hooks',
    '-c', 'features.memories=true', '-c', 'model="x"', '--remote', 'ws://example',
  ]), ['--profile', 'work', '--enable', 'memories', '-c', 'features.memories=true']);

  let received;
  const result = await detectCodexMemoriesCapability({
    executable: '/tmp/codex.js',
    featureArgs: ['--disable', 'memories'],
    runner: async options => { received = options; return 'memories experimental false\n'; },
  });
  assert.equal(received.executable, '/tmp/codex.js');
  assert.deepEqual(received.featureArgs, ['--disable', 'memories']);
  assert.equal(result.enabled, false);
});

test('overview reads MEMORY.md and falls back to memory_summary.md', async () => {
  const a = fixture();
  writeFileSync(join(a.memoryDir, 'MEMORY.md'), '# Durable');
  const enabled = async () => 'memories experimental true\n';
  const first = await readCodexMemoryOverview({ env: a.env, runner: enabled });
  assert.equal(first.status, 'ready');
  assert.equal(first.file, 'MEMORY.md');
  assert.equal(first.content, '# Durable');

  const b = fixture();
  writeFileSync(join(b.memoryDir, 'memory_summary.md'), '# Summary');
  const fallback = await readCodexMemoryOverview({ env: b.env, runner: enabled });
  assert.equal(fallback.status, 'ready');
  assert.equal(fallback.file, 'memory_summary.md');
});

test('overview separates disabled, unsupported, missing, and detection error states', async () => {
  const a = fixture();
  assert.equal((await readCodexMemoryOverview({ env: a.env, runner: async () => 'memories experimental false\n' })).status, 'disabled');
  assert.equal((await readCodexMemoryOverview({ env: a.env, runner: async () => 'hooks stable true\n' })).status, 'unsupported');
  assert.equal((await readCodexMemoryOverview({ env: a.env, runner: async () => 'memories experimental true\n' })).status, 'missing');
  assert.equal((await readCodexMemoryOverview({ env: a.env, runner: async () => { throw new Error('timeout'); } })).status, 'error');
});

test('reads nested generated Markdown and rejects unsafe or internal paths', () => {
  const f = fixture();
  mkdirSync(join(f.memoryDir, 'rollout_summaries'), { recursive: true });
  writeFileSync(join(f.memoryDir, 'rollout_summaries', '任务.md'), '# Evidence');
  assert.equal(readCodexMemoryFile('rollout_summaries/任务.md', { env: f.env }).content, '# Evidence');

  for (const value of [
    '', '../MEMORY.md', 'rollout_summaries/../MEMORY.md', '/etc/passwd.md',
    'C:\\secret.md', 'rollout_summaries//a.md', 'raw_memories.md',
    'unknown/a.md', 'extensions/private.md', 'skills/.hidden/a.md', 'rollout_summaries/a.txt',
    decodeURIComponent('rollout_summaries/%2e%2e/a.md'),
  ]) expectCode(() => normalizeCodexMemoryPath(value), 'invalid_path');
  // URLSearchParams decodes exactly once. A still-encoded segment is treated as
  // a literal filename, never decoded again into traversal by the file layer.
  assert.equal(normalizeCodexMemoryPath('rollout_summaries/%252e%252e.md'), 'rollout_summaries/%252e%252e.md');
});

test('rejects final and intermediate symlinks that leave the memory root', () => {
  const f = fixture();
  const outside = join(f.home, 'outside.md');
  writeFileSync(outside, 'secret');
  mkdirSync(join(f.memoryDir, 'rollout_summaries'));
  symlinkSync(outside, join(f.memoryDir, 'rollout_summaries', 'escape.md'));
  expectCode(() => readCodexMemoryFile('rollout_summaries/escape.md', { env: f.env }), 'invalid_path');

  const outsideDir = join(f.home, 'outside-dir');
  mkdirSync(outsideDir);
  writeFileSync(join(outsideDir, 'a.md'), 'secret');
  mkdirSync(join(f.memoryDir, 'skills'));
  symlinkSync(outsideDir, join(f.memoryDir, 'skills', 'escape'));
  expectCode(() => readCodexMemoryFile('skills/escape/a.md', { env: f.env }), 'invalid_path');
});

test('enforces the configured memory file size limit', () => {
  const f = fixture();
  writeFileSync(join(f.memoryDir, 'MEMORY.md'), 'x'.repeat(33));
  expectCode(() => readCodexMemoryFile('MEMORY.md', { env: f.env, maxBytes: 32 }), 'memory_file_too_large');
});

test('rejects a directory where a regular Markdown file is required', () => {
  const f = fixture();
  mkdirSync(join(f.memoryDir, 'skills', 'fake.md'), { recursive: true });
  expectCode(() => readCodexMemoryFile('skills/fake.md', { env: f.env }), 'invalid_path');
});

test('sensitive memory endpoints require loopback same-origin or the access token', () => {
  const base = { expectedToken: 'secret', localIps: ['192.168.1.5'] };
  assert.equal(isCodexMemoryRequestAllowed({ ...base, host: '127.0.0.1:7008', origin: 'http://127.0.0.1:7008' }), true);
  assert.equal(isCodexMemoryRequestAllowed({ ...base, host: 'evil.example:7008', origin: 'http://evil.example:7008' }), false);
  assert.equal(isCodexMemoryRequestAllowed({ ...base, host: '192.168.1.5:7008', origin: 'http://192.168.1.5:7008' }), true);
  assert.equal(isCodexMemoryRequestAllowed({ ...base, host: 'evil.example:7008', origin: 'http://evil.example:7008', token: 'secret' }), true);
  assert.equal(isCodexMemoryRequestAllowed({ ...base, host: '127.0.0.1:7008', origin: 'https://attacker.example' }), false);
});

test('memory directory metadata exposes only generated Markdown and its navigable trees', t => {
  const f = fixture(); t.after(() => rmSync(f.home, { recursive: true, force: true }));
  for (const name of ['MEMORY.md', 'memory_summary.md', 'raw_memories.md', 'notes.md', 'config.toml']) writeFileSync(join(f.memoryDir, name), name);
  for (const name of ['skills', 'rollout_summaries', 'private', '.hidden']) mkdirSync(join(f.memoryDir, name));
  mkdirSync(join(f.memoryDir, 'skills', 'nested'));
  writeFileSync(join(f.memoryDir, 'skills', 'nested', 'generated.md'), '# Generated');
  writeFileSync(join(f.memoryDir, 'skills', 'nested', 'internal.txt'), 'hidden');
  const root = listCodexMemoryDirectory('', { env: f.env });
  assert.equal(root.root, realpathSync(f.memoryDir)); assert.equal(root.exists, true);
  assert.deepEqual(new Set(root.entries.map(e => e.name)), new Set(['rollout_summaries', 'skills', 'MEMORY.md', 'memory_summary.md']));
  assert.deepEqual(root.entries.map(e => e.type), ['directory', 'directory', 'file', 'file']);
  const nested = listCodexMemoryDirectory('skills/nested', { env: f.env });
  assert.deepEqual(nested.entries, [{ name: 'generated.md', type: 'file', absPath: realpathSync(join(f.memoryDir, 'skills/nested/generated.md')) }]);
  assert.equal(readCodexMemoryFile('skills/nested/generated.md', { env: f.env }).content, '# Generated');
  for (const path of ['../', '/tmp', 'private', 'skills/.hidden', 'skills/../private', 'MEMORY.md', 'skills/'.repeat(34)]) {
    assert.throws(() => listCodexMemoryDirectory(path, { env: f.env }), { status: 400 });
  }
});

test('opening missing memory metadata creates neither native config nor memory directories', t => {
  const home = mkdtempSync(join(tmpdir(), 'cxv-memory-absent-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const config = join(home, 'not-created'), env = { CODEX_HOME: config };
  const result = listCodexMemoryDirectory('', { env });
  assert.equal(result.exists, false); assert.deepEqual(result.entries, []);
  assert.equal(existsSync(config), false);
  expectCode(() => listCodexMemoryDirectory('skills', { env }), 'memory_dir_missing');
});

test('memory listings reject descendant symlinks while preserving the native configured-root symlink', t => {
  const f = fixture(); t.after(() => rmSync(f.home, { recursive: true, force: true }));
  const actual = join(f.home, 'actual-memories'); mkdirSync(actual); mkdirSync(join(actual, 'skills'));
  writeFileSync(join(actual, 'MEMORY.md'), '# Real');
  writeFileSync(join(actual, 'skills', 'allowed.md'), '# Allowed');
  symlinkSync(join(actual, 'skills', 'allowed.md'), join(actual, 'skills', 'alias.md'));
  symlinkSync(join(actual, 'skills'), join(actual, 'rollout_summaries'), process.platform === 'win32' ? 'junction' : 'dir');
  rmSync(f.memoryDir, { recursive: true }); symlinkSync(actual, f.memoryDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(listCodexMemoryDirectory('', { env: f.env }).entries.map(e => e.name), ['skills', 'MEMORY.md']);
  assert.deepEqual(listCodexMemoryDirectory('skills', { env: f.env }).entries.map(e => e.name), ['allowed.md']);
  expectCode(() => listCodexMemoryDirectory('rollout_summaries', { env: f.env }), 'invalid_path');
  expectCode(() => readCodexMemoryFile('skills/alias.md', { env: f.env }), 'invalid_path');
});

test('memory listings hide generated-name hard links to private credentials', { skip: process.platform === 'win32' }, t => {
  const f = fixture();
  mkdirSync(CREDENTIAL_PATHS.root, { recursive: true, mode: 0o700 });
  const secret = join(CREDENTIAL_PATHS.root, 'memory-list-fixture'); writeFileSync(secret, 'synthetic', { mode: 0o600 });
  t.after(() => { rmSync(f.home, { recursive: true, force: true }); rmSync(secret, { force: true }); });
  linkSync(secret, join(f.memoryDir, 'MEMORY.md'));
  assert.deepEqual(listCodexMemoryDirectory('', { env: f.env }).entries, []);
});
