import { createHash } from 'node:crypto';
import { closeSync, createReadStream, fstatSync, lstatSync, read, readSync, watch } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { promisify } from 'node:util';

import { sameWireArchive } from '@cxv/core/log-v2/wire-schema';
import { resolveV2SessionFile } from './archive-scanner.js';
import { readShardLayout, timelinePartPath } from './shards.js';
import { openRegularFileNoFollow, sha256, stableJsonStringify } from './storage.js';
import { appendedThrough, confirmsAppend, fileId, fileStamp } from './timeline-version.js';

export const SNAPSHOT_CHANGED = 'CXV_LOG_V2_SNAPSHOT_CHANGED';
const RESET = 'CXV_LOG_V2_WIRE_RESET_REQUIRED';
const CHUNK = 256 * 1024;
const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
const SYNC_ATTEMPTS = 6;
const ASYNC_ATTEMPTS = 20;
const readAsync = promisify(read);

export function archiveIdentity(manifest) {
  const generation = sha256(stableJsonStringify({
    projectId: manifest.projectId,
    sessionId: manifest.sessionId,
    sessionSeq: manifest.sessionSeq,
    rootThreadId: manifest.rootThreadId,
    createdAt: manifest.createdAt,
  }));
  return Object.freeze({ projectId: manifest.projectId, sessionId: manifest.sessionId, generation });
}

function fail(code, reason) {
  throw Object.assign(new Error('V2 timeline changed: ' + reason), { code });
}

const statFile = path => lstatSync(path, { bigint: true });
const cutsHash = layout => layout.activePart ? sha256(stableJsonStringify(layout.cuts)) : 'root';

function tailHash(source, bytes) {
  const length = Math.min(4096, bytes);
  const buffer = Buffer.allocUnsafe(length);
  if (length && readSync(source.fd, buffer, 0, length, bytes - length) !== length) fail(source.code, 'short tail');
  return sha256(buffer);
}

export function prefixHash(source, length) {
  const hash = createHash('sha256');
  if (length) {
    const buffer = Buffer.allocUnsafe(Math.min(CHUNK, length));
    for (let offset = 0; offset < length;) {
      const n = readSync(source.fd, buffer, 0, Math.min(buffer.length, length - offset), offset);
      if (!n) fail(source.code, 'short prefix');
      hash.update(buffer.subarray(0, n));
      offset += n;
    }
  }
  return hash;
}

// Wire v2 fileVersion is opaque. Bind the observed stamp and shard cuts to
// exactly the committed bytes, never an incomplete line or a later suffix.
function versionFor(hash, stamp, cuts) {
  const metadata = stamp + ':' + cuts;
  return metadata + ':' + hash.copy().update(metadata).digest('hex');
}

export function timelineIdentity(source, bytes) {
  if (bytes > source.fileSize) fail(source.code, 'truncated');
  return {
    fileId: fileId(source.stat),
    fileVersion: versionFor(source.hash, fileStamp(source.stat), source.cuts),
    tailHash: tailHash(source, bytes),
  };
}

function checkVersion(source, stat, cursor) {
  if (fileId(stat) !== cursor.fileId) fail(source.code, 'replaced');
  const [mtime, ctime, size, cuts] = (cursor.fileVersion || '').split(':');
  if (cuts !== source.cuts) fail(source.code, 'shard cut');
  const bytes = Number(stat.size);
  if (!Number.isSafeInteger(Number(size)) || !Number.isSafeInteger(bytes)) fail(source.code, 'invalid size');
  if (bytes < cursor.timelineBytes || bytes < Number(size)) fail(source.code, 'truncated');
  const stamp = [mtime, ctime, size].join(':');
  if (bytes === Number(size) && fileStamp(stat) !== stamp) fail(source.code, 'rewritten');
  return stamp;
}

function verifyLayout(source) {
  const { sessionDir, logDir, file, archive, cuts, code } = source;
  const before = statFile(join(sessionDir, 'manifest.json'));
  const target = resolveV2SessionFile(logDir, file);
  if (target.sessionDir !== sessionDir || !sameWireArchive(archive, archiveIdentity(target.manifest))
      || cutsHash(readShardLayout(sessionDir, target.manifest)) !== cuts) fail(code, 'archive or shard layout');
  return before;
}

function verifyTarget(source, before = verifyLayout(source)) {
  const { sessionDir, part, code } = source;
  const pathStat = statFile(timelinePartPath(sessionDir, part));
  const stat = fstatSync(source.fd, { bigint: true });
  const after = statFile(join(sessionDir, 'manifest.json'));
  if (fileId(before) !== fileId(after) || fileStamp(before) !== fileStamp(after)) fail(code, 'manifest replaced');
  if (!pathStat.isFile() || fileId(pathStat) !== fileId(stat)) fail(code, 'path replaced');
  checkProgress(source, pathStat, stat);
  return stat;
}

function checkProgress(source, before, after) {
  if (after.size < before.size) fail(source.code, 'truncated during check');
  if (after.size === before.size && fileStamp(after) !== fileStamp(before)) fail(source.code, 'rewritten during check');
  return after.size > before.size;
}

function openTimeline(logDir, file, part, code) {
  const { sessionDir, manifest } = resolveV2SessionFile(logDir, file);
  const layout = readShardLayout(sessionDir, manifest);
  part ??= layout.activePart;
  if (!Number.isSafeInteger(part) || part < 0 || part > layout.activePart) throw new TypeError('invalid V2 snapshot part');
  const path = timelinePartPath(sessionDir, part);
  const fd = openRegularFileNoFollow(path, sessionDir);
  try {
    const stat = fstatSync(fd, { bigint: true });
    const fileSize = Number(stat.size);
    if (!Number.isSafeInteger(fileSize)) fail(code, 'invalid size');
    return {
      logDir, file, sessionDir, layout, part, path, fd, stat, fileSize, code,
      archive: archiveIdentity(manifest), cuts: cutsHash(layout),
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export function withTimeline(logDir, file, part, code, read) {
  const source = openTimeline(logDir, file, part, code);
  try { return read(source); }
  finally { closeSync(source.fd); }
}

function checkCursor(source, cursor) {
  if (!sameWireArchive(cursor.archive, source.archive)) fail(source.code, 'generation');
  const stamp = checkVersion(source, source.stat, cursor);
  if (tailHash(source, cursor.timelineBytes) !== cursor.tailHash) fail(source.code, 'tail');
  return stamp;
}

function checkPrefix(source, cursor, hash, stamp) {
  if (versionFor(hash, stamp, source.cuts) !== cursor.fileVersion) fail(source.code, 'committed prefix');
}

export function verifyReplayedCursor(source, cursor) {
  if (!cursor?.fileId) return;
  const stamp = checkCursor(source, cursor);
  checkPrefix(source, cursor, source.hash, stamp);
}

export function startTimeline(source, cursor = null, prefix, appended) {
  if (!cursor || !cursor.fileId) {
    if (cursor && (!sameWireArchive(cursor.archive, source.archive) || cursor.timelineBytes)) fail(source.code, 'missing identity');
    source.hash = createHash('sha256');
    return;
  }
  const stamp = checkCursor(source, cursor);
  const current = fileStamp(source.stat);
  // Only the long-lived worker retains a running hash. A missing link in
  // the local writer's receipts (including another process) rechecks bytes.
  source.hash = prefix?.version === cursor.fileVersion && (current === stamp || current === appended)
    ? prefix.hash.copy() : prefixHash(source, cursor.timelineBytes);
  checkPrefix(source, cursor, source.hash, stamp);
}

// Most growth needs just a streaming comparison, or a receipt chain for
// the portion that was appended during the last comparison.
function* prefixChecks(source, cursor, allowReceipt, pending) {
  let stat = verifyTarget(source);
  checkProgress(source, source.stat, stat);
  const stamp = checkVersion(source, stat, cursor);
  if (fileStamp(stat) === stamp) return;
  let before;
  // Oversized prefixes stay on the bounded-memory streaming path.
  const passes = cursor.timelineBytes > MAX_CAPTURE_BYTES ? 3 : 2;
  for (let pass = 0; pass < passes; pass++) {
    if (allowReceipt && fileStamp(stat) === appendedThrough(cursor)) return;
    before = stat;
    yield stamp;
    stat = verifyTarget(source);
    if (!checkProgress(source, before, stat)) return;
  }
  const gap = { fileId: cursor.fileId, before: fileStamp(before), after: fileStamp(stat) };
  if (confirmsAppend(gap)) return;
  // Only the worker's parent can check local writer receipts. Pass the
  // original cursor and last observation, never the timeline contents.
  Object.assign(pending, { gap, cursor, stamp, part: source.part, size: stat.size, code: source.code });
}

// A different process cannot supply receipts. Shorten the interval which
// must be stable to the copy itself, then hash the private bytes separately.
// Neither the end of the file nor a partial line advances the cursor.
function* stableCopy(source, check, bytes, paced = false) {
  const attempts = paced ? ASYNC_ATTEMPTS : SYNC_ATTEMPTS;
  const { size, gap } = check;
  const manifest = verifyLayout(source);
  let last = source.stat;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (paced && attempt >= 2) yield null; // Align the next read with a write.
    const before = fstatSync(source.fd, { bigint: true });
    checkProgress(source, last, before);
    if (before.size < size || (before.size === size && fileStamp(before) !== gap.after)) {
      fail(source.code, 'changed before prefix capture');
    }
    yield bytes;
    last = verifyTarget(source, manifest);
    if (!checkProgress(source, before, last)) {
      source.capturedAt = last;
      return;
    }
  }
  fail(source.code, 'unverified growth during prefix comparison');
}

function verifyCopy(source, check, hash) {
  checkPrefix(source, check.cursor, hash, check.stamp);
  // The copy fixes the observation point. Hashing it may yield to the
  // event loop. Later appends belong to the next read, but rotation,
  // replacement, truncation and same-size edits still invalidate this one.
  checkProgress(source, source.capturedAt, verifyTarget(source));
}

export function finishTimeline(source, cursor, pending = null, allowReceipt = false) {
  const check = pending ?? {};
  for (const stamp of prefixChecks(source, cursor, allowReceipt, check)) {
    checkPrefix(source, cursor, prefixHash(source, cursor.timelineBytes), stamp);
  }
  if (pending || !check.gap) return;
  if (cursor.timelineBytes > MAX_CAPTURE_BYTES) fail(source.code, 'unverified growth during prefix comparison');
  const copy = Buffer.allocUnsafe(cursor.timelineBytes);
  for (const bytes of stableCopy(source, check, copy)) {
    if (readSync(source.fd, bytes, 0, bytes.length, 0) !== bytes.length) fail(source.code, 'short prefix');
  }
  verifyCopy(source, check, createHash('sha256').update(copy));
}

export function assertV2WireCursorFile(logDir, file, cursor) {
  if (!cursor?.fileId && !cursor?.tailHash) return;
  withTimeline(logDir, file, null, RESET, source => {
    checkCursor(source, cursor);
    finishTimeline(source, cursor, null, true);
  });
}

// A notification is only a scheduling hint, never evidence of an append.
// If notifications are unavailable or the writer stopped, retry promptly.
function nextWrite(path) {
  return new Promise(resolve => {
    let watcher, timer;
    const done = () => {
      clearTimeout(timer);
      watcher?.close();
      resolve();
    };
    try {
      watcher = watch(path, { persistent: false }, done);
      watcher.on('error', done);
      timer = setTimeout(done, 3);
    } catch { done(); }
  });
}

async function readCopy(source, bytes) {
  const width = Math.max(CHUNK, Math.ceil(bytes.length / 4));
  // Read disjoint ranges of the same fd into one buffer. Even on error,
  // wait for every read before closing the fd or retrying the copy.
  const reads = [];
  for (let i = 0; i < bytes.length; i += width) {
    const length = Math.min(width, bytes.length - i);
    reads.push(readAsync(source.fd, bytes, i, length, i).then(({ bytesRead }) => {
      if (bytesRead !== length) fail(source.code, 'short prefix');
    }));
  }
  for (const result of await Promise.allSettled(reads)) {
    if (result.status === 'rejected') throw result.reason;
  }
}

// Keep one exceptional copy in flight on the HTTP thread. Independent
// handles do not share bytes, state or failures.
let captureTail = Promise.resolve();
let scratch;
let releaseScratch;

function confirmGrowth(source, check, signal) {
  const task = captureTail.then(async () => {
    signal?.throwIfAborted();
    const length = check.cursor.timelineBytes;
    if (length > MAX_CAPTURE_BYTES) fail(source.code, 'unverified growth during prefix comparison');
    // Only clean memory can be reused in a burst, never bytes from another
    // archive. Drop the buffer after errors, cancellation or one idle second.
    clearTimeout(releaseScratch);
    const storage = scratch?.length >= length ? scratch
      : Buffer.alloc(Math.ceil(length / CHUNK) * CHUNK);
    scratch = null;
    const copy = storage.subarray(0, length);
    for (const bytes of stableCopy(source, check, copy, true)) {
      signal?.throwIfAborted();
      if (bytes) await readCopy(source, bytes);
      else await nextWrite(source.path);
    }
    const hash = createHash('sha256');
    for (let offset = 0; offset < copy.length; offset += CHUNK) {
      if (offset) await setImmediate();
      signal?.throwIfAborted();
      const part = copy.subarray(offset, offset + CHUNK);
      hash.update(part);
      part.fill(0);
    }
    verifyCopy(source, check, hash);
    scratch = storage;
    releaseScratch = setTimeout(() => { scratch = null; }, 1000);
    releaseScratch.unref?.();
  });
  captureTail = task.catch(() => {});
  return task;
}

// A worker's fd is closed by the time its result arrives. Reopen only the
// selected part and bind it to the same archive, file and frozen watermark.
export async function confirmWorkerGrowth(logDir, file, check, signal) {
  signal?.throwIfAborted();
  const source = openTimeline(logDir, file, check.part, check.code);
  try {
    checkCursor(source, check.cursor);
    await confirmGrowth(source, check, signal);
  } finally {
    closeSync(source.fd);
  }
}

// Recheck after the worker has returned. Unknown growth can require a large
// byte comparison, so keep that I/O off the HTTP event loop.
export async function verifyV2WireCursorFile(logDir, file, cursor, code = RESET) {
  const source = openTimeline(logDir, file, null, code);
  try {
    checkCursor(source, cursor);
    const check = {};
    for (const stamp of prefixChecks(source, cursor, true, check)) {
      const hash = createHash('sha256');
      if (cursor.timelineBytes) {
        const stream = createReadStream(null, { fd: source.fd, autoClose: false,
          start: 0, end: cursor.timelineBytes - 1, highWaterMark: CHUNK });
        for await (const chunk of stream) hash.update(chunk);
      }
      checkPrefix(source, cursor, hash, stamp);
    }
    if (check.gap) await confirmGrowth(source, check);
  } finally {
    closeSync(source.fd);
  }
}
