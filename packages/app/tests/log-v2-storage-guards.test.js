import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  atomicWriteJsonSync, readContentObjectSync, readJsonReferenceSync, stableJsonStringify,
  verifyContentHashesSync, withFileLockSync, writeContentObjectSync,
} from '../lib/log-v2/storage.js';

const DIGEST = `sha256:${'0'.repeat(64)}`;

test('checkpoint checks match full reads across UTF-8, chunk boundaries and legacy whitespace', t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-chunk-verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const chunk = 128 * 1024;
  for (const value of ['small', 'x'.repeat(chunk - 3), 'x'.repeat(chunk - 2),
    'x'.repeat(chunk - 2) + '🐾 中文' + ' '.repeat(chunk + 5) + 'end']) {
    const ref = writeContentObjectSync(root, value, { durable: false });
    const file = join(root, ref.path);
    const json = stableJsonStringify(value);
    for (const suffix of ['\n', '', '\r\n', '\t'.repeat(chunk + 1) + '\u3000\n']) {
      writeFileSync(file, json + suffix);
      assert.equal(readContentObjectSync(root, ref), value);
      verifyContentHashesSync(root, [ref.hash]);
    }
    for (const bad of [json.slice(0, -1), json + '\nX', json.replace('x', 'z') + 'bad']) {
      writeFileSync(file, bad);
      assert.throws(() => readContentObjectSync(root, ref), /checksum mismatch/);
      assert.throws(() => verifyContentHashesSync(root, [ref.hash]), /checksum mismatch/);
    }
  }
  assert.throws(() => verifyContentHashesSync(root, ['../other']), /invalid content object reference/);
});

test('checkpoint checks reject a symlink even when the target content matches', { skip: process.platform === 'win32' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-verify-links-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ref = writeContentObjectSync(root, { ok: true }, { durable: false });
  const file = join(root, ref.path);
  renameSync(file, file + '.original');
  symlinkSync(file + '.original', file);
  assert.throws(() => verifyContentHashesSync(root, [ref.hash]), /unsafe V2 file/);
});

test('chunked stats writes match canonical bytes and do not publish partial output', t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-storage-stats-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'cache.json');
  const stats = {
    summary: { count: 0, complete: true },
    files: { 'a"b': { preview: ['中文😀\n"\\'.repeat(16000), '', null, 'tail'] } },
    models: { z: 3, 10: 1, 2: 4, a: 2 },
  };
  const expected = stableJsonStringify(stats) + '\n';
  atomicWriteJsonSync(file, stats, { chunked: true });
  assert.equal(readFileSync(file, 'utf8'), expected);
  assert.throws(() => atomicWriteJsonSync(file, { ...stats, z: Infinity }, { chunked: true }), /finite/);
  assert.equal(readFileSync(file, 'utf8'), expected);
  assert.deepEqual(readdirSync(root), ['cache.json']);
});

test('JSONL references are bounded against file size before allocation', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-storage-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'records.jsonl');
  writeFileSync(file, '{}\n');

  assert.throws(() => readJsonReferenceSync(file, {
    offset: 0,
    length: 65 * 1024 * 1024,
    checksum: DIGEST,
  }), /reference is too large/);
  assert.throws(() => readJsonReferenceSync(file, {
    offset: 100,
    length: 1,
    checksum: DIGEST,
  }), /truncated JSONL reference/);
});

test('a live lock owner is never displaced only because the lock is old', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-lock-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, '.append.lock');
  writeFileSync(lock, JSON.stringify({ pid: process.pid, createdAt: new Date(0).toISOString() }));
  utimesSync(lock, new Date(0), new Date(0));

  assert.throws(() => withFileLockSync(lock, () => {}, { timeoutMs: 5, staleMs: 1 }), /timed out acquiring/);
  assert.equal(existsSync(lock), true);
});

test('an old malformed lock still uses the age fallback', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-lock-fallback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, '.append.lock');
  writeFileSync(lock, 'legacy-owner');
  utimesSync(lock, new Date(0), new Date(0));

  let ran = false;
  withFileLockSync(lock, () => { ran = true; }, { timeoutMs: 20, staleMs: 1 });
  assert.equal(ran, true);
  assert.equal(existsSync(lock), false);
});

test('a stale-lock reclaim guard prevents a competing acquisition', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-lock-reclaim-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lock = join(root, '.append.lock');
  writeFileSync(`${lock}.reclaim`, JSON.stringify({ pid: process.pid }));
  assert.throws(
    () => withFileLockSync(lock, () => {}, { timeoutMs: 5, staleMs: 1 }),
    /timed out acquiring/,
  );
  assert.equal(existsSync(`${lock}.reclaim`), true);
  assert.equal(existsSync(lock), false);
});
