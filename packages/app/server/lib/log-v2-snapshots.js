import { setImmediate } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { sameWireArchive } from '@cxv/core/log-v2/wire-schema';
import { SNAPSHOT_CHANGED, withTimeline } from '../../lib/log-v2/timeline-read.js';
import { fileId, fileStamp } from '../../lib/log-v2/timeline-version.js';

// Only the initial HTTP window participates. The byte budget measures input
// (active timeline and shard baseline), not the size of the resulting JS heap.
const MAX_READS = 8;
const MAX_JOINERS = 64;
const MAX_INPUT_BYTES = 32 * 1024 * 1024;
const reads = new Map();
let inputBytes = 0;

function sampleBoundary(logDir, file) {
  return withTimeline(logDir, file, null, SNAPSHOT_CHANGED, source => ({
    sessionDir: source.sessionDir,
    archive: source.archive,
    part: source.part,
    cuts: source.cuts,
    id: fileId(source.stat),
    stamp: fileStamp(source.stat),
    bytes: source.fileSize + (source.layout.cuts.at(-1)?.baselineRef.length ?? 0),
  }));
}

function matches(boundary, result) {
  const cursor = result.end.cursor;
  const index = result.pageIndex;
  return index?.sessionDir === boundary.sessionDir && index.part === boundary.part
    && index.cutsHash === boundary.cuts && sameWireArchive(cursor.archive, boundary.archive)
    && cursor.fileId === boundary.id && cursor.fileVersion?.startsWith(boundary.stamp + ':');
}

function release(key, task) {
  if (reads.get(key) === task) {
    reads.delete(key);
    inputBytes -= task.bytes;
  }
}

// Never share the response, recovery decision, capability, or page state.
// Drop the task as soon as the worker settles, before any HTTP backpressure.
export async function readWindow(read, res, { logDir, file, limit, readOnly, scope }, compact) {
  const run = signal => read(logDir, file, { limit }, signal);
  if (!scope) return run();
  let boundary;
  try { boundary = sampleBoundary(logDir, file); }
  catch { return run(); } // The authoritative reader classifies file errors.
  const key = JSON.stringify([scope, readOnly, logDir, file, limit, boundary]);
  let task = reads.get(key);
  const joined = !!task;
  if (task) {
    if (task.read !== read || task.count >= MAX_JOINERS) return run();
  } else {
    if (reads.size >= MAX_READS || inputBytes + boundary.bytes > MAX_INPUT_BYTES) return run();
    task = { read, bytes: boundary.bytes, controller: new AbortController(), count: 0, waiting: 0 };
    const { signal } = task.controller;
    task.promise = Promise.resolve(run(signal))
      .then(snapshot => compact(snapshot, file, readOnly, scope, signal))
      .finally(() => release(key, task));
    reads.set(key, task);
    inputBytes += task.bytes;
  }

  task.count++;
  task.waiting++;
  let canceled = false;
  const cancel = () => {
    canceled = true;
    if (--task.waiting === 0) {
      release(key, task);
      task.controller.abort();
    }
  };
  res.once('close', cancel);
  try {
    const result = await task.promise;
    // A writer may have published another part or appended between sampling
    // and worker startup. Only the original requester owns that newer read.
    if (joined && !canceled && !matches(boundary, result)) return run();
    return result;
  } catch (error) {
    // Recovery attaches classification and causes to its own error.
    if (!joined) throw error;
    throw Object.assign(new Error(error.message), error, { stack: error.stack });
  } finally {
    res.off('close', cancel);
    if (!canceled) task.waiting--;
  }
}

// A worker's structured clone loses Object.freeze. Freeze the old plain
// records before another handle can reference them, including nested refs.
function freezeRecord(record) {
  if (!record || typeof record !== 'object' || Object.isFrozen(record)) return;
  Object.freeze(record);
  for (const child of Object.values(record)) freezeRecord(child);
}

// Compare only like positions. Moved, edited or new records simply keep the
// worker's value. Neither the outgoing window nor the previous arrays change.
export async function reuseSnapshotRecords(snapshot, previous, signal) {
  let deadline = performance.now() + 2;
  async function reuse(current, prior) {
    if (!prior?.length || !current.length) return current;
    const values = current.slice();
    for (let i = 0; i < Math.min(current.length, prior.length); i++) {
      if (i % 64 === 0 && performance.now() >= deadline) {
        await setImmediate();
        signal.throwIfAborted();
        deadline = performance.now() + 2;
      }
      // A single imported revision can contain the entire input history.
      // Don't walk an unbounded append array in one main-thread comparison.
      if (current[i].append?.length > 512) continue;
      if (isDeepStrictEqual(current[i], prior[i])) {
        freezeRecord(prior[i]);
        values[i] = prior[i];
      }
    }
    return Object.freeze(values);
  }
  const { pageIndex, liveCheckpoint } = snapshot;
  const values = await reuse(pageIndex.values, previous.pageIndex.values);
  let seed = liveCheckpoint;
  if (liveCheckpoint && previous.liveCheckpoint) {
    const old = previous.liveCheckpoint;
    const entries = await reuse(liveCheckpoint.entries, old.entries);
    const threads = [];
    for (const [i, thread] of liveCheckpoint.threads.entries()) {
      const prior = old.threads[i];
      threads.push(prior?.threadId === thread.threadId
        ? { ...thread, nodes: await reuse(thread.nodes, prior.nodes) } : thread);
    }
    seed = { ...liveCheckpoint, entries, threads };
  }
  return { ...snapshot, pageIndex: { ...pageIndex, values }, liveCheckpoint: seed };
}
