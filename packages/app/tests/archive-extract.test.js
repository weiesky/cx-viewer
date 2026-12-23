// Coverage target: /api/extract-archive in server.js +
// lib/archive-extract.js — the "Extract here" file-browser action (.zip only).
//
// This file covers:
//   normal extraction (subdirectories / UTF-8 Chinese names / empty dir entries / stats fields)
//   GBK file names (no UTF-8 flag) decoded correctly on disk
//   conflict: an on-disk same-name file → 409 + conflicts as zip-relative paths + zero writes
//   in-archive collisions: duplicate entries / case-fold duplicates / `a` file vs `a/b` → 409
//   zip slip: `../`, `/abs`, `C:`, backslash, `.. ` (trailing space) → 400 UNSAFE_ENTRY
//   symlink entries (externalFileAttributes S_IFLNK) → 400
//   pre-planted symlink dir inside destDir + zip with `sub/x.txt` → 400 and nothing escapes
//   encrypted entries (generalPurposeBitFlag bit0) → 400 ENCRYPTED
//   declared size over the limit → 413 ZIP_BOMB
//   endpoint level: non-.zip → 415; missing → 404; `..` → 400; bad zip → 400 INVALID_ZIP
//   the response body never leaks an absolute server path
//
// Every zip fixture is hand-built (zlib.deflateRawSync + hand-assembled local/central
// headers) so no new dependency is introduced; the symlink/encrypted cases need direct
// control over the externalFileAttributes/flags fields.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync,
  symlinkSync, lstatSync, statSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateRawSync } from 'node:zlib';
import crc32 from 'yauzl/crc32.js';

const tmpDir = mkdtempSync(join(tmpdir(), 'cxv-extract-'));
const projectDir = join(tmpDir, 'project');
mkdirSync(projectDir);
Object.assign(process.env, { HOME: tmpDir, CODEX_HOME: join(projectDir, 'codex'), CXV_LOG_DIR: join(tmpDir, 'state'),
  CXV_PROJECT_DIR: projectDir, CXV_TEST: '1', CXV_WORKSPACE_MODE: '1', CXV_CLI_MODE: '1',
  CXV_START_PORT: '21340', CXV_MAX_PORT: '21349' });
const server = await import('../server.js');

// ── Minimal zip builder ─────────────────────────────────────────────────────
// entry: { name (Buffer|string), data (Buffer|string|null=directory), dir,
//          method (0=store 8=deflate), flags, attr, declaredSize? (lying size) }
function u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; }

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, 'utf8');
    const data = e.data == null ? Buffer.alloc(0) : (Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8'));
    const method = e.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(data) : data;
    const flags = e.flags ?? 0;
    const crc = crc32(data);
    const declaredSize = e.declaredSize ?? data.length;
    const declaredCompressed = e.declaredCompressed ?? compressed.length;
    const attr = e.attr ?? 0;
    const dosTime = 0; const dosDate = 0x21; // 1980-01-01

    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(flags), u16(method), u16(dosTime), u16(dosDate),
      u32(crc), u32(compressed.length), u32(data.length),
      u16(nameBuf.length), u16(0), nameBuf,
    ]);
    const central = Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u16(dosTime), u16(dosDate),
      u32(crc), u32(declaredCompressed), u32(declaredSize),
      u16(nameBuf.length), u16(0), u16(0), u16(0), u16(0),
      u32(attr), u32(offset), nameBuf,
    ]);
    locals.push(local, compressed);
    centrals.push(central);
    offset += local.length + compressed.length;
  }
  const cdStart = offset;
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
    u32(cd.length), u32(cdStart), u16(0),
  ]);
  return Buffer.concat([...locals, cd, eocd]);
}

// Each case gets its own subdirectory to avoid cross-contamination; returns { dir, zipPath }
let caseSeq = 0;
function makeCase(zipName = 'a.zip') {
  const dir = join(projectDir, `case-${caseSeq++}`);
  mkdirSync(dir, { recursive: true });
  return { dir, zipPath: join(dir, zipName) };
}
function relOf(zipPath) {
  return zipPath.slice(projectDir.length + 1).split(join('x')[0] === '/' ? '/' : '\\').join('/');
}

before(async () => { await server.startViewer(); });
after(async () => {
  await server.stopViewer();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('POST /api/extract-archive', () => {
  async function extract(body, query = '') {
    const r = await fetch('http://127.0.0.1:' + server.getPort() + '/api/extract-archive' + query, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const raw = await r.text();
    return { status: r.status, raw, data: JSON.parse(raw) };
  }

  it('preserves competing writes and refuses target mode and private destinations', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([{ name: 'name.txt', data: 'keep' }]));
    const body = { path: relOf(zipPath) };
    assert.equal((await extract(body, '?kind=skill')).status, 400);
    const results = await Promise.all([extract(body), extract(body)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal(readFileSync(join(dir, 'name.txt'), 'utf8'), 'keep');
    writeFileSync(join(projectDir, 'private.zip'), buildZip([{ name: 'safe' }, { name: 'codex/auth.json', data: 'x' }]));
    assert.equal((await extract({ path: 'private.zip' })).status, 403);
    assert.equal(existsSync(join(projectDir, 'safe')), false);
  });

  it('normal extraction: subdirs + UTF-8 Chinese name + empty dir entry + stats fields', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([
      { name: 'hello.txt', data: 'hello world' },
      { name: 'sub/nested.txt', data: 'nested content' },
      { name: 'emptydir/', dir: true, data: null },
      { name: '中文.txt', data: '中文内容', flags: 0x800 },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.files, 3);
    assert.equal(r.data.dirs, 1);
    assert.ok(r.data.bytes > 0);
    assert.equal(readFileSync(join(dir, 'hello.txt'), 'utf8'), 'hello world');
    assert.equal(readFileSync(join(dir, 'sub/nested.txt'), 'utf8'), 'nested content');
    assert.equal(readFileSync(join(dir, '中文.txt'), 'utf8'), '中文内容');
    assert.ok(existsSync(join(dir, 'emptydir')));
  });

  it('accepts a directory entry after its child and checks multi-chunk contents', async () => {
    const { dir, zipPath } = makeCase();
    const data = Buffer.alloc(256 * 1024, 65);
    writeFileSync(zipPath, buildZip([{ name: 'sub/data', data }, { name: 'sub/' }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw);
    assert.deepEqual(readFileSync(join(dir, 'sub/data')), data);
  });

  it('rolls back all files on same-size corruption', async () => {
    const { dir, zipPath } = makeCase();
    const zip = buildZip([{ name: 'first', data: 'ok' }, { name: 'bad', data: 'payload', method: 0 }]);
    zip[zip.indexOf('payload')] ^= 1;
    writeFileSync(zipPath, zip);
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 400, r.raw);
    assert.equal(r.data.code, 'INVALID_ZIP');
    assert.ok(!existsSync(join(dir, 'first')));
    assert.ok(!existsSync(join(dir, 'bad')));
  });

  it('refuses a ZIP symlink pointing to a different extraction directory', async () => {
    const target = makeCase();
    const { zipPath } = makeCase();
    writeFileSync(target.zipPath, buildZip([{ name: 'unexpected', data: 'x' }]));
    symlinkSync(target.zipPath, zipPath);
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 400, r.raw);
    assert.ok(!existsSync(join(target.dir, 'unexpected')));
  });

  it('GBK file name (no UTF-8 flag) decodes correctly on disk', async () => {
    const { dir, zipPath } = makeCase();
    // GBK bytes for "中文名.txt"
    const gbkName = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xc3, 0xfb, 0x2e, 0x74, 0x78, 0x74]);
    writeFileSync(zipPath, buildZip([{ name: gbkName, data: 'gbk content', flags: 0 }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw);
    assert.equal(readFileSync(join(dir, '中文名.txt'), 'utf8'), 'gbk content');
  });

  it('existing on-disk same-name file → 409 + conflicts as relative paths + zero writes', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(join(dir, 'dup.txt'), 'old');
    writeFileSync(zipPath, buildZip([
      { name: 'new.txt', data: 'new' },
      { name: 'dup.txt', data: 'overwrite attempt' },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 409, r.raw);
    assert.equal(r.data.code, 'CONFLICT');
    assert.deepEqual(r.data.conflicts, ['dup.txt']);
    // Relative path, not absolute; validate-then-write means new.txt must NOT land.
    assert.ok(!String(r.data.conflicts[0]).startsWith('/'));
    assert.equal(readFileSync(join(dir, 'dup.txt'), 'utf8'), 'old');
    assert.ok(!existsSync(join(dir, 'new.txt')));
  });

  it('in-archive duplicate entries → 409; case-fold duplicates → 409', async () => {
    const a = makeCase();
    writeFileSync(a.zipPath, buildZip([{ name: 'x.txt', data: '1' }, { name: 'x.txt', data: '2' }]));
    const ra = await extract({ path: relOf(a.zipPath) });
    assert.equal(ra.status, 409, ra.raw);
    assert.equal(ra.data.code, 'CONFLICT');
    assert.ok(!existsSync(join(a.dir, 'x.txt')));

    const b = makeCase();
    writeFileSync(b.zipPath, buildZip([{ name: 'A.txt', data: '1' }, { name: 'a.txt', data: '2' }]));
    const rb = await extract({ path: relOf(b.zipPath) });
    assert.equal(rb.status, 409, rb.raw);
    assert.equal(rb.data.code, 'CONFLICT');
  });

  it('`a` as a file and `a/b` as an entry → 409 (ENOTDIR caught upfront)', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([
      { name: 'a', data: 'file a' },
      { name: 'a/b.txt', data: 'nested' },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 409, r.raw);
    assert.equal(r.data.code, 'CONFLICT');
    assert.ok(!existsSync(join(dir, 'a')));
  });

  it('zip-slip shapes: ../, /abs, C:, backslash, `.. ` trailing space → 400', async () => {
    const cases = [
      ['../evil.txt', 0],
      ['/abs.txt', 0],
      ['sub/../../evil.txt', 0],
      ['C:/evil.txt', 0],
      ['a\\evil.txt', 0],          // strictFileNames rejects backslash
      ['sub/.. /evil.txt', 0],     // Windows trailing-space escape
      ['.git/hooks/x', 0],         // protected directory
      ['node_modules/pkg/x.js', 0],
    ];
    for (const [name] of cases) {
      const { dir, zipPath } = makeCase();
      writeFileSync(zipPath, buildZip([{ name, data: 'evil' }]));
      const r = await extract({ path: relOf(zipPath) });
      assert.equal(r.status, 400, `entry ${JSON.stringify(name)}: ${r.raw}`);
      assert.equal(r.data.code, 'UNSAFE_ENTRY', String(name));
      assert.ok(!existsSync(join(projectDir, 'evil.txt')), String(name));
      assert.ok(!existsSync(join(dir, 'evil.txt')), String(name));
    }
  });

  it('symlink entry → 400 UNSAFE_ENTRY', async () => {
    const { zipPath } = makeCase();
    // S_IFLNK << 16
    const attr = (0o120000 << 16) >>> 0;
    writeFileSync(zipPath, buildZip([{ name: 'link', data: '/etc/passwd', attr, method: 0 }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 400, r.raw);
    assert.equal(r.data.code, 'UNSAFE_ENTRY');
  });

  it('pre-planted symlink dir in destDir + zip with sub/x.txt → 400 and nothing escapes', async () => {
    const { dir, zipPath } = makeCase();
    const outside = join(tmpDir, 'outside');
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, join(dir, 'sub'), 'dir');
    writeFileSync(zipPath, buildZip([{ name: 'sub/x.txt', data: 'escaped' }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 400, r.raw);
    assert.equal(r.data.code, 'UNSAFE_ENTRY');
    assert.ok(!existsSync(join(outside, 'x.txt')));
    assert.ok(lstatSync(join(dir, 'sub')).isSymbolicLink());
  });

  it('encrypted entry (flag bit0) → 400 ENCRYPTED', async () => {
    const { zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([{ name: 'secret.txt', data: 's', flags: 0x1 }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 400, r.raw);
    assert.equal(r.data.code, 'ENCRYPTED');
  });

  it('declared size over the per-entry limit → 413 ZIP_BOMB', async () => {
    const { zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([
      { name: 'big.txt', data: 'small', declaredSize: 9 * 1024 * 1024 },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 413, r.raw);
    assert.equal(r.data.code, 'ZIP_BOMB');
  });

  it('non-.zip → 415; missing → 404; `..` → 400; corrupt zip → 400 INVALID_ZIP', async () => {
    const notZip = await extract({ path: 'readme.tar' });
    assert.equal(notZip.status, 415);
    assert.equal(notZip.data.code, 'NOT_ZIP');

    const missing = await extract({ path: 'nope.zip' });
    assert.equal(missing.status, 404);
    assert.equal(missing.data.code, 'NOT_FOUND');

    const traversal = await extract({ path: '../a.zip' });
    assert.equal(traversal.status, 400);

    const { zipPath } = makeCase();
    writeFileSync(zipPath, Buffer.from('this is not a zip file at all, just text'));
    const bad = await extract({ path: relOf(zipPath) });
    assert.equal(bad.status, 400, bad.raw);
    assert.equal(bad.data.code, 'INVALID_ZIP');
  });

  it('error responses never leak an absolute server path', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(join(dir, 'dup.txt'), 'old');
    writeFileSync(zipPath, buildZip([{ name: 'dup.txt', data: 'x' }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 409);
    assert.ok(!r.raw.includes(projectDir), `response leaks absolute path: ${r.raw}`);
    assert.ok(!r.raw.includes(tmpDir), `response leaks tmp path: ${r.raw}`);
  });

  it('INVALID_ZIP on an unreadable archive does not leak the absolute path', async () => {
    // openPromise failure messages embed the absolute path (EACCES/ENOENT); the
    // handler must return a fixed, code-only message instead.
    const { zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([{ name: 'x.txt', data: 'x' }]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw); // control: the fixture itself is valid
    const truncated = join(projectDir, `trunc-${caseSeq}.zip`);
    writeFileSync(truncated, readFileSync(zipPath).subarray(0, 8)); // too short for EOCD
    const bad = await extract({ path: relOf(truncated) });
    assert.equal(bad.status, 400, bad.raw);
    assert.equal(bad.data.code, 'INVALID_ZIP');
    assert.ok(!bad.raw.includes(projectDir), `INVALID_ZIP leaks absolute path: ${bad.raw}`);
  });

  it('declared-size lie (deflate, actual > declared) → 413 ZIP_BOMB and rollback', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([
      { name: 'first.txt', data: 'written before the bomb' },
      // Local header carries the real compressed block; the central directory
      // lies about uncompressedSize, so yauzl validateEntrySizes aborts mid-write.
      { name: 'liar.txt', data: Buffer.alloc(2 * 1024 * 1024, 65), declaredSize: 1 },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 413, r.raw);
    assert.equal(r.data.code, 'ZIP_BOMB');
    // Mid-pass failure must roll back the file written before the lying entry.
    assert.ok(!existsSync(join(dir, 'first.txt')), 'partial first.txt must be rolled back');
    assert.ok(!existsSync(join(dir, 'liar.txt')), 'partial liar.txt must be removed');
  });

  it('rollback removes created ancestors while keeping an existing empty parent', async () => {
    const { dir, zipPath } = makeCase();
    mkdirSync(join(dir, 'kept'));
    writeFileSync(zipPath, buildZip([
      { name: 'kept/new/leaf/ok.txt', data: 'ok' },
      { name: 'kept/empty/', dir: true, data: null },
      { name: 'kept/new/error.txt', data: Buffer.alloc(4096, 65), declaredSize: 1 },
    ]));
    assert.equal((await extract({ path: relOf(zipPath) })).status, 413);
    assert.ok(statSync(join(dir, 'kept')).isDirectory());
    assert.equal(existsSync(join(dir, 'kept/new')), false);
    assert.equal(existsSync(join(dir, 'kept/empty')), false);
  });

  it('dangling-symlink conflict preserves link and prevents earlier writes', async () => {
    const { dir, zipPath } = makeCase();
    symlinkSync(join(dir, 'nonexistent-target'), join(dir, 'dangling.txt'));
    writeFileSync(zipPath, buildZip([
      { name: 'written-first.txt', data: 'a' },
      { name: 'dangling.txt', data: 'b' },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 409, r.raw);
    assert.equal(r.data.code, 'CONFLICT');
    assert.ok(lstatSync(join(dir, 'dangling.txt')).isSymbolicLink());
    assert.ok(!existsSync(join(dir, 'written-first.txt')), 'written-first.txt must be rolled back');
  });

  it('file-vs-dir collision in the reverse order (`a/b` then `a`) → 409', async () => {
    const { dir, zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([
      { name: 'a/b.txt', data: 'nested' },
      { name: 'a', data: 'file a' },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 409, r.raw);
    assert.equal(r.data.code, 'CONFLICT');
    assert.ok(!existsSync(join(dir, 'a')));
  });

  it('directory entry without a trailing slash (S_IFDIR mode) is not written as a file', async () => {
    const { dir, zipPath } = makeCase();
    const sIfDir = (0o040000 << 16) >>> 0;
    writeFileSync(zipPath, buildZip([
      { name: 'bare-dir', data: null, attr: sIfDir },
      { name: 'bare-dir/child.txt', data: 'child' },
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw);
    assert.ok(statSync(join(dir, 'bare-dir')).isDirectory(), 'bare-dir must be a directory');
    assert.equal(readFileSync(join(dir, 'bare-dir/child.txt'), 'utf8'), 'child');
  });

  it('empty zip → 200 with zero stats', async () => {
    const { zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw);
    assert.deepEqual(r.data, { ok: true, files: 0, dirs: 0, bytes: 0 });
  });

  it('bytes stat is the exact sum of uncompressed sizes', async () => {
    const { zipPath } = makeCase();
    writeFileSync(zipPath, buildZip([
      { name: 'a.txt', data: 'hello world' },          // 11
      { name: 'sub/b.txt', data: 'nested content' },   // 14
      { name: '中文.txt', data: '中文内容', flags: 0x800 }, // 12
    ]));
    const r = await extract({ path: relOf(zipPath) });
    assert.equal(r.status, 200, r.raw);
    assert.equal(r.data.bytes, 11 + 14 + 12);
  });
});
