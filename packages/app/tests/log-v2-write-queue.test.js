import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { LogV2WriteQueue } from '../lib/log-v2/write-queue.js';
import { materializeSessionArchive, readV2WireSnapshotAsync } from '../lib/log-v2/materializer.js';
import { appendedThrough, confirmsAppend, fileStamp, rememberAppend } from '../lib/log-v2/timeline-version.js';

function queueOptions(root) {
  return {
    rootDir: root,
    minFreeBytes: 0,
    minFreePercent: 0,
    durability: 'durable',
  };
}

function context(sessionId = 'session-worker') {
  return {
    source: 'app-server',
    cwd: '/workspace/project',
    projectId: 'project',
    thread: { id: sessionId, sessionId },
  };
}

function entry(timestamp, payload = timestamp) {
  return {
    timestamp,
    url: 'codex://item/test',
    body: { input: [{ type: 'message', text: payload }] },
    response: { status: 200, body: { content: [] } },
    mainAgent: true,
  };
}

test('durable V2 writes run in one ordered worker and flush through the last commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-queue-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  try {
    const first = queue.enqueue(entry('2026-07-17T01:00:00.000Z'), context());
    const second = queue.enqueue(entry('2026-07-17T01:00:01.000Z'), context());
    const flushed = await queue.flush();
    const [firstResult, secondResult] = await Promise.all([first, second]);

    assert.equal(firstResult.seq, 1);
    assert.equal(secondResult.seq, 2);
    assert.equal(firstResult.accepted, true);
    assert.equal(firstResult.durable, true);
    assert.equal(flushed.durable, true);
    assert.equal(flushed.written, 2);
    assert.equal(queue.snapshot().pendingWrites, 0);
    assert.equal(existsSync(join(secondResult.sessionDir, 'timeline.jsonl')), true);
  } finally {
    await queue.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a busy reader can confirm its exact interval after later receipts arrive, never a gap', () => {
  const fileId = 'fixture:timeline';
  const gap = { fileId, before: '1:1:200', after: '3:3:400' };
  rememberAppend({ fileId, before: '1:1:200', after: '2:2:300' });
  rememberAppend({ fileId, before: '3:3:400', after: '4:4:500' });
  assert.equal(confirmsAppend(gap), false);
  rememberAppend({ fileId, before: '2:2:300', after: '3:3:400' });
  assert.equal(confirmsAppend(gap), true);
  assert.equal(confirmsAppend({ ...gap, fileId: 'other' }), false);
  assert.equal(confirmsAppend({ ...gap, after: '9:9:400' }), false);
});

test('a writer worker reports consecutive appends privately and breaks the link after an external edit', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-receipt-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  t.after(async () => { await queue.close(); rmSync(root, { recursive: true, force: true }); });
  const write = i => queue.enqueue(entry(new Date(1800000000000 + i * 1000).toISOString()), context());
  const first = await write(1);
  const timeline = join(first.sessionDir, 'timeline.jsonl');
  const file = relative(root, timeline).split('\\').join('/');
  const snapshot = () => readV2WireSnapshotAsync(root, file);
  const before = (await snapshot()).end.cursor;
  const second = await write(2);
  assert.equal('appendReceipt' in second, false);
  assert.deepEqual(Object.keys(second.timelineRef).sort(), ['checksum', 'length', 'offset']);
  const after = statSync(timeline, { bigint: true });
  const [mtime, ctime] = before.fileVersion.split(':');
  const precise = String(after.mtimeNs) !== mtime && String(after.ctimeNs) !== ctime;
  assert.equal(appendedThrough(before), precise ? fileStamp(after) : null);
  const cursor = (await snapshot()).end.cursor;
  utimesSync(timeline, 1, 1);
  await write(3);
  assert.equal(appendedThrough(cursor), null);
});

test('durable write pressure does not monopolize the caller event loop', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-pressure-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  try {
    const writeContext = context('session-pressure');
    const payload = 'x'.repeat(256 * 1024);
    const writes = [];
    const started = Date.now();
    for (let index = 0; index < 24; index++) {
      const timestamp = new Date(Date.UTC(2026, 6, 17, 1, 0, index)).toISOString();
      writes.push(queue.enqueue(entry(timestamp, payload), writeContext));
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(Date.now() - started < 250, 'caller event loop was blocked by durable writes');
    await queue.flush();
    const results = await Promise.all(writes);
    assert.equal(results.at(-1).seq, 24);
  } finally {
    await queue.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a backlog snapshots inputs at admission and dispatches one job at a time including barriers', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-backlog-'));
  const queue = new LogV2WriteQueue(queueOptions(root), { maxPending: 6 });
  t.after(async () => { await queue.close(); rmSync(root, { recursive: true, force: true }); });
  const post = queue.worker.postMessage.bind(queue.worker);
  const sent = [];
  queue.worker.postMessage = message => { sent.push(message.type); post(message); };
  const writes = [];
  let barrier;
  for (let i = 0; i < 6; i++) {
    const value = entry(new Date(1800000000000 + i * 1000).toISOString(), 'entry-' + i);
    const ctx = context();
    writes.push(queue.enqueue(value, ctx));
    value.body.input[0].text = 'edited';
    ctx.thread.id = ctx.thread.sessionId = 'other';
    if (i === 2) barrier = queue.flush();
  }
  assert.equal(queue.snapshot().pendingWrites, 6);
  assert.throws(() => queue.enqueue(entry('overflow'), context()), { code: 'CXV_LOG_V2_WRITE_QUEUE_OVERFLOW' });
  const closing = queue.close();
  assert.deepEqual(sent, ['write']);
  assert.equal((await barrier).written, 3);
  assert.equal((await closing).written, 6);
  assert.deepEqual(sent, ['write', 'write', 'write', 'flush', 'write', 'write', 'write', 'flush']);
  const results = await Promise.all(writes);
  assert.deepEqual(results.map(value => value.seq), [1, 2, 3, 4, 5, 6]);
  const disk = materializeSessionArchive(results[0].sessionDir).entries;
  assert.deepEqual(disk.map(value => value.body.input[0].text), writes.map((_, i) => 'entry-' + i));
  assert.equal(queue.snapshot().pendingWrites, 0);
});

test('clone failures and a failed delayed post do not strand the next write or barrier', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-dispatch-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  t.after(async () => { await queue.close(); rmSync(root, { recursive: true, force: true }); });
  const post = queue.worker.postMessage.bind(queue.worker);
  queue.worker.postMessage = message => {
    if (message.entry?.body.input[0].text === 'fail') throw new Error('failed post');
    post(message);
  };
  const write = text => queue.enqueue(entry('2026-07-17T03:00:00.000Z', text), context());
  const first = [write('one'), write('two')];
  const bad = write(() => {});
  const failed = write('fail');
  const last = write('last');
  await assert.rejects(bad, { name: 'DataCloneError' });
  await assert.rejects(failed, /failed post/);
  assert.equal((await queue.flush()).written, 3);
  assert.deepEqual((await Promise.all([...first, last])).map(value => value.seq), [1, 2, 3]);
  assert.equal(queue.snapshot().pendingWrites, 0);
});

test('worker failure rejects both posted and waiting jobs, including a queued close', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-fatal-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  t.after(async () => { await queue.close().catch(() => {}); rmSync(root, { recursive: true, force: true }); });
  queue.worker.postMessage = () => {}; // Leave the in-flight job without a reply.
  const jobs = Array.from({ length: 6 }, () => queue.enqueue(entry('pending'), context()));
  const settled = Promise.allSettled([...jobs, queue.flush(), queue.close()]);
  await queue.worker.terminate();
  for (const result of await settled) {
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason.code, 'CXV_LOG_V2_WRITE_WORKER_EXITED');
  }
  assert.equal(queue.snapshot().pendingWrites, 0);
  assert.equal(queue.snapshot().fatal, true);
});

test('overflow is observable while a flush barrier remains admissible at capacity', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-overflow-'));
  const queue = new LogV2WriteQueue(queueOptions(root), { maxPending: 1 });
  try {
    const first = queue.enqueue(
      entry('2026-07-17T02:00:00.000Z', 'x'.repeat(512 * 1024)),
      context('session-overflow'),
    );
    assert.throws(
      () => queue.enqueue(entry('2026-07-17T02:00:01.000Z'), context('session-overflow')),
      error => error?.code === 'CXV_LOG_V2_WRITE_QUEUE_OVERFLOW',
    );
    const status = queue.snapshot();
    assert.equal(status.pendingWrites, 1);
    assert.equal(status.overflowedWrites, 1);
    assert.equal(status.lastQueueErrorCode, 'CXV_LOG_V2_WRITE_QUEUE_OVERFLOW');

    const flushed = await queue.flush();
    assert.equal(flushed.durable, true);
    assert.equal((await first).durable, true);
    assert.equal(queue.snapshot().lastAdmissionErrorCode, 'CXV_LOG_V2_WRITE_QUEUE_OVERFLOW');
  } finally {
    await queue.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('close seals admission before draining every previously accepted write', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-close-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  try {
    const accepted = queue.enqueue(
      entry('2026-07-17T03:00:00.000Z'),
      context('session-close'),
    );
    const closing = queue.close();
    assert.throws(
      () => queue.enqueue(entry('2026-07-17T03:00:01.000Z'), context('session-close')),
      error => error?.code === 'CXV_LOG_V2_WRITE_QUEUE_CLOSING',
    );
    assert.equal((await accepted).durable, true);
    const drained = await closing;
    assert.equal(drained.written, 1);
    assert.equal(drained.durable, true);
    assert.equal(queue.snapshot().closed, true);
  } finally {
    await queue.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});

test('an unexpected idle worker exit is fatal and future barriers fail promptly', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-write-exit-'));
  const queue = new LogV2WriteQueue(queueOptions(root));
  try {
    await new Promise(resolve => {
      if (queue.snapshot().ready) resolve();
      else queue.worker.once('message', resolve);
    });
    await queue.worker.terminate();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(queue.snapshot().fatal, true);
    assert.equal(queue.snapshot().ready, false);
    assert.throws(
      () => queue.flush(),
      error => error?.code === 'CXV_LOG_V2_WRITE_WORKER_EXITED',
    );
  } finally {
    await queue.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});
