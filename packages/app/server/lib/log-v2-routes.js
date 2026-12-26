import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, createReadStream, fstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

import { resolveV2SessionFile } from '../../lib/log-v2/materializer.js';
import { readContentObjectRawSync } from '../../lib/log-v2/storage.js';
import { readV2WirePageFromIndex } from '../../lib/log-v2/transport.js';
import { verifyV2WireCursorFile, SNAPSHOT_CHANGED } from '../../lib/log-v2/timeline-read.js';
import {
  LOG_V2_WIRE_KINDS,
  LOG_V2_WIRE_LIMITS,
  LOG_V2_WIRE_VERSION,
  sameWireArchive,
} from "@cxv/core/log-v2/wire-schema";
import { watchV2Timeline } from '../../lib/log-v2/timeline-watcher.js';
import { readWindow, reuseSnapshotRecords } from './log-v2-snapshots.js';

const OBJECT_HANDLE_TTL_MS = 30 * 60 * 1000;
const MAX_OBJECT_HANDLES = 64;
const MAX_CONCURRENT_OBJECT_REQUESTS = 4;
const MAX_FROZEN_PAGE_INDEXES = 16;
const objectHandles = new Map();
const frozenPageIndexes = new Map();
let handleExpiryTimer;
let activeObjectRequests = 0;
const ACTIVE_SNAPSHOT_RECOVERY_CODES = new Set([
  'CXV_LOG_V2_CORRUPT',
  'CXV_LOG_V2_WIRE_RESET_REQUIRED',
]);
const TRANSIENT_SNAPSHOT_ERROR_CODES = new Set([
  SNAPSHOT_CHANGED, 'EAGAIN', 'EBUSY', 'EMFILE', 'ENFILE', 'ENOMEM', 'ETIMEDOUT',
]);

export function classifyActiveSnapshotError(error) {
  if (!error || ACTIVE_SNAPSHOT_RECOVERY_CODES.has(error.code)
      || TRANSIENT_SNAPSHOT_ERROR_CODES.has(error.code)) return error;
  const stack = typeof error.stack === 'string' ? error.stack : '';
  const message = typeof error.message === 'string' ? error.message : '';
  const canonicalObjectFailure = error.code === 'ENOENT'
    || /content object/i.test(message)
    || /(?:readContentObjectSync|readWireObjectRef|rebuildRequestSummary)/.test(stack);
  if (canonicalObjectFailure) error.code = 'CXV_LOG_V2_CORRUPT';
  return error;
}

export function isRecoverableActiveSnapshotError(error) {
  return ACTIVE_SNAPSHOT_RECOVERY_CODES.has(error?.code);
}

/** Keep an accepted fallback scoped to one rejected canonical file identity. */
export function createActiveV2RecoveryState({
  identityForFile,
  now = Date.now,
  ttlMs = 30_000,
} = {}) {
  if (typeof identityForFile !== 'function') throw new TypeError('identityForFile is required');
  let accepted = null;
  let epoch = 0;
  const clear = () => { accepted = null; epoch++; };
  const identity = (file) => {
    try { return identityForFile(file); } catch { return null; }
  };
  return Object.freeze({
    apply(file) {
      if (!accepted) return file;
      if (file !== accepted.rejectedFile
          || now() >= accepted.expiresAt
          || identity(file) !== accepted.rejectedIdentity) {
        clear();
        return file;
      }
      return accepted.fallbackFile;
    },
    prepare(rejectedFile, error) {
      if (!isRecoverableActiveSnapshotError(error)) return null;
      const rejectedIdentity = identity(rejectedFile);
      if (!rejectedIdentity) return null;
      const preparedEpoch = ++epoch;
      let used = false;
      return Object.freeze({
        accept(fallbackFile) {
          if (used || preparedEpoch !== epoch
              || !fallbackFile || fallbackFile === rejectedFile) return false;
          used = true;
          if (identity(rejectedFile) !== rejectedIdentity) return false;
          accepted = Object.freeze({
            rejectedFile,
            rejectedIdentity,
            fallbackFile,
            expiresAt: now() + ttlMs,
          });
          return true;
        },
      });
    },
    clear,
    snapshot() { return accepted ? Object.freeze({ ...accepted }) : null; },
  });
}

function collectCheckpointRefs(checkpoint) {
  const refs = new Map();
  const add = (ref) => {
    if (ref?.hash && Number.isSafeInteger(ref.bytes)) refs.set(ref.hash, { hash: ref.hash, bytes: ref.bytes });
  };
  for (const thread of checkpoint.threads || []) {
    for (const node of thread.nodes || []) for (const ref of node.append || []) add(ref);
  }
  for (const winner of checkpoint.winners || []) {
    for (const ref of Object.values(winner.descriptor?.parts || {})) add(ref);
  }
  return refs;
}

function forgetUnusedIndexes() {
  if (!frozenPageIndexes.size) return;
  const owned = new Set();
  for (const registration of objectHandles.values()) owned.add(registration.pageIndex);
  for (const [key, cached] of frozenPageIndexes) {
    if (!owned.has(cached.state.pageIndex)) frozenPageIndexes.delete(key);
  }
}

function idleHandle(value) {
  return !value.liveConnections && !value.pagePending && !value.sending;
}

function pruneObjectHandles(now = Date.now()) {
  const size = objectHandles.size;
  for (const [handle, value] of objectHandles) {
    if (idleHandle(value) && now - value.lastAccessAt > OBJECT_HANDLE_TTL_MS) objectHandles.delete(handle);
  }
  if (objectHandles.size !== size) forgetUnusedIndexes();
}

// Expire idle tabs even if the server receives no more traffic. One unref'd
// timer covers all handles and never retains an individual snapshot.
function scheduleExpiry() {
  if (handleExpiryTimer || !objectHandles.size) return;
  let oldest = Date.now();
  for (const value of objectHandles.values()) {
    if (idleHandle(value)) oldest = Math.min(oldest, value.lastAccessAt);
  }
  handleExpiryTimer = setTimeout(() => {
    handleExpiryTimer = null;
    pruneObjectHandles();
    scheduleExpiry();
  }, Math.max(1, oldest + OBJECT_HANDLE_TTL_MS + 1 - Date.now()));
  handleExpiryTimer.unref?.();
}

function discardHandle(handle) {
  if (objectHandles.delete(handle)) forgetUnusedIndexes();
}

export function getV2ObjectHandleStats() {
  return { handles: objectHandles.size, indexes: frozenPageIndexes.size };
}

function snapshotGroup(snapshot, file, readOnly, scope) {
  const index = snapshot.pageIndex;
  const cursor = snapshot.end.cursor;
  // Only the HTTP server can establish the instance and authority. A caller
  // without that context keeps its own index, even for an identical cursor.
  if (!scope || !index?.cutsHash || !index.sessionDir || !index.logDir || index.file !== file
      || !Number.isSafeInteger(index.part) || !cursor.fileId || !cursor.fileVersion || !cursor.tailHash) return null;
  return JSON.stringify([scope, readOnly, index.logDir, index.sessionDir, file, index.part, index.cutsHash,
    cursor.archive.projectId, cursor.archive.sessionId, cursor.archive.generation, cursor.fileId]);
}

function compactWindow(snapshot, file, readOnly, scope, signal) {
  const group = snapshotGroup(snapshot, file, readOnly, scope);
  if (!group) return snapshot;
  // A newer snapshot must keep its own cursor, order, locators and bindings.
  // Matching the group only selects a candidate for value-by-value comparison.
  const previous = [...frozenPageIndexes.values()].reverse().find(item => item.group === group);
  if (!previous || previous.state.pageIndex.cursor.throughSeq >= snapshot.end.cursor.throughSeq) return snapshot;
  return reuseSnapshotRecords(snapshot, previous.state, signal);
}

function sharedFrozenSnapshotState(snapshot, file, readOnly, scope) {
  const group = snapshotGroup(snapshot, file, readOnly, scope);
  if (!group) return snapshot;
  const cursor = snapshot.end.cursor;
  const key = JSON.stringify([group, cursor.throughSeq, cursor.timelineBytes, cursor.fileVersion, cursor.tailHash]);
  const existing = frozenPageIndexes.get(key);
  if (existing) {
    existing.lastAccessAt = Date.now();
    return existing.state;
  }
  const state = Object.freeze({ pageIndex: snapshot.pageIndex, liveCheckpoint: readOnly ? null : snapshot.liveCheckpoint });
  frozenPageIndexes.set(key, { group, state, lastAccessAt: Date.now() });
  while (frozenPageIndexes.size > MAX_FROZEN_PAGE_INDEXES) {
    const oldest = [...frozenPageIndexes].sort((left, right) => left[1].lastAccessAt - right[1].lastAccessAt)[0];
    frozenPageIndexes.delete(oldest[0]);
  }
  return state;
}

export function registerV2ObjectHandle(file, snapshot, { readOnly = false, scope = null, sending = false } = {}) {
  pruneObjectHandles();
  // Existing handles never need a free slot just to hydrate or reconnect.
  if (objectHandles.size >= MAX_OBJECT_HANDLES) {
    const oldest = [...objectHandles].filter(([, value]) => idleHandle(value))
      .sort((left, right) => left[1].lastAccessAt - right[1].lastAccessAt)[0];
    if (!oldest) {
      throw Object.assign(new Error('Too many active V2 object handles'), { code: 'CXV_LOG_V2_OBJECT_CAPACITY' });
    }
    discardHandle(oldest[0]);
  }
  const handle = randomBytes(24).toString('base64url');
  const frozenState = sharedFrozenSnapshotState(snapshot, file, readOnly, scope);
  objectHandles.set(handle, {
    file,
    archive: snapshot.start.archive,
    refs: collectCheckpointRefs(snapshot.checkpoint),
    frozenCursor: snapshot.end.cursor,
    pageIndex: frozenState.pageIndex,
    liveCheckpoint: readOnly ? null : frozenState.liveCheckpoint,
    liveCursor: snapshot.end.cursor,
    liveCursors: new Map([[snapshot.end.cursor.throughSeq, snapshot.end.cursor]]),
    nextBeforeSeq: snapshot.checkpoint.winners.length > 0
      ? Math.min(...snapshot.checkpoint.winners.map(value => value.descriptor.seq))
      : Number.MAX_SAFE_INTEGER,
    hasMore: !!snapshot.start.hasMore,
    pagePending: false,
    pendingPage: null,
    sending,
    readOnly: !!readOnly,
    allowLive: !readOnly,
    lastAccessAt: Date.now(),
    liveConnections: 0,
  });
  scheduleExpiry();
  return handle;
}

function extendHandleFromCheckpoint(registration, checkpoint) {
  for (const [hash, ref] of collectCheckpointRefs(checkpoint)) registration.refs.set(hash, ref);
  registration.lastAccessAt = Date.now();
}

function authorizeV2ObjectBatch(logDir, { handle, archive, hashes }) {
  pruneObjectHandles();
  const registration = objectHandles.get(handle);
  if (!registration || !sameWireArchive(registration.archive, archive)) {
    const error = new Error('V2 object handle expired or does not match the archive');
    error.code = 'CXV_LOG_V2_WIRE_RESET_REQUIRED';
    throw error;
  }
  registration.lastAccessAt = Date.now();
  if (!Array.isArray(hashes) || hashes.length === 0 || hashes.length > LOG_V2_WIRE_LIMITS.maxObjectBatch) {
    const error = new Error(`hashes must contain 1-${LOG_V2_WIRE_LIMITS.maxObjectBatch} items`);
    error.code = 'CXV_LOG_V2_OBJECT_LIMIT';
    throw error;
  }
  const unique = [...new Set(hashes)];
  const selected = unique.map((hash) => {
    const ref = registration.refs.get(hash);
    if (!ref) {
      const error = new Error('Requested object is not referenced by this archive snapshot');
      error.code = 'ACCESS_DENIED';
      throw error;
    }
    return ref;
  });
  if (selected.some(ref => ref.bytes > LOG_V2_WIRE_LIMITS.maxSingleObjectBytes)) {
    const error = new Error('V2 object exceeds the single-object byte limit');
    error.code = 'CXV_LOG_V2_OBJECT_LIMIT';
    throw error;
  }
  const declaredBytes = selected.reduce((sum, ref) => sum + ref.bytes, 0);
  if (selected.length > 1 && declaredBytes > LOG_V2_WIRE_LIMITS.maxObjectBatchBytes) {
    const error = new Error('V2 object batch exceeds the byte limit');
    error.code = 'CXV_LOG_V2_OBJECT_LIMIT';
    throw error;
  }
  const { sessionDir } = resolveV2SessionFile(logDir, registration.file);
  return { selected, sessionDir };
}

export function resolveV2ObjectBatch(logDir, request) {
  const { selected, sessionDir } = authorizeV2ObjectBatch(logDir, request);
  return selected.map((ref) => {
    const path = `objects/${ref.hash.slice(0, 2)}/${ref.hash.slice(2, 4)}/${ref.hash}.json`;
    const value = readContentObjectRawSync(sessionDir, { algorithm: 'sha256', ...ref, path });
    return Object.freeze({ hash: ref.hash, bytes: value.bytes, raw: value.raw });
  });
}

async function verifyStreamableObject(sessionDir, ref) {
  const path = join(sessionDir, 'objects', ref.hash.slice(0, 2), ref.hash.slice(2, 4), `${ref.hash}.json`);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== ref.bytes + 1) throw new Error('content object byte count mismatch');
    const newline = Buffer.allocUnsafe(1);
    if (readSync(fd, newline, 0, 1, ref.bytes) !== 1 || newline[0] !== 0x0a) {
      throw new Error('content object is not canonically newline terminated');
    }
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(null, {
      fd, start: 0, end: ref.bytes - 1, autoClose: false,
    })) {
      bytes += chunk.length;
      hash.update(chunk);
    }
    if (bytes !== ref.bytes || hash.digest('hex') !== ref.hash) throw new Error('content object checksum mismatch');
    return { path, fd };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

async function streamVerifiedObject(req, res, ref, fd, closed) {
  const prefix = `{"kind":"${LOG_V2_WIRE_KINDS.object}","version":${LOG_V2_WIRE_VERSION},"hash":"${ref.hash}","bytes":${ref.bytes},"value":`;
  if (!res.write(prefix) && !await waitForDrain(req, res)) return false;
  for await (const chunk of createReadStream(null, {
    fd, start: 0, end: ref.bytes - 1, autoClose: false,
  })) {
    if (closed() || res.destroyed || res.writableEnded) return false;
    if (!res.write(chunk) && !await waitForDrain(req, res)) return false;
  }
  return res.write('}\n') || waitForDrain(req, res);
}

export function extendV2ObjectHandle(handle, archive, frame) {
  const registration = objectHandles.get(handle);
  if (!registration || !sameWireArchive(registration.archive, archive)) return false;
  registration.lastAccessAt = Date.now();
  const add = (ref) => {
    if (ref?.hash && Number.isSafeInteger(ref.bytes)) registration.refs.set(ref.hash, { hash: ref.hash, bytes: ref.bytes });
  };
  for (const ref of Object.values(frame.entry?.set || {})) add(ref);
  for (const ref of frame.input?.append || []) add(ref);
  registration.liveCursor = frame.cursor || {
    archive: registration.liveCursor.archive,
    throughSeq: frame.timeline.seq,
    timelineBytes: frame.timelineBytes,
  };
  registration.liveCursors.set(registration.liveCursor.throughSeq, registration.liveCursor);
  while (registration.liveCursors.size > 512) {
    registration.liveCursors.delete(registration.liveCursors.keys().next().value);
  }
  return true;
}

function retainV2ObjectHandle(handle, archive) {
  pruneObjectHandles();
  const registration = objectHandles.get(handle);
  if (!registration || !sameWireArchive(registration.archive, archive)) return false;
  registration.liveConnections++;
  registration.lastAccessAt = Date.now();
  return true;
}

function releaseV2ObjectHandle(handle) {
  const registration = objectHandles.get(handle);
  if (!registration) return;
  registration.liveConnections = Math.max(0, registration.liveConnections - 1);
  registration.lastAccessAt = Date.now();
}

function waitForDrain(req, res) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      res.destroy?.();
      resolve(false);
    }, 15_000);
    const cleanup = () => {
      clearTimeout(timer);
      res.off('drain', onDrain);
      res.off('close', onClose);
      res.off('error', onClose);
      req?.off('close', onClose);
    };
    const finish = (ok) => { cleanup(); resolve(ok); };
    const onDrain = () => finish(true);
    const onClose = () => finish(false);
    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onClose);
    req?.once('close', onClose);
  });
}

async function writeNdjson(req, res, value) {
  if (res.destroyed || res.writableEnded) return false;
  if (res.write(`${JSON.stringify(value)}\n`)) return true;
  return waitForDrain(req, res);
}

let nextFragmentId = 1;
export function encodeV2ControlFragments(value, { id, event = null } = {}) {
  const json = JSON.stringify(value);
  const jsonBytes = Buffer.byteLength(json);
  if (jsonBytes > LOG_V2_WIRE_LIMITS.maxFragmentedControlBytes) {
    const error = new Error('V2 control value exceeds the fragmented byte limit');
    error.code = 'CXV_LOG_V2_CONTROL_LIMIT';
    throw error;
  }
  if (jsonBytes <= LOG_V2_WIRE_LIMITS.maxControlFrameBytes) {
    return Object.freeze({ json, frames: null });
  }
  if (typeof id !== 'string' || !id) throw new TypeError('fragment id is required');
  const base64 = Buffer.from(json).toString('base64');
  const partChars = 512 * 1024;
  const parts = Math.ceil(base64.length / partChars);
  const frames = [{
    kind: LOG_V2_WIRE_KINDS.fragmentStart,
    version: LOG_V2_WIRE_VERSION,
    id,
    ...(event ? { event } : {}),
    bytes: jsonBytes,
    parts,
  }];
  for (let index = 0; index < parts; index++) {
    frames.push({
      kind: LOG_V2_WIRE_KINDS.fragmentPart,
      version: LOG_V2_WIRE_VERSION,
      id,
      index,
      data: base64.slice(index * partChars, (index + 1) * partChars),
    });
  }
  frames.push({ kind: LOG_V2_WIRE_KINDS.fragmentEnd, version: LOG_V2_WIRE_VERSION, id });
  return Object.freeze({ json, frames: Object.freeze(frames.map(frame => Object.freeze(frame))) });
}

async function writeControlNdjson(req, res, value) {
  const encoded = encodeV2ControlFragments(value, { id: `f${nextFragmentId++}` });
  if (!encoded.frames) {
    return writeNdjson(req, res, value);
  }
  for (const frame of encoded.frames) if (!await writeNdjson(req, res, frame)) return false;
  return true;
}

export function parseKnownV2Cursor(params) {
  const fields = ['knownProjectId', 'knownSessionId', 'knownGeneration', 'knownFileId', 'knownFileVersion',
    'knownTailHash', 'knownThroughSeq', 'knownTimelineBytes', 'knownWindowCount'];
  if (fields.some(key => !params.get(key) || params.getAll(key).length !== 1)) return null;
  const counts = ['knownThroughSeq', 'knownTimelineBytes', 'knownWindowCount'].map(key => params.get(key));
  if (counts.some(value => !/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))) return null;
  const [throughSeq, timelineBytes, windowCount] = counts.map(Number);
  return {
    archive: { projectId: params.get('knownProjectId'), sessionId: params.get('knownSessionId'), generation: params.get('knownGeneration') },
    fileId: params.get('knownFileId'), fileVersion: params.get('knownFileVersion'), tailHash: params.get('knownTailHash'),
    throughSeq, timelineBytes, windowCount,
  };
}

export async function serveLogV2Snapshot(req, res, {
  logDir,
  file,
  limit = 0,
  readSnapshot,
  readOnly = false,
  knownCursor = null,
  scope = null,
  recoverActiveFile = null,
  sessionLinkIdentity = null,
}) {
  const disconnected = () => res.destroyed || res.writableEnded || req?.aborted;
  if (disconnected()) return;
  const sessionLinkHeaders = (archive) => {
    if (readOnly) return {};
    const identity = sessionLinkIdentity?.();
    return identity && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(identity.owner)
        && (!archive || identity.sessionId === archive.sessionId)
      ? { 'X-CX-Session-Link-Owner': identity.owner } : {};
  };
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...sessionLinkHeaders(null) });
    res.end(JSON.stringify({ error: 'No active V2 session' }));
    return;
  }
  let objectHandle;
  let sent = false;
  try {
    if (typeof readSnapshot !== 'function') throw new TypeError('V2 snapshot reader is required');
    const readChecked = async target => {
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await readWindow(readSnapshot, res, { logDir, file: target, limit, readOnly, scope }, compactWindow);
          if (!disconnected() && result.pageIndex) {
            await verifyV2WireCursorFile(logDir, target, result.end.cursor, SNAPSHOT_CHANGED);
          }
          return result;
        } catch (error) {
          if (disconnected() || attempt || error.code !== SNAPSHOT_CHANGED) throw error;
        }
      }
    };
    let selectedFile = file;
    let snapshot;
    try {
      snapshot = await readChecked(selectedFile);
    } catch (error) {
      if (disconnected()) return;
      classifyActiveSnapshotError(error);
      if (readOnly || typeof recoverActiveFile !== 'function'
          || !isRecoverableActiveSnapshotError(error)) throw error;
      let recovery;
      try {
        recovery = await recoverActiveFile(selectedFile, error);
      } catch (recoveryError) {
        if (recoveryError && recoveryError.cause == null) recoveryError.cause = error;
        throw recoveryError;
      }
      if (disconnected()) return;
      const fallbackFile = typeof recovery === 'string' ? recovery : recovery?.file;
      if (!fallbackFile || fallbackFile === selectedFile) throw error;
      const rejectedFile = selectedFile;
      selectedFile = fallbackFile;
      try {
        snapshot = await readChecked(selectedFile);
        if (disconnected()) return;
        recovery?.accept?.({ rejectedFile, fallbackFile });
      } catch (fallbackError) {
        if (fallbackError && fallbackError.cause == null) fallbackError.cause = error;
        throw fallbackError;
      }
    }
    if (disconnected()) return;
    objectHandle = registerV2ObjectHandle(selectedFile, snapshot, { readOnly, scope, sending: true });
    res.once?.('close', () => {
      if (!res.writableFinished) discardHandle(objectHandle);
    });
    const cursor = snapshot.end.cursor;
    const validated = !!snapshot.pageIndex?.cutsHash && !!cursor.fileId && !!cursor.fileVersion && !!cursor.tailHash;
    const notModified = validated && !!knownCursor
      && sameWireArchive(knownCursor.archive, cursor.archive)
      && knownCursor.throughSeq === cursor.throughSeq
      && knownCursor.timelineBytes === cursor.timelineBytes
      && knownCursor.fileId === cursor.fileId
      && knownCursor.fileVersion === cursor.fileVersion
      && knownCursor.windowCount === snapshot.start.windowCount
      && knownCursor.tailHash === cursor.tailHash;
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-CX-Log-Protocol': `log-v2-wire/${LOG_V2_WIRE_VERSION}`,
      ...(validated ? { 'X-CX-Log-Snapshot-Validated': '1' } : {}),
      ...sessionLinkHeaders(cursor.archive),
    });
    if (!await writeControlNdjson(req, res, {
      ...snapshot.start,
      objectHandle,
      ...(notModified ? { notModified: true } : {}),
    })) return;
    if (!notModified) {
      if (!await writeControlNdjson(req, res, snapshot.checkpoint)) return;
      const chunkSize = 100;
      for (let index = 0; index < snapshot.summaries.length; index += chunkSize) {
        if (!await writeControlNdjson(req, res, {
          kind: LOG_V2_WIRE_KINDS.summaries,
          version: LOG_V2_WIRE_VERSION,
          archive: snapshot.start.archive,
          values: snapshot.summaries.slice(index, index + chunkSize),
        })) return;
      }
    }
    if (!await writeControlNdjson(req, res, snapshot.end)) return;
    if (disconnected()) return;
    res.end();
    sent = true;
  } catch (error) {
    if (disconnected()) return;
    if (!res.headersSent) {
      const status = error.code === 'NOT_FOUND' ? 404
        : error.code === 'ACCESS_DENIED' ? 403
          : error.code === 'CXV_LOG_V2_CONTROL_LIMIT' ? 413
            : error.code === 'CXV_LOG_V2_OBJECT_CAPACITY' ? 503 : 500;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message, code: error.code || 'CXV_LOG_V2_SNAPSHOT_FAILED' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    if (objectHandle) {
      if (!sent) discardHandle(objectHandle);
      else {
        const registration = objectHandles.get(objectHandle);
        if (registration) registration.sending = false;
      }
    }
  }
}

export async function serveLogV2Page(req, res, { logDir, body, readPage, readSummaries = null }) {
  let pageRegistration = null;
  let pageLease = false;
  try {
    const registration = objectHandles.get(body?.handle);
    if (!registration || !sameWireArchive(registration.archive, body?.archive)) {
      const error = new Error('V2 page handle expired or mismatched');
      error.code = 'CXV_LOG_V2_WIRE_RESET_REQUIRED';
      throw error;
    }
    pageRegistration = registration;
    if (registration.pagePending) {
      const error = new Error('A V2 page request is already active for this handle');
      error.code = 'CXV_LOG_V2_PAGE_BUSY';
      throw error;
    }
    registration.pagePending = true;
    pageLease = true;
    if (registration.pendingPage && body?.ackPageToken === registration.pendingPage.token) {
      registration.nextBeforeSeq = registration.pendingPage.nextBeforeSeq;
      registration.hasMore = registration.pendingPage.hasMore;
      const nextIndex = registration.pendingPage.page.pageIndex;
      if (nextIndex && nextIndex !== registration.pageIndex) {
        registration.pageIndex = nextIndex;
        forgetUnusedIndexes();
      }
      registration.pendingPage = null;
    }
    if (!registration.hasMore) {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    let page = registration.pendingPage?.page;
    let pageToken = registration.pendingPage?.token;
    if (!page) {
      const limit = Math.min(Math.max(Number(body?.limit) || 100, 1), 500);
      await verifyV2WireCursorFile(logDir, registration.file, registration.frozenCursor);
      page = registration.pageIndex && !registration.pageIndex.part
        ? readV2WirePageFromIndex(registration.pageIndex, {
            cursor: registration.frozenCursor,
            beforeSeq: registration.nextBeforeSeq,
            limit,
            deferSummaries: typeof readSummaries === 'function',
          })
        : await readPage(logDir, registration.file, {
            cursor: registration.frozenCursor,
            beforeSeq: registration.nextBeforeSeq,
            limit,
          });
      if (registration.pageIndex && !registration.pageIndex.part && typeof readSummaries === 'function'
          && page.checkpoint.winners.length > 0) {
        // The frozen winner slice is cheap and synchronous. All summary-file
        // indexing, reads, validation and canonical rebuilds stay in a Reader
        // Worker so a first history page cannot block unrelated HTTP APIs.
        const summaries = await readSummaries(
          logDir,
          registration.file,
          page.summaryWinners || page.checkpoint.winners,
        );
        page = Object.freeze({ ...page, summaries: Object.freeze(summaries) });
      }
      // The summary/page worker can overlap rotation or replacement. A
      // previously issued, unacknowledged page still replays verbatim.
      await verifyV2WireCursorFile(logDir, registration.file, registration.frozenCursor);
      pageToken = randomBytes(18).toString('base64url');
      registration.pendingPage = {
        token: pageToken,
        page,
        nextBeforeSeq: page.start.nextBeforeSeq,
        hasMore: !!page.start.hasMore,
      };
    }
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-CX-Log-Protocol': `log-v2-wire/${LOG_V2_WIRE_VERSION}`,
    });
    if (!await writeControlNdjson(req, res, {
      ...page.start,
      objectHandle: body.handle,
      pageToken,
    })) return;
    if (!await writeControlNdjson(req, res, page.checkpoint)) return;
    if (page.summaries.length > 0 && !await writeControlNdjson(req, res, {
      kind: LOG_V2_WIRE_KINDS.summaries, version: LOG_V2_WIRE_VERSION,
      archive: page.start.archive, values: page.summaries,
    })) return;
    if (!await writeControlNdjson(req, res, page.end)) return;
    // Object access is available immediately, but the page cursor remains
    // unchanged until the client acknowledges successful parse/projection in
    // its next request. A socket write is not proof that the browser received
    // the complete NDJSON response.
    extendHandleFromCheckpoint(registration, page.checkpoint);
    res.end();
  } catch (error) {
    const status = error.code === 'CXV_LOG_V2_WIRE_RESET_REQUIRED' ? 409
      : error.code === 'CXV_LOG_V2_PAGE_BUSY' ? 409
      : error.code === 'ACCESS_DENIED' ? 403
        : error.code === 'CXV_LOG_V2_CONTROL_LIMIT' ? 413 : 500;
    if (!res.headersSent) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message, code: error.code || 'CXV_LOG_V2_PAGE_FAILED' }));
    } else if (!res.writableEnded) res.end();
  } finally {
    if (pageLease && pageRegistration) pageRegistration.pagePending = false;
  }
}

export async function serveLogV2Objects(req, res, { logDir, body }) {
  if (activeObjectRequests >= MAX_CONCURRENT_OBJECT_REQUESTS) {
    res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
    res.end(JSON.stringify({ error: 'Too many concurrent V2 object requests' }));
    return;
  }
  activeObjectRequests++;
  let closed = false;
  const objects = [];
  const onClose = () => { closed = true; };
  req.on('close', onClose);
  try {
    const { selected, sessionDir } = authorizeV2ObjectBatch(logDir, body || {});
    // Verify every selected object before sending response headers so corrupt
    // content can never be partially disclosed. The second pass streams raw
    // canonical JSON and avoids a full-object server heap allocation.
    for (const ref of selected) objects.push({ ref, ...await verifyStreamableObject(sessionDir, ref) });
    if (closed) return;
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-CX-Log-Protocol': `log-v2-wire/${LOG_V2_WIRE_VERSION}`,
    });
    for (const object of objects) {
      if (closed || res.destroyed || res.writableEnded) return;
      if (!await streamVerifiedObject(req, res, object.ref, object.fd, () => closed)) return;
    }
    if (!closed) res.end();
  } catch (error) {
    if (!res.headersSent) {
      const status = error.code === 'ACCESS_DENIED' ? 403
        : error.code === 'CXV_LOG_V2_WIRE_RESET_REQUIRED' ? 409
          : error.code === 'CXV_LOG_V2_OBJECT_LIMIT' ? 413 : 500;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message, code: error.code || 'CXV_LOG_V2_OBJECT_FAILED' }));
    } else if (!res.writableEnded) res.end();
  } finally {
    for (const object of objects) {
      try { closeSync(object.fd); } catch {}
    }
    activeObjectRequests--;
    req.off('close', onClose);
  }
}

export async function serveLogV2Live(req, res, {
  logDir,
  file,
  getActiveFile,
  afterSeq,
  generation,
  objectHandle,
}) {
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'No active V2 session' }));
    return;
  }
  const registration = objectHandles.get(objectHandle);
  const resumeCursor = registration?.liveCursors?.get(afterSeq);
  if (!registration || registration.file !== file || registration.archive.generation !== generation
      || !resumeCursor
      || !registration.allowLive
      || !retainV2ObjectHandle(objectHandle, registration.archive)) {
    res.writeHead(409, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'V2 object handle expired', code: 'CXV_LOG_V2_WIRE_RESET_REQUIRED' }));
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-CX-Log-Protocol': `log-v2-wire/${LOG_V2_WIRE_VERSION}`,
  });
  let stopped = false;
  let stopWatch = () => {};
  let heartbeat;
  let activeCheck;
  const close = () => {
    if (stopped) return;
    stopped = true;
    stopWatch();
    clearInterval(heartbeat);
    clearInterval(activeCheck);
    releaseV2ObjectHandle(objectHandle);
  };
  const finish = () => {
    if (stopped) return;
    close();
    try { if (!res.writableEnded) res.end(); }
    catch { try { res.destroy?.(); } catch {} }
  };
  const onWriteError = (error) => {
    console.warn('[cxv:log-v2.live-write]', error);
    finish();
  };
  const sendRaw = async (event, data, id = null) => {
    if (stopped || res.destroyed || res.writableEnded) return false;
    if (event === 'ping' && res.writableNeedDrain) return false;
    const payload = `${id ? `id: ${id}\n` : ''}event: ${event}\ndata: ${data}\n\n`;
    if (res.write(payload)) return true;
    return waitForDrain(req, res);
  };
  const sendNow = async (event, value, id = null) => {
    const encoded = encodeV2ControlFragments(value, { id: `s${nextFragmentId++}`, event });
    if (!encoded.frames) return sendRaw(event, encoded.json, id);
    for (let index = 0; index < encoded.frames.length; index++) {
      const resumeId = index === encoded.frames.length - 1 ? id : null;
      if (!await sendRaw('v2_fragment', JSON.stringify(encoded.frames[index]), resumeId)) return false;
    }
    return true;
  };
  // Every frame for one SSE response shares one output chain. In particular a
  // reset or heartbeat cannot be inserted between fragments of a commit.
  let sendChain = Promise.resolve(true);
  const send = (event, value, id = null) => {
    const result = sendChain.then(() => sendNow(event, value, id)).catch(error => {
      onWriteError(error);
      return false;
    });
    sendChain = result;
    return result;
  };
  try {
    stopWatch = watchV2Timeline({
      logDir,
      file,
      timelinePath: resolveV2SessionFile(logDir, file).timelinePath,
      cursor: resumeCursor,
      seedCheckpoint: registration.liveCheckpoint,
      onCommits: async (commits) => {
        for (const commit of commits) {
          if (!await send('v2_commit', commit, `${generation}:${commit.frame.timeline.seq}`)) break;
          extendV2ObjectHandle(objectHandle, commit.frame.archive, commit.frame);
        }
      },
      onError: async (error) => {
        await send('v2_reset', {
          code: error.code || 'CXV_LOG_V2_LIVE_FAILED', message: error.message,
        });
        finish();
      },
    });
  } catch (error) {
    if (error.code === 'CXV_LOG_V2_WIRE_RESET_REQUIRED' || error.code === SNAPSHOT_CHANGED) {
      await send('v2_reset', { code: 'CXV_LOG_V2_WIRE_RESET_REQUIRED', message: error.message });
      finish();
    } else onWriteError(error);
    return;
  }
  heartbeat = setInterval(() => { void send('ping', {}); }, 15_000);
  let activeCheckRunning = false;
  activeCheck = setInterval(async () => {
    if (activeCheckRunning || stopped) return;
    activeCheckRunning = true;
    try {
      if (await getActiveFile() !== file) {
        await send('v2_reset', { code: 'CXV_LOG_V2_ARCHIVE_CHANGED' });
        finish();
      }
    } catch (error) {
      await send('v2_reset', {
        code: error.code || 'CXV_LOG_V2_ACTIVE_CHECK_FAILED', message: error.message,
      });
      finish();
    } finally {
      activeCheckRunning = false;
    }
  }, 1000);
  req.on('close', close);
  res.on('close', close);
  res.on('error', onWriteError);
}
