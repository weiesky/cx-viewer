import { watchFile, unwatchFile } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  checkpointWireArchiveState,
  createWireArchiveState,
} from "@cxv/core/log-v2/reducer";
import { createV2WireLiveReader } from './materializer.js';
import {
  assertV2WireCursorFile,
  readV2WireSnapshot,
} from './transport.js';

const MAX_REPLAY_COMMITS = 512;
const MAX_REPLAY_BYTES = 16 * 1024 * 1024;
const MAX_SUBSCRIBER_QUEUE_COMMITS = 256;
const MAX_SUBSCRIBER_QUEUE_BYTES = 16 * 1024 * 1024;
const IDLE_PUBLISHER_TTL_MS = 30_000;
const publishers = new Map();
const commitSizeCache = new WeakMap();

function commitBytes(commit) {
  let bytes = commitSizeCache.get(commit);
  if (bytes === undefined) {
    bytes = Buffer.byteLength(JSON.stringify(commit));
    commitSizeCache.set(commit, bytes);
  }
  return bytes;
}

function publisherKey(timelinePath, generation) {
  return `${timelinePath}\u0000${generation}`;
}

function closePublisher(source) {
  if (source.closed) return;
  source.closed = true;
  if (source.timer) clearTimeout(source.timer);
  if (source.closeTimer) clearTimeout(source.closeTimer);
  unwatchFile(source.timelinePath, source.listener);
  unwatchFile(source.manifestPath, source.listener);
  publishers.delete(source.key);
  source.reader.close();
}

function resetPublisher(source, error) {
  for (const subscriber of [...source.subscribers]) {
    Promise.resolve(subscriber.onError(error)).finally(() => closeSubscriber(source, subscriber));
  }
  closePublisher(source);
}

function closeSubscriber(source, subscriber) {
  if (subscriber.closed) return;
  subscriber.closed = true;
  source.subscribers.delete(subscriber);
  if (!source.closed && source.subscribers.size === 0 && !source.closeTimer) {
    source.closeTimer = setTimeout(() => {
      source.closeTimer = null;
      if (source.subscribers.size === 0) closePublisher(source);
    }, IDLE_PUBLISHER_TTL_MS);
  }
}

function enqueue(source, subscriber, commits) {
  if (subscriber.closed || commits.length === 0) return;
  const bytes = commits.reduce((sum, commit) => sum + commitBytes(commit), 0);
  if (subscriber.pendingCommits + commits.length > MAX_SUBSCRIBER_QUEUE_COMMITS
      || subscriber.pendingBytes + bytes > MAX_SUBSCRIBER_QUEUE_BYTES) {
    Promise.resolve(subscriber.onError(Object.assign(new Error('V2 live subscriber queue overflow'), {
      code: 'CXV_LOG_V2_WIRE_RESET_REQUIRED',
    }))).finally(() => closeSubscriber(source, subscriber));
    return;
  }
  subscriber.pendingCommits += commits.length;
  subscriber.pendingBytes += bytes;
  subscriber.chain = subscriber.chain.then(async () => {
    if (!subscriber.closed) await subscriber.onCommits(commits);
  }).catch(async (error) => {
    if (!subscriber.closed) await subscriber.onError(error);
    closeSubscriber(source, subscriber);
  }).finally(() => {
    subscriber.pendingCommits -= commits.length;
    subscriber.pendingBytes -= bytes;
  });
}

function replayFor(source, cursor) {
  if (cursor.throughSeq === source.cursor.throughSeq) return [];
  if (cursor.throughSeq > source.cursor.throughSeq) return null;
  const replay = source.ring.filter(commit => commit.frame.timeline.seq > cursor.throughSeq);
  if (replay.length === 0 || replay[0].frame.timeline.seq !== cursor.throughSeq + 1
      || replay[replay.length - 1].frame.timeline.seq !== source.cursor.throughSeq) return null;
  return replay;
}

function schedulePump(source) {
  if (source.closed || source.timer) return;
  source.timer = setTimeout(() => {
    source.timer = null;
    void pump(source);
  }, 25);
}

function waitForIdle(source) {
  if (!source.running) return Promise.resolve();
  return new Promise(resolve => source.idleWaiters.push(resolve));
}

async function pump(source) {
  if (source.closed) return;
  if (source.running) { source.pending = true; return; }
  source.running = true;
  try {
    const result = await source.reader.read(source.cursor);
    if (source.closed) return;
    if (result.commits.length > 0) {
      const commits = result.commits;
      for (const commit of commits) {
        source.ring.push(commit);
        source.ringBytes += commitBytes(commit);
      }
      while (source.ring.length > MAX_REPLAY_COMMITS || source.ringBytes > MAX_REPLAY_BYTES) {
        source.ringBytes -= commitBytes(source.ring.shift());
      }
      source.cursor = result.cursor;
      for (const subscriber of source.subscribers) enqueue(source, subscriber, commits);
    } else {
      source.cursor = result.cursor;
    }
  } catch (error) {
    // Reducer validation may have failed after partially applying a suffix.
    // Retire this publisher so no reconnect can observe mixed cursor/state.
    resetPublisher(source, error);
  } finally {
    source.running = false;
    for (const resolve of source.idleWaiters.splice(0)) resolve();
    if (source.pending) { source.pending = false; queueMicrotask(() => { void pump(source); }); }
  }
}

function createPublisher({ logDir, file, timelinePath, cursor, seedCheckpoint = null }) {
  const key = publisherKey(timelinePath, cursor.archive.generation);
  let checkpoint;
  if (cursor.throughSeq === 0 && cursor.timelineBytes === 0) {
    checkpoint = checkpointWireArchiveState(createWireArchiveState(cursor.archive));
  } else if (seedCheckpoint
      && seedCheckpoint.throughSeq === cursor.throughSeq
      && seedCheckpoint.timelineBytes === cursor.timelineBytes) {
    checkpoint = seedCheckpoint;
  } else {
    const seed = readV2WireSnapshot(logDir, file, {
      throughSeq: cursor.throughSeq,
      expectedCursor: cursor,
      includeRevisionState: true,
    });
    if (seed.end.cursor.timelineBytes !== cursor.timelineBytes) {
      const error = new Error('V2 live publisher cursor no longer matches the archive');
      error.code = 'CXV_LOG_V2_WIRE_RESET_REQUIRED';
      throw error;
    }
    checkpoint = seed.checkpoint;
  }
  const source = {
    key, logDir, file, timelinePath, cursor,
    manifestPath: join(dirname(join(logDir, file)), 'manifest.json'),
    reader: createV2WireLiveReader({ logDir, file, timelinePath, checkpoint }),
    ring: [], ringBytes: 0, subscribers: new Set(),
    running: false, pending: false, closed: false, timer: null, closeTimer: null,
    listener: null, idleWaiters: [],
  };
  source.listener = () => schedulePump(source);
  watchFile(timelinePath, { interval: 250 }, source.listener);
  watchFile(source.manifestPath, { interval: 250 }, source.listener);
  publishers.set(key, source);
  // Close the snapshot/subscribe registration race.
  queueMicrotask(() => { void pump(source); });
  return source;
}

/** Subscribes to one process-wide canonical timeline publisher. */
export function watchV2Timeline({ logDir, file, timelinePath, cursor, seedCheckpoint = null, onCommits, onError }) {
  const key = publisherKey(timelinePath, cursor.archive.generation);
  // A publisher can outlive the file version it has buffered. Check both
  // sides before replaying anything, including an equal-sequence reconnect.
  assertV2WireCursorFile(logDir, file, cursor);
  let source = publishers.get(key);
  if (source && (source.cursor.fileId !== cursor.fileId || source.cursor.fileVersion !== cursor.fileVersion)) {
    try { assertV2WireCursorFile(logDir, file, source.cursor); }
    catch (error) {
      if (error.code !== 'CXV_LOG_V2_WIRE_RESET_REQUIRED') throw error;
      resetPublisher(source, error);
      source = null;
    }
  }
  source ??= createPublisher({ logDir, file, timelinePath, cursor, seedCheckpoint });
  if (source.closeTimer) { clearTimeout(source.closeTimer); source.closeTimer = null; }
  // A worker snapshot can observe commits slightly ahead of an already-open
  // publisher. Catch the shared source up before deciding the cursor is invalid.
  const subscriber = {
    onCommits, onError, chain: Promise.resolve(), pendingCommits: 0, pendingBytes: 0, closed: false,
  };
  const finishReplay = () => {
    if (subscriber.closed) return;
    if (source.closed) {
      onError(Object.assign(new Error('V2 live publisher retired'), { code: 'CXV_LOG_V2_WIRE_RESET_REQUIRED' }));
      return;
    }
    // Registration and replay are one synchronous critical section. A
    // snapshot-ahead subscriber must not receive the catch-up suffix before
    // its own cursor has become the publisher baseline.
    source.subscribers.add(subscriber);
    const replay = replayFor(source, cursor);
    if (replay === null) {
      Promise.resolve(onError(Object.assign(new Error('V2 live replay cursor is no longer available'), {
        code: 'CXV_LOG_V2_WIRE_RESET_REQUIRED',
      }))).finally(() => closeSubscriber(source, subscriber));
    } else {
      enqueue(source, subscriber, replay);
    }
  };
  if (source.cursor.throughSeq < cursor.throughSeq) {
    (async () => {
      while (!source.closed && source.cursor.throughSeq < cursor.throughSeq) {
        await pump(source);
        await waitForIdle(source);
      }
      finishReplay();
    })().catch(async error => {
      if (!subscriber.closed) await onError(error);
      closeSubscriber(source, subscriber);
    });
  } else {
    finishReplay();
  }
  return () => closeSubscriber(source, subscriber);
}

export function getV2TimelineWatcherStats() {
  return Object.freeze({
    publishers: publishers.size,
    subscribers: [...publishers.values()].reduce((sum, source) => sum + source.subscribers.size, 0),
  });
}

export function closeIdleV2TimelinePublishers() {
  for (const source of [...publishers.values()]) {
    if (source.subscribers.size === 0) closePublisher(source);
  }
}
