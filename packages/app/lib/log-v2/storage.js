import crypto from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { recordAppend } from './timeline-version.js';

const JSONL_SCAN_CHUNK_BYTES = 1024 * 1024;
const MAX_JSONL_REFERENCE_BYTES = 64 * 1024 * 1024;
const LOCK_WAIT_ARRAY = new Int32Array(new SharedArrayBuffer(4));

export function fsyncDirectorySync(directoryPath) {
  let fd = null;
  try {
    fd = openSync(directoryPath, 'r');
    fsyncSync(fd);
  } catch (error) {
    // Windows does not provide POSIX directory fsync semantics. Keep file
    // fsync strict, but do not make durable mode unusable solely because the
    // platform rejects opening/syncing a directory handle.
    if (process.platform !== 'win32'
        || !['EACCES', 'EPERM', 'EISDIR', 'EINVAL', 'ENOTSUP'].includes(error?.code)) throw error;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function assertNoSymlinkComponents(rootDir, filePath) {
  if (!rootDir) return;
  const rel = relative(rootDir, filePath);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) {
    throw new Error('V2 file escapes its archive');
  }
  let current = rootDir;
  const parts = rel.split(sep);
  for (let index = 0; index < parts.length - 1; index++) {
    current = join(current, parts[index]);
    const stat = lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`unsafe V2 path component: ${current}`);
  }
}

export function openRegularFileNoFollow(filePath, rootDir = null) {
  assertNoSymlinkComponents(rootDir, filePath);
  const before = lstatSync(filePath);
  if (before.isSymbolicLink() || !before.isFile()) throw new Error(`unsafe V2 file: ${filePath}`);
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
  const fd = openSync(filePath, flags);
  try {
    const after = fstatSync(fd);
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino) {
      throw new Error(`V2 file changed while opening: ${filePath}`);
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function readRegularFileSync(filePath, encoding, rootDir = null) {
  const fd = openRegularFileNoFollow(filePath, rootDir);
  try {
    return readFileSync(fd, encoding);
  } finally {
    closeSync(fd);
  }
}

function lockOwnerState(lockPath) {
  try {
    const owner = JSON.parse(readFileSync(lockPath, 'utf8'));
    if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) return 'unknown';
    try {
      process.kill(owner.pid, 0);
      return 'alive';
    } catch (error) {
      return error?.code === 'ESRCH' ? 'gone' : 'alive';
    }
  } catch {
    return 'unknown';
  }
}

function staleLockByStateAndAge(lockPath, staleMs) {
  const ownerState = lockOwnerState(lockPath);
  if (ownerState === 'gone') return true;
  if (ownerState !== 'unknown') return false;
  return Date.now() - statSync(lockPath).mtimeMs > staleMs;
}

function reclaimStaleLock(lockPath, staleMs) {
  const reclaimPath = `${lockPath}.reclaim`;
  let reclaimFd;
  try {
    reclaimFd = openSync(reclaimPath, 'wx', 0o600);
    writeSync(reclaimFd, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
    closeSync(reclaimFd);
    reclaimFd = undefined;
  } catch (error) {
    if (reclaimFd !== undefined) try { closeSync(reclaimFd); } catch {}
    if (error?.code === 'EEXIST') return false;
    throw error;
  }
  try {
    // Every new acquirer observes the reclaim pathname before creating the
    // owner file. Recheck under that guard so a released stale lock cannot be
    // replaced by a live owner between our diagnosis and unlink.
    if (!existsSync(lockPath)) return true;
    if (!staleLockByStateAndAge(lockPath, staleMs)) return false;
    unlinkSync(lockPath);
    return true;
  } finally {
    try { unlinkSync(reclaimPath); } catch {}
  }
}

export function withFileLockSync(lockPath, operation, { timeoutMs = 30_000, staleMs = 120_000, createParent = true } = {}) {
  if (createParent) mkdirSync(dirname(lockPath), { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let fd;
  while (fd === undefined) {
    if (existsSync(`${lockPath}.reclaim`)) {
      try {
        if (staleLockByStateAndAge(`${lockPath}.reclaim`, staleMs)) {
          unlinkSync(`${lockPath}.reclaim`);
          continue;
        }
      } catch (error) {
        if (error?.code === 'ENOENT') continue;
        throw error;
      }
      if (Date.now() >= deadline) {
        const timeout = new Error(`timed out acquiring V2 log lock: ${lockPath}`);
        timeout.code = 'CXV_LOG_V2_LOCK_TIMEOUT';
        throw timeout;
      }
      Atomics.wait(LOCK_WAIT_ARRAY, 0, 0, Math.min(10, Math.max(1, deadline - Date.now())));
      continue;
    }
    let created = false;
    try {
      fd = openSync(lockPath, 'wx', 0o600);
      created = true;
      writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
      closeSync(fd);
    } catch (error) {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
        fd = undefined;
      }
      if (error?.code !== 'EEXIST') {
        if (created) try { unlinkSync(lockPath); } catch {}
        throw error;
      }
      let stale = false;
      try { stale = staleLockByStateAndAge(lockPath, staleMs); }
      catch (statError) {
        if (statError?.code === 'ENOENT') continue;
        throw statError;
      }
      if (stale) {
        reclaimStaleLock(lockPath, staleMs);
        continue;
      }
      if (Date.now() >= deadline) {
        const timeout = new Error(`timed out acquiring V2 log lock: ${lockPath}`);
        timeout.code = 'CXV_LOG_V2_LOCK_TIMEOUT';
        throw timeout;
      }
      Atomics.wait(LOCK_WAIT_ARRAY, 0, 0, Math.min(10, Math.max(1, deadline - Date.now())));
    }
  }

  try {
    return operation();
  } finally {
    try { unlinkSync(lockPath); } catch {}
  }
}

function canonicalize(value, seen) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('V2 log values must contain only finite numbers');
    return value;
  }
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol' || value === undefined) {
    throw new TypeError(`V2 log values cannot contain ${typeof value}`);
  }
  if (seen.has(value)) throw new TypeError('V2 log values cannot contain circular references');
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => canonicalize(item, seen));
    const output = {};
    for (const key of Object.keys(value).sort()) {
      output[key] = canonicalize(value[key], seen);
    }
    return output;
  } finally {
    seen.delete(value);
  }
}

export function stableJsonStringify(value) {
  return JSON.stringify(canonicalize(value, new Set()));
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// Large stats caches contain many prompt strings. Use the same validation,
// property order and escaping as stableJsonStringify without joining all of
// them into one string (and then a second, UTF-8 buffer) before writing.
function writeJsonChunksSync(fd, value) {
  let buffer = '';
  function emit(text) {
    buffer += text;
    if (buffer.length >= 64 * 1024) {
      writeFileSync(fd, buffer);
      buffer = '';
    }
  }
  function visit(item) {
    if (Array.isArray(item)) {
      emit('[');
      for (let i = 0; i < item.length; i++) {
        if (i) emit(',');
        visit(item[i] ?? null);
      }
      emit(']');
    } else if (item && typeof item === 'object') {
      emit('{');
      let first = true;
      for (const key of Object.keys(item)) {
        if (!first) emit(',');
        first = false;
        emit(JSON.stringify(key) + ':');
        visit(item[key]);
      }
      emit('}');
    } else {
      emit(JSON.stringify(item));
    }
  }
  visit(canonicalize(value, new Set()));
  writeFileSync(fd, buffer + '\n');
}

export function atomicWriteJsonSync(filePath, value, { durable = true, chunked = false, publish = null } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const data = chunked ? null : `${stableJsonStringify(value)}\n`;
  try {
    if (chunked) {
      const fd = openSync(tmp, 'wx', 0o600);
      try { writeJsonChunksSync(fd, value); } finally { closeSync(fd); }
    } else {
      writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' });
    }
    if (durable) {
      const fd = openSync(tmp, 'r');
      try { fsyncSync(fd); } finally { closeSync(fd); }
    }
    const commit = () => {
      renameSync(tmp, filePath);
      if (durable) fsyncDirectorySync(dirname(filePath));
    };
    return publish ? publish(commit) : commit();
  } finally {
    if (existsSync(tmp)) {
      try { unlinkSync(tmp); } catch {}
    }
  }
}

export function appendJsonLineSync(filePath, value, { durable = true, timeline = false } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const existed = existsSync(filePath);
  const line = Buffer.from(`${stableJsonStringify(value)}\n`);
  const fd = openSync(filePath, 'a+', 0o600);
  try {
    const before = fstatSync(fd, { bigint: timeline });
    const offset = Number(before.size);
    appendFileSync(fd, line);
    // An optional observation must never turn a committed write into a failure.
    let after;
    if (timeline) {
      try { after = fstatSync(fd, { bigint: true }); } catch { /* reader will verify the prefix */ }
    }
    if (durable) {
      fsyncSync(fd);
      if (!existed) fsyncDirectorySync(dirname(filePath));
    }
    const ref = Object.freeze({
      offset,
      length: line.length,
      checksum: `sha256:${sha256(line)}`,
    });
    if (after) recordAppend(ref, before, after);
    return ref;
  } finally {
    closeSync(fd);
  }
}

export function scanJsonlSync(filePath, onRecord = () => {}) {
  if (!existsSync(filePath)) return { fileSize: 0, validBytes: 0, records: 0, error: null };
  const fileSize = statSync(filePath).size;
  if (fileSize === 0) return { fileSize: 0, validBytes: 0, records: 0, error: null };

  const fd = openSync(filePath, 'r');
  const chunk = Buffer.allocUnsafe(Math.min(JSONL_SCAN_CHUNK_BYTES, fileSize));
  let carry = Buffer.alloc(0);
  let absoluteOffset = 0;
  let validBytes = 0;
  let records = 0;
  let error = null;
  try {
    while (absoluteOffset < fileSize && !error) {
      const bytesRead = readSync(fd, chunk, 0, Math.min(chunk.length, fileSize - absoluteOffset), absoluteOffset);
      if (!bytesRead) break;
      const data = carry.length
        ? Buffer.concat([carry, chunk.subarray(0, bytesRead)])
        : Buffer.from(chunk.subarray(0, bytesRead));
      const dataStart = absoluteOffset - carry.length;
      let start = 0;
      let newline;
      while ((newline = data.indexOf(0x0a, start)) !== -1) {
        const line = data.subarray(start, newline + 1);
        const lineOffset = dataStart + start;
        try {
          const value = JSON.parse(line.subarray(0, line.length - 1).toString('utf8'));
          onRecord({ value, raw: line, offset: lineOffset, length: line.length });
          records++;
          validBytes = lineOffset + line.length;
        } catch (cause) {
          error = { offset: lineOffset, cause };
          break;
        }
        start = newline + 1;
      }
      carry = error ? Buffer.alloc(0) : Buffer.from(data.subarray(start));
      absoluteOffset += bytesRead;
    }
    if (!error && carry.length > 0) {
      error = { offset: validBytes, cause: new Error('incomplete JSONL tail') };
    }
  } finally {
    closeSync(fd);
  }
  return { fileSize, validBytes, records, error };
}

/** Scans complete JSONL records beginning at a verified line boundary. */
export function scanJsonlRangeSync(filePath, {
  startOffset = 0,
  skipInvalidLines = false,
  source = null,
} = {}, onRecord = () => {}) {
  if (!Number.isSafeInteger(startOffset) || startOffset < 0) throw new TypeError('invalid JSONL start offset');
  if (!source && !existsSync(filePath)) return { fileSize: 0, validBytes: 0, records: 0, error: null };
  const fileSize = source?.fileSize ?? statSync(filePath).size;
  if (startOffset > fileSize) {
    const error = new Error('JSONL file was truncated before the cursor');
    error.code = 'CXV_LOG_V2_WIRE_RESET_REQUIRED';
    throw error;
  }
  const fd = source?.fd ?? openSync(filePath, 'r');
  try {
    if (startOffset > 0) {
      const boundary = Buffer.allocUnsafe(1);
      if (readSync(fd, boundary, 0, 1, startOffset - 1) !== 1 || boundary[0] !== 0x0a) {
        throw new TypeError('JSONL start offset is not a line boundary');
      }
    }
    if (startOffset === fileSize) return { fileSize, validBytes: startOffset, records: 0, error: null };
    const chunk = Buffer.allocUnsafe(Math.min(JSONL_SCAN_CHUNK_BYTES, fileSize - startOffset));
    let carry = Buffer.alloc(0);
    let absoluteOffset = startOffset;
    let validBytes = startOffset;
    let records = 0;
    let error = null;
    while (absoluteOffset < fileSize && !error) {
      const bytesRead = readSync(fd, chunk, 0, Math.min(chunk.length, fileSize - absoluteOffset), absoluteOffset);
      if (!bytesRead) {
        if (source) throw Object.assign(new Error('V2 timeline ended before the sampled size'), { code: source.code });
        break;
      }
      const data = carry.length ? Buffer.concat([carry, chunk.subarray(0, bytesRead)]) : Buffer.from(chunk.subarray(0, bytesRead));
      const dataStart = absoluteOffset - carry.length;
      let start = 0;
      let newline;
      while ((newline = data.indexOf(0x0a, start)) !== -1) {
        const line = data.subarray(start, newline + 1);
        const lineOffset = dataStart + start;
        let value;
        try {
          value = JSON.parse(line.subarray(0, line.length - 1).toString('utf8'));
        } catch (cause) {
          if (skipInvalidLines) {
            validBytes = lineOffset + line.length;
            start = newline + 1;
            continue;
          }
          error = { offset: lineOffset, cause };
          break;
        }
        try {
          onRecord({ value, raw: line, offset: lineOffset, length: line.length });
          records++;
          validBytes = lineOffset + line.length;
        } catch (cause) {
          error = { offset: lineOffset, cause };
          break;
        }
        start = newline + 1;
      }
      carry = error ? Buffer.alloc(0) : Buffer.from(data.subarray(start));
      absoluteOffset += bytesRead;
    }
    if (!error && carry.length > 0) error = { offset: validBytes, cause: new Error('incomplete JSONL tail') };
    return { fileSize, validBytes, records, error };
  } finally {
    if (!source) closeSync(fd);
  }
}

export function repairJsonlTailSync(filePath) {
  const result = scanJsonlSync(filePath);
  if (result.validBytes < result.fileSize) truncateSync(filePath, result.validBytes);
  return { ...result, repaired: result.validBytes < result.fileSize };
}

export function readJsonReferenceSync(filePath, ref, { rootDir = null, onVerified = null } = {}) {
  if (!Number.isSafeInteger(ref?.offset) || ref.offset < 0
      || !Number.isSafeInteger(ref?.length) || ref.length <= 0
      || !/^sha256:[a-f0-9]{64}$/.test(ref?.checksum || '')) {
    throw new TypeError('invalid JSONL reference');
  }
  const fd = openRegularFileNoFollow(filePath, rootDir);
  try {
    const fileSize = fstatSync(fd).size;
    // V2 thread records contain references and metadata, never bulk payloads.
    // Bound before allocation so a corrupt archive cannot request a huge Buffer.
    if (ref.length > MAX_JSONL_REFERENCE_BYTES) throw new Error('JSONL reference is too large');
    if (ref.offset > fileSize || ref.length > fileSize - ref.offset) {
      throw new Error('truncated JSONL reference');
    }
    const buffer = Buffer.alloc(ref.length);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, ref.offset);
    if (bytesRead !== buffer.length) throw new Error('truncated JSONL reference');
    if (`sha256:${sha256(buffer)}` !== ref.checksum) throw new Error('JSONL reference checksum mismatch');
    if (buffer[buffer.length - 1] !== 0x0a) throw new Error('JSONL reference is not newline terminated');
    onVerified?.(filePath, ref.offset, buffer);
    return JSON.parse(buffer.subarray(0, buffer.length - 1).toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

export function writeContentObjectSync(sessionDir, value, { durable = true, onCreate = null } = {}) {
  if (onCreate != null && typeof onCreate !== 'function') throw new TypeError('onCreate must be a function');
  const json = stableJsonStringify(value);
  const hash = sha256(json);
  const relativePath = objectPath(hash);
  const filePath = join(sessionDir, relativePath);
  if (!existsSync(filePath)) {
    atomicWriteJsonSync(filePath, value, { durable });
    onCreate?.(Object.freeze({ path: relativePath, bytes: statSync(filePath).size }));
  }
  return Object.freeze({ algorithm: 'sha256', hash, bytes: Buffer.byteLength(json), path: relativePath });
}

function objectPath(hash) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new TypeError('invalid content object reference');
  return `objects/${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash}.json`;
}

function verifiedObjectJson(sessionDir, ref) {
  if (ref?.algorithm !== 'sha256') throw new TypeError('invalid content object reference');
  const expected = objectPath(ref.hash);
  if (ref.path !== expected) throw new TypeError('content object path does not match its hash');
  const raw = readRegularFileSync(join(sessionDir, expected), 'utf8', sessionDir).trimEnd();
  if (sha256(raw) !== ref.hash) throw new Error('content object checksum mismatch');
  return raw;
}

export function readContentObjectSync(sessionDir, ref) {
  return JSON.parse(verifiedObjectJson(sessionDir, ref));
}

// Legacy imports may contain CRLF or arbitrary trailing whitespace. Match
// readFileSync(fd, 'utf8').trimEnd() even when a character or the whitespace
// spans chunks. Save the hash just before a possible trailing run.
function trimmedObjectHash(fd, size, buffer) {
  const decoder = new StringDecoder('utf8');
  const digest = crypto.createHash('sha256');
  let trimmed;
  for (let offset = 0; offset < size;) {
    const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset);
    if (!n) throw new Error('truncated content object');
    offset += n;
    const text = decoder.write(buffer.subarray(0, n)) + (offset === size ? decoder.end() : '');
    const body = text.trimEnd();
    if (body.length) trimmed = null;
    if (body.length < text.length && !trimmed) trimmed = digest.copy().update(body);
    digest.update(text);
  }
  return (trimmed ?? digest).digest('hex');
}

// A single scratch buffer per batch. The long-lived stats worker must not
// hold on to fragments of conversations or images between updates.
export function verifyContentHashesSync(sessionDir, hashes) {
  const buffer = Buffer.allocUnsafe(128 * 1024);
  try {
    for (const hash of hashes) verifyContentHashSync(sessionDir, hash, buffer);
  } finally {
    buffer.fill(0);
  }
}

// Previously parsed objects normally contain canonical UTF-8 plus a single
// newline. Hash those bytes directly without allocating the entire string.
function verifyContentHashSync(sessionDir, hash, buffer) {
  const path = objectPath(hash);
  const fd = openRegularFileNoFollow(join(sessionDir, path), sessionDir);
  try {
    const size = fstatSync(fd).size;
    const digest = crypto.createHash('sha256');
    let offset = 0;
    while (offset < size) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - offset), offset);
      if (!n) throw new Error('truncated content object');
      offset += n;
      const end = offset === size && buffer[n - 1] === 10 ? n - 1 : n;
      digest.update(buffer.subarray(0, end));
    }
    if (digest.digest('hex') !== hash && trimmedObjectHash(fd, size, buffer) !== hash) {
      throw new Error('content object checksum mismatch');
    }
    if (fstatSync(fd).size !== size) throw new Error('content object changed during verification');
  } finally {
    closeSync(fd);
  }
}

/** Returns verified canonical JSON without constructing the stored value. */
export function readContentObjectRawSync(sessionDir, ref) {
  const raw = verifiedObjectJson(sessionDir, ref);
  const bytes = Buffer.byteLength(raw);
  if (Number.isSafeInteger(ref.bytes) && ref.bytes !== bytes) throw new Error('content object byte count mismatch');
  return Object.freeze({ raw, bytes });
}
