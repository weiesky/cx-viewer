import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';

import { LogV2Writer } from '../lib/log-v2/writer.js';
import { readV2WireSnapshotAsync } from '../lib/log-v2/materializer.js';
import { readV2WireCommitsFromCursor, readV2WireSnapshot, readV2WireSummariesForWinners } from '../lib/log-v2/transport.js';
import { closeIdleV2TimelinePublishers, getV2TimelineWatcherStats } from '../lib/log-v2/timeline-watcher.js';
import {
  classifyActiveSnapshotError,
  createActiveV2RecoveryState,
  extendV2ObjectHandle,
  parseKnownV2Cursor,
  registerV2ObjectHandle,
  resolveV2ObjectBatch,
  serveLogV2Live,
  serveLogV2Objects,
  serveLogV2Page,
  serveLogV2Snapshot,
} from '../server/lib/log-v2-routes.js';

function mockResponse() {
  const response = new EventEmitter();
  response.status = 0;
  response.headers = {};
  response.body = '';
  response.writeHead = (status, headers = {}) => { response.status = status; response.headers = headers; };
  response.write = (value) => {
    response.body += value;
    response.emit('body-write');
    return true;
  };
  response.end = (value = '') => { response.body += value; response.writableEnded = true; };
  return response;
}

function waitForBody(response, pattern, timeoutMs = 2000) {
  if (pattern.test(response.body)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      response.off('body-write', onWrite);
    };
    const onWrite = () => {
      if (!pattern.test(response.body)) return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timed out waiting for response body to match ${pattern}`));
    }, timeoutMs);
    timer.unref?.();
    response.on('body-write', onWrite);
    // Close the check/listener registration race.
    onWrite();
  });
}

test('object hydration is archive-scoped, reference-whitelisted and returns verified raw JSON', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-object-api-'));
  try {
    const writer = LogV2Writer.open({
      rootDir: root, projectId: 'project', canonicalCwd: '/workspace/project',
      sessionId: 'session', rootThreadId: 'session', source: 'app-server', startReason: 'startup',
      durability: 'buffered',
    });
    writer.append({
      timestamp: '2026-07-15T00:00:00.000Z', url: 'codex://one',
      body: { input: [{ role: 'user', content: 'hello' }] }, response: { status: 200 },
    }, { sessionId: 'session', rootThreadId: 'session', threadId: 'session', agentRole: 'main', isRoot: true });
    const file = relative(root, join(writer.sessionDir, 'timeline.jsonl')).split('\\').join('/');
    const snapshot = readV2WireSnapshot(root, file);
    const handle = registerV2ObjectHandle(file, snapshot);
    const firstRef = Object.values(snapshot.checkpoint.winners[0].descriptor.parts)[0];
    const values = resolveV2ObjectBatch(root, { handle, archive: snapshot.start.archive, hashes: [firstRef.hash, firstRef.hash] });

    assert.equal(values.length, 1);
    assert.equal(values[0].hash, firstRef.hash);
    assert.doesNotThrow(() => JSON.parse(values[0].raw));
    const streamed = mockResponse();
    await serveLogV2Objects(new EventEmitter(), streamed, {
      logDir: root,
      body: { handle, archive: snapshot.start.archive, hashes: [firstRef.hash] },
    });
    assert.equal(streamed.status, 200);
    const streamedFrame = JSON.parse(streamed.body.trim());
    assert.equal(streamedFrame.hash, firstRef.hash);
    assert.equal(streamedFrame.bytes, firstRef.bytes);
    assert.throws(() => resolveV2ObjectBatch(root, {
      handle, archive: snapshot.start.archive, hashes: ['f'.repeat(64)],
    }), error => error.code === 'ACCESS_DENIED');
    assert.throws(() => resolveV2ObjectBatch(root, {
      handle, archive: { ...snapshot.start.archive, generation: 'other' }, hashes: [firstRef.hash],
    }), error => error.code === 'CXV_LOG_V2_WIRE_RESET_REQUIRED');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('snapshot validation refreshes the handle without retransmitting an unchanged checkpoint', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-snapshot-cache-'));
  try {
    const writer = LogV2Writer.open({
      rootDir: root, projectId: 'project', canonicalCwd: '/workspace/project',
      sessionId: 'session', rootThreadId: 'session', source: 'app-server', startReason: 'startup',
      durability: 'buffered',
    });
    writer.append({ timestamp: '2026-07-15T00:00:00.000Z', url: 'codex://one', body: { input: [] } }, {
      sessionId: 'session', rootThreadId: 'session', threadId: 'session', agentRole: 'main', isRoot: true,
    });
    const file = relative(root, join(writer.sessionDir, 'timeline.jsonl')).split('\\').join('/');
    const snapshot = readV2WireSnapshot(root, file);
    const response = mockResponse();
    await serveLogV2Snapshot(new EventEmitter(), response, {
      logDir: root,
      file,
      limit: 10,
      knownCursor: { ...snapshot.end.cursor, windowCount: 1 },
      readSnapshot: async () => snapshot,
    });
    assert.equal(response.status, 200);
    assert.match(response.body, /"notModified":true/);
    assert.doesNotMatch(response.body, /log-v2-wire\.checkpoint/);
    assert.doesNotMatch(response.body, /log-v2-wire\.summaries/);
    assert.match(response.body, /"objectHandle":"[^"]+"/);
    assert.equal(response.headers['X-CX-Log-Snapshot-Validated'], '1');
    for (const knownCursor of [snapshot.end.cursor, { ...snapshot.end.cursor, windowCount: 0 },
      { ...snapshot.end.cursor, windowCount: 1, fileVersion: undefined }]) {
      const full = mockResponse();
      await serveLogV2Snapshot(new EventEmitter(), full, { logDir: root, file, knownCursor, readSnapshot: async () => snapshot });
      assert.doesNotMatch(full.body, /"notModified":true/);
      assert.match(full.body, /log-v2-wire\.checkpoint/);
    }
    const owner = 'aaaaaaaa-1111-4111-8111-111111111111';
    for (const [readOnly, sessionId, expected] of [
      [false, 'session', owner], [false, 'replaced', undefined], [true, 'session', undefined],
    ]) {
      const owned = mockResponse();
      await serveLogV2Snapshot(new EventEmitter(), owned, {
        logDir: root, file, readOnly, readSnapshot: async () => snapshot,
        sessionLinkIdentity: () => ({ owner, sessionId }),
      });
      assert.equal(owned.status, 200);
      assert.equal(owned.headers['X-CX-Session-Link-Owner'], expected);
    }
    const empty = mockResponse();
    await serveLogV2Snapshot(new EventEmitter(), empty, {
      logDir: root, sessionLinkIdentity: () => ({ owner, sessionId: null }),
    });
    assert.equal(empty.status, 404);
    assert.equal(empty.headers['X-CX-Session-Link-Owner'], owner);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('conditional query requires one canonical value per field, including valid zero watermarks', () => {
  const params = new URLSearchParams({
    knownProjectId: 'p', knownSessionId: 's', knownGeneration: 'g', knownFileId: '1:2',
    knownFileVersion: 'v', knownTailHash: 'a'.repeat(64), knownThroughSeq: '0', knownTimelineBytes: '0', knownWindowCount: '0',
  });
  assert.equal(parseKnownV2Cursor(params).windowCount, 0);
  for (const key of params.keys()) {
    const bad = new URLSearchParams(params);
    bad.delete(key);
    assert.equal(parseKnownV2Cursor(bad), null);
    bad.set(key, '');
    assert.equal(parseKnownV2Cursor(bad), null);
    bad.set(key, params.get(key));
    bad.append(key, params.get(key));
    assert.equal(parseKnownV2Cursor(bad), null);
  }
  for (const value of ['-1', ' 0', '00', '1.0', '9007199254740993']) {
    params.set('knownWindowCount', value);
    assert.equal(parseKnownV2Cursor(params), null);
  }
});

function snapshotFixture(t, shardPrompts = 0) {
  const logDir = mkdtempSync(join(tmpdir(), 'cxv-frozen-'));
  t.after(() => rmSync(logDir, { recursive: true, force: true }));
  const writer = LogV2Writer.open({ rootDir: logDir, projectId: 'project', canonicalCwd: '/workspace/project',
    sessionId: 'session', rootThreadId: 'session', durability: 'buffered', shardPrompts });
  const timeline = join(writer.sessionDir, 'timeline.jsonl');
  const file = relative(logDir, timeline).split('\\').join('/');
  const input = [];
  const append = i => {
    input.push({ type: 'message', role: 'user', content: 'msg-' + i });
    writer.append({ timestamp: new Date(1800000000000 + i * 1000).toISOString(), url: 'codex://' + i, body: { input } },
      { sessionId: 'session', threadId: 'session', agentRole: 'main', isRoot: true }, { entryKey: 'key-' + i });
  };
  for (let i = 1; i <= 12; i++) append(i);
  const rewrite = replace => {
    const text = readFileSync(timeline, 'utf8');
    const id = JSON.parse(text.split('\n')[0]).eventId;
    assert.ok(text.indexOf(id) < text.length - 4096);
    const next = (id[0] === 'a' ? 'b' : 'a') + id.slice(1);
    writeFileSync(replace ? timeline + '.new' : timeline, text.replace(id, next));
    if (replace) renameSync(timeline + '.new', timeline);
    utimesSync(timeline, 1, 1);
    return next;
  };
  const snapshot = async (overrides = {}) => {
    const res = mockResponse();
    await serveLogV2Snapshot(new EventEmitter(), res, {
      logDir, file, limit: 2, scope: ['local', 'sdk', 'fixture'], readSnapshot: readV2WireSnapshotAsync, ...overrides,
    });
    return { ...res, frames: res.body.trim().split('\n').map(line => JSON.parse(line)) };
  };
  const page = async (start, ackPageToken, readSummaries) => {
    const res = mockResponse();
    await serveLogV2Page(new EventEmitter(), res, { logDir, readSummaries,
      body: { handle: start.objectHandle, archive: start.archive, limit: 5, ackPageToken } });
    return { ...res, frames: res.body.trim().split('\n').map(line => JSON.parse(line)) };
  };
  return { logDir, file, append, rewrite, snapshot, page };
}

test('growing snapshots only reuse identical immutable records within a single authority', async t => {
  const f = snapshotFixture(t);
  const original = await readV2WireSnapshotAsync(f.logDir, f.file, { limit: 2 });
  const [first] = (await f.snapshot({ readSnapshot: async () => original })).frames;
  const oldValue = original.pageIndex.values[0];
  const oldEntry = original.liveCheckpoint.entries[0];
  const oldNode = original.liveCheckpoint.threads[0].nodes[0];
  f.append(13);
  await f.snapshot({ scope: ['local', 'sdk', 'sibling'] });
  await f.snapshot({ readOnly: true });
  await f.snapshot({ scope: null });
  assert.equal(Object.isFrozen(oldValue), false);
  const next = await f.snapshot();
  assert.equal(next.frames[0].cursor.throughSeq, 13);
  assert.ok(Object.isFrozen(oldValue.winner.descriptor.parts['root.meta']));
  assert.ok(Object.isFrozen(oldEntry.parts));
  assert.ok(Object.isFrozen(oldNode.append[0]));
  assert.throws(() => { oldValue.winner.descriptor.seq = 1234; }, TypeError);
  const page1 = await f.page(first);
  const page2 = await f.page(next.frames[0]);
  assert.deepEqual(page1.frames[1].winners.map(w => w.descriptor.seq), [6, 7, 8, 9, 10]);
  assert.deepEqual(page2.frames[1].winners.map(w => w.descriptor.seq), [7, 8, 9, 10, 11]);
  const changed = f.rewrite();
  f.append(14);
  const [afterEdit] = (await f.snapshot()).frames;
  let last = await f.page(afterEdit);
  while (last.frames[0].hasMore) last = await f.page(afterEdit, last.frames[0].pageToken);
  assert.equal(last.frames[1].winners[0].descriptor.eventId, changed);
  assert.equal((await f.page(first, page1.frames[0].pageToken)).status, 409);
});

test('coincident snapshots share only a matching read, not handles, page tokens or object access', async t => {
  const f = snapshotFixture(t);
  let calls = 0;
  const readSnapshot = (...args) => { calls++; return readV2WireSnapshotAsync(...args); };
  const batch = overrides => Promise.all(overrides.map(opts => f.snapshot({ readSnapshot, ...opts })));
  const results = await batch([{}, {}, {}, {}]);
  assert.equal(calls, 1);
  const starts = results.map(r => r.frames[0]);
  assert.equal(new Set(starts.map(s => s.objectHandle)).size, 4);
  for (const r of results) assert.deepEqual(r.frames.slice(1), results[0].frames.slice(1));
  const [a, b] = starts;
  const first = await f.page(a);
  const hash = first.frames[1].winners[0].descriptor.parts['root.meta'].hash;
  const hydrate = s => resolveV2ObjectBatch(f.logDir, { handle: s.objectHandle, archive: s.archive, hashes: [hash] });
  assert.equal(hydrate(a).length, 1);
  assert.throws(() => hydrate(b), { code: 'ACCESS_DENIED' });
  const token = first.frames[0].pageToken;
  const other = await f.page(b, token);
  assert.notEqual(other.frames[0].pageToken, token);
  assert.deepEqual(other.frames[1], first.frames[1]);
  assert.equal((await f.page(a, 'wrong')).body, first.body);
  await batch([{}, { scope: ['local', 'sdk', 'other'] }, { limit: 3 }, { readOnly: true }, { scope: null }, { scope: null }]);
  assert.equal(calls, 7);
  const conditional = await batch([{ knownCursor: { ...a.cursor, windowCount: 2 } }, {}]);
  assert.equal(calls, 8);
  assert.equal(conditional[0].frames[0].notModified, true);
  assert.equal(conditional[1].frames[1].winners.length, 2);
});

test('changing the sampled boundary before the worker opens forces a private read for the follower', async t => {
  const f = snapshotFixture(t);
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const readSnapshot = async (...args) => {
    calls++;
    await barrier;
    return readV2WireSnapshotAsync(...args);
  };
  const pair = [f.snapshot({ readSnapshot }), f.snapshot({ readSnapshot })];
  assert.equal(calls, 1);
  f.append(13);
  const newer = f.snapshot({ readSnapshot });
  assert.equal(calls, 2, 'a changed file cannot join the preceding task');
  release();
  for (const r of await Promise.all([...pair, newer])) {
    assert.equal(r.frames[0].cursor.throughSeq, 13);
    assert.deepEqual(r.frames[1].winners.map(w => w.descriptor.seq), [12, 13]);
  }
  assert.equal(calls, 3);
});

test('a shard publication during a shared read retires the result for both callers', async t => {
  const f = snapshotFixture(t, 12);
  let reads = 0;
  const readSnapshot = async (...args) => {
    const snapshot = await readV2WireSnapshotAsync(...args);
    if (++reads === 1) f.append(13);
    return snapshot;
  };
  const results = await Promise.all([f.snapshot({ readSnapshot }), f.snapshot({ readSnapshot })]);
  assert.equal(reads, 2);
  for (const response of results) {
    assert.equal(response.frames[0].shard.part, 1);
    assert.equal(response.frames[0].cursor.throughSeq, 13);
  }
});

test('a slow response cannot hold the other snapshot or cache a completed task', async t => {
  const f = snapshotFixture(t);
  let reads = 0;
  const readSnapshot = (...args) => { reads++; return readV2WireSnapshotAsync(...args); };
  const slow = mockResponse();
  const write = slow.write;
  slow.write = chunk => { write(chunk); return false; };
  const blocked = serveLogV2Snapshot(new EventEmitter(), slow, {
    logDir: f.logDir, file: f.file, limit: 2, scope: ['local', 'sdk', 'fixture'], readSnapshot,
  });
  const other = await f.snapshot({ readSnapshot });
  assert.equal(other.status, 200);
  assert.equal(reads, 1);
  assert.equal(slow.writableEnded, undefined);
  const later = await f.snapshot({ readSnapshot });
  assert.equal(reads, 2);
  assert.notEqual(later.frames[0].objectHandle, other.frames[0].objectHandle);
  slow.write = write;
  slow.emit('drain');
  await blocked;
  assert.equal(slow.writableEnded, true);
});

test('only the last disconnect cancels the shared worker and a failed read leaves no reusable promise', async t => {
  const f = snapshotFixture(t);
  const signals = [];
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const readSnapshot = async (dir, file, options, signal) => {
    signals.push(signal);
    await barrier;
    return readV2WireSnapshotAsync(dir, file, options, signal);
  };
  const request = res => serveLogV2Snapshot(new EventEmitter(), res, {
    logDir: f.logDir, file: f.file, scope: ['local', 'sdk', 'fixture'], readSnapshot,
  });
  const cancel = res => { res.destroyed = true; res.emit('close'); };
  const a = mockResponse(), b = mockResponse();
  const both = Promise.all([request(a), request(b)]);
  cancel(a);
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  release();
  await both;
  assert.equal(a.status, 0);
  assert.equal(b.status, 200);
  const c = mockResponse(), d = mockResponse();
  const abandoned = Promise.all([request(c), request(d)]);
  cancel(c);
  cancel(d);
  assert.equal(signals[1].aborted, true);
  const replacement = mockResponse();
  await Promise.all([abandoned, request(replacement)]);
  assert.equal(replacement.status, 200);
  assert.equal(signals.length, 3);
  let failures = 0;
  const fail = async () => { failures++; throw Object.assign(new Error('transient'), { code: 'EBUSY' }); };
  const failed = await Promise.all([f.snapshot({ readSnapshot: fail }), f.snapshot({ readSnapshot: fail })]);
  assert.deepEqual(failed.map(r => r.status), [500, 500]);
  assert.equal(failures, 1);
  assert.equal((await f.snapshot()).status, 200);
});

test('abandoned snapshot reads cannot evict another tab or accept a stale recovery', async t => {
  const f = snapshotFixture(t);
  const snap = readV2WireSnapshot(f.logDir, f.file, { limit: 2 });
  const [start] = (await f.snapshot({ readOnly: true })).frames;
  for (let i = 0; i < 64; i++) {
    const res = mockResponse();
    await serveLogV2Snapshot(new EventEmitter(), res, {
      logDir: f.logDir, file: f.file, readOnly: true,
      readSnapshot: async () => { res.destroyed = true; return snap; },
    });
  }
  assert.equal((await f.page(start)).status, 200);
  let accepted = false;
  const res = mockResponse();
  await serveLogV2Snapshot(new EventEmitter(), res, {
    logDir: f.logDir, file: 'broken',
    readSnapshot: async (_root, file) => {
      if (file === 'broken') throw Object.assign(new Error('damaged'), { code: 'CXV_LOG_V2_CORRUPT' });
      res.destroyed = true;
      return snap;
    },
    recoverActiveFile: () => ({ file: f.file, accept: () => { accepted = true; } }),
  });
  assert.equal(accepted, false);
  assert.equal(res.status, 0);
});

test('a snapshot interrupted during delivery releases its incomplete handle', async t => {
  const f = snapshotFixture(t);
  for (const mode of ['backpressure', 'throw']) {
    const res = mockResponse();
    const write = res.write;
    res.write = chunk => {
      res.headersSent = true;
      write(chunk);
      if (mode === 'throw') throw new Error('socket closed');
      queueMicrotask(() => { res.destroyed = true; res.emit('close'); });
      return false;
    };
    await serveLogV2Snapshot(new EventEmitter(), res, {
      logDir: f.logDir, file: f.file, limit: 2, readSnapshot: readV2WireSnapshotAsync,
    });
    const start = JSON.parse(res.body.trim());
    assert.ok(start.objectHandle);
    assert.equal((await f.page(start)).status, 409);
  }
});

test('index lifetime follows owning handles and reads at capacity never evict another tab', async t => {
  const f = snapshotFixture(t);
  const api = await import('../server/lib/log-v2-routes.js?lifetime');
  const snapshot = readV2WireSnapshot(f.logDir, f.file, { limit: 2 });
  const options = { readOnly: true, scope: ['local', 'sdk', 'fixture'] };
  const readonly = { ...snapshot, get liveCheckpoint() { throw new Error('unexpected live checkpoint'); } };
  const register = () => api.registerV2ObjectHandle(f.file, readonly, options);
  const { archive } = snapshot.start;
  const hashes = [Object.values(snapshot.checkpoint.winners[0].descriptor.parts)[0].hash];
  const hydrate = handle => api.resolveV2ObjectBatch(f.logDir, { handle, archive, hashes });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const first = register();
  now++;
  for (let i = 1; i < 64; i++) register();
  assert.deepEqual(api.getV2ObjectHandleStats(), { handles: 64, indexes: 1 });
  assert.equal(hydrate(first).length, 1);
  now += 30 * 60 * 1000;
  assert.equal(hydrate(first).length, 1);
  now++;
  assert.equal(hydrate(first).length, 1);
  assert.deepEqual(api.getV2ObjectHandleStats(), { handles: 1, indexes: 1 });
  now += 30 * 60 * 1000 + 1;
  assert.throws(() => hydrate(first), { code: 'CXV_LOG_V2_WIRE_RESET_REQUIRED' });
  assert.deepEqual(api.getV2ObjectHandleStats(), { handles: 0, indexes: 0 });
});

test('idle expiry runs without another request and only drops the index after its last owner', async t => {
  const f = snapshotFixture(t);
  const api = await import('../server/lib/log-v2-routes.js?idle-expiry');
  const snapshot = readV2WireSnapshot(f.logDir, f.file, { limit: 2 });
  const register = () => api.registerV2ObjectHandle(f.file, snapshot, { scope: ['local', 'sdk', 'idle'] });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  register();
  t.mock.timers.tick(1000);
  register();
  t.mock.timers.tick(30 * 60 * 1000 - 1000);
  assert.deepEqual(api.getV2ObjectHandleStats(), { handles: 2, indexes: 1 });
  t.mock.timers.tick(1);
  assert.deepEqual(api.getV2ObjectHandleStats(), { handles: 1, indexes: 1 });
  t.mock.timers.tick(1000);
  assert.deepEqual(api.getV2ObjectHandleStats(), { handles: 0, indexes: 0 });
});

for (const mode of ['append', 'rewrite', 'replace', 'rewrite then append', 'rotate', 'repeat']) {
  test('recheck before handle registration after worker returns: ' + mode, async t => {
    const f = snapshotFixture(t, mode === 'rotate' ? 12 : 0);
    let attempts = 0, recoveries = 0, changed;
    const result = await f.snapshot({
      readSnapshot: async (...args) => {
        const snap = await readV2WireSnapshotAsync(...args);
        if (++attempts === 1 || mode === 'repeat') {
          if (mode === 'replace' || mode.startsWith('rewrite') || mode === 'repeat') changed = f.rewrite(mode === 'replace');
          if (mode.endsWith('append') || mode === 'rotate') f.append(13);
        }
        return snap;
      },
      recoverActiveFile: () => { recoveries++; },
    });
    assert.equal(recoveries, 0);
    assert.equal(attempts, mode === 'append' ? 1 : 2);
    const [start] = result.frames;
    if (mode === 'repeat') {
      assert.equal(start.code, 'CXV_LOG_V2_SNAPSHOT_CHANGED');
      assert.equal(start.objectHandle, undefined);
      assert.equal(result.headers['X-CX-Log-Snapshot-Validated'], undefined);
      return;
    }
    assert.equal(result.status, 200);
    assert.equal(start.cursor.throughSeq, mode === 'rotate' || mode === 'rewrite then append' ? 13 : 12);
    if (mode === 'rotate') assert.equal(start.shard.part, 1);
    if (changed) {
      let last = await f.page(start);
      while (last.frames[0].hasMore) last = await f.page(start, last.frames[0].pageToken);
      assert.equal(last.frames[1].winners[0].descriptor.seq, 1);
      assert.equal(last.frames[1].winners[0].descriptor.eventId, changed);
    }
    const suffix = readV2WireCommitsFromCursor(f.logDir, f.file, { cursor: start.cursor });
    assert.deepEqual(suffix.commits.map(c => c.frame.timeline.seq), mode === 'append' ? [13] : []);
  });
}

test('conditional response and shared index both discard pre-edit records while pending pages replay', async t => {
  const f = snapshotFixture(t);
  const [old] = (await f.snapshot()).frames;
  const first = await f.page(old);
  const knownCursor = { ...old.cursor, windowCount: old.windowCount };
  const [warm, end] = (await f.snapshot({ knownCursor })).frames;
  assert.equal(warm.notModified, true);
  assert.notEqual(warm.objectHandle, old.objectHandle);
  assert.equal(end.kind, 'cx-viewer.log-v2-wire.end');
  const changed = f.rewrite();
  const [fresh, checkpoint] = (await f.snapshot({ knownCursor })).frames;
  assert.equal(fresh.notModified, undefined);
  assert.equal(checkpoint.winners.length, 2);
  assert.equal(fresh.cursor.tailHash, old.cursor.tailHash);
  assert.equal((await f.page(warm)).status, 409);
  assert.equal((await f.page(old, 'wrong')).body, first.body);
  assert.equal((await f.page(old, first.frames[0].pageToken)).status, 409);
  const newer = await f.page(fresh);
  const older = await f.page(fresh, newer.frames[0].pageToken);
  assert.equal(older.frames[1].winners[0].descriptor.eventId, changed);
  const during = await f.page(fresh, undefined);
  assert.equal(during.body, older.body);
  const [other] = (await f.snapshot()).frames;
  const rejected = await f.page(other, undefined, async (...args) => {
    const summaries = readV2WireSummariesForWinners(...args);
    f.rewrite();
    f.append(13);
    return summaries;
  });
  assert.equal(rejected.status, 409);
  assert.equal(rejected.frames[0].pageToken, undefined);
});

test('a stale live handle resets before replay and a replacement publisher resumes cleanly', async t => {
  const f = snapshotFixture(t);
  const requests = [];
  t.after(() => {
    for (const req of requests) req.emit('close');
    closeIdleV2TimelinePublishers();
  });
  const subscribe = async start => {
    const req = new EventEmitter(), res = mockResponse();
    requests.push(req);
    await serveLogV2Live(req, res, {
      logDir: f.logDir, file: f.file, getActiveFile: () => f.file,
      afterSeq: start.cursor.throughSeq, generation: start.archive.generation, objectHandle: start.objectHandle,
    });
    return res;
  };
  const [old] = (await f.snapshot()).frames;
  const [other] = (await f.snapshot()).frames;
  const live = await subscribe(old);
  f.append(13);
  await waitForBody(live, /id: [^\n]+:13\n/);
  f.rewrite();
  f.append(14);
  const reconnect = await subscribe(other);
  assert.match(reconnect.body, /event: v2_reset/);
  assert.doesNotMatch(reconnect.body, /event: v2_commit/);
  const [fresh] = (await f.snapshot()).frames;
  const replacement = await subscribe(fresh);
  await waitForBody(live, /event: v2_reset/);
  assert.doesNotMatch(live.body, /id: [^\n]+:14\n/);
  f.append(15);
  await waitForBody(replacement, /id: [^\n]+:15\n/);
  assert.doesNotMatch(replacement.body, /event: v2_reset/);
});

test('active snapshot retries one healthy fallback after the fast-selected archive fails', async () => {
  const response = mockResponse();
  const fallbackSnapshot = {
    start: { kind: 'cx-viewer.log-v2-wire.start', version: 2, archive: { projectId: 'p', sessionId: 'healthy', generation: 'g' }, total: 0, windowCount: 0, hasMore: false },
    checkpoint: { kind: 'cx-viewer.log-v2-wire.checkpoint', version: 2, archive: { projectId: 'p', sessionId: 'healthy', generation: 'g' }, throughSeq: 0, timelineBytes: 0, entries: [], threads: [], winners: [] },
    summaries: [],
    end: { kind: 'cx-viewer.log-v2-wire.end', version: 2, archive: { projectId: 'p', sessionId: 'healthy', generation: 'g' }, cursor: { archive: { projectId: 'p', sessionId: 'healthy', generation: 'g' }, throughSeq: 0, timelineBytes: 0 } },
    pageIndex: null,
    liveCheckpoint: null,
  };
  const reads = [];
  const recoveries = [];
  await serveLogV2Snapshot(new EventEmitter(), response, {
    logDir: '/unused',
    file: 'broken/timeline.jsonl',
    readSnapshot: async (_logDir, file) => {
      reads.push(file);
      if (file === 'broken/timeline.jsonl') {
        throw new Error('content object checksum mismatch');
      }
      return fallbackSnapshot;
    },
    recoverActiveFile: async (file, error) => {
      recoveries.push([file, error.message]);
      return 'healthy/timeline.jsonl';
    },
  });
  assert.deepEqual(reads, ['broken/timeline.jsonl', 'healthy/timeline.jsonl']);
  assert.deepEqual(recoveries, [['broken/timeline.jsonl', 'content object checksum mismatch']]);
  assert.equal(response.status, 200);
  assert.match(response.body, /"sessionId":"healthy"/);
});

test('snapshot fallback retries only once and retains the original reader failure as cause', async () => {
  const response = mockResponse();
  const primary = new Error('primary corrupt timeline');
  primary.code = 'CXV_LOG_V2_CORRUPT';
  const fallback = new Error('fallback also failed');
  let recoveryCalls = 0;
  let readCalls = 0;
  await serveLogV2Snapshot(new EventEmitter(), response, {
    logDir: '/unused',
    file: 'broken/timeline.jsonl',
    readSnapshot: async () => {
      readCalls++;
      if (readCalls === 1) throw primary;
      throw fallback;
    },
    recoverActiveFile: async () => {
      recoveryCalls++;
      return 'fallback/timeline.jsonl';
    },
  });
  assert.equal(readCalls, 2);
  assert.equal(recoveryCalls, 1);
  assert.equal(fallback.cause, primary);
  assert.equal(response.status, 500);
  assert.match(response.body, /fallback also failed/);
});

test('active snapshot does not recover or stick on a transient reader failure', async () => {
  const response = mockResponse();
  let recoveryCalls = 0;
  await serveLogV2Snapshot(new EventEmitter(), response, {
    logDir: '/unused',
    file: 'active/timeline.jsonl',
    readSnapshot: async () => {
      const error = new Error('reader temporarily busy');
      error.code = 'CXV_LOG_V2_PAGE_BUSY';
      throw error;
    },
    recoverActiveFile: async () => {
      recoveryCalls++;
      return 'fallback/timeline.jsonl';
    },
  });
  assert.equal(recoveryCalls, 0);
  assert.equal(response.status, 500);
  assert.match(response.body, /reader temporarily busy/);
});

test('accepted active recovery expires and is invalidated by file identity or session changes', () => {
  let clock = 1_000;
  const identities = new Map([['broken', 'inode-a']]);
  const state = createActiveV2RecoveryState({
    identityForFile: file => identities.get(file) || null,
    now: () => clock,
    ttlMs: 100,
  });
  const corrupt = Object.assign(new Error('corrupt'), { code: 'CXV_LOG_V2_CORRUPT' });
  const prepared = state.prepare('broken', corrupt);
  assert.equal(prepared.accept('healthy'), true);
  assert.equal(state.apply('broken'), 'healthy');

  identities.set('broken', 'inode-b');
  assert.equal(state.apply('broken'), 'broken');
  assert.equal(state.snapshot(), null);

  identities.set('broken', 'inode-c');
  state.prepare('broken', corrupt).accept('healthy');
  assert.equal(state.apply('new-session'), 'new-session');
  assert.equal(state.snapshot(), null);

  state.prepare('broken', corrupt).accept('healthy');
  clock += 100;
  assert.equal(state.apply('broken'), 'broken');
  assert.equal(state.snapshot(), null);
  assert.equal(state.prepare('broken', Object.assign(new Error('busy'), {
    code: 'CXV_LOG_V2_PAGE_BUSY',
  })), null);
});

test('active recovery rejects an out-of-order accept from an older prepare epoch', () => {
  const state = createActiveV2RecoveryState({ identityForFile: () => 'same-inode' });
  const corrupt = Object.assign(new Error('corrupt'), { code: 'CXV_LOG_V2_CORRUPT' });
  const older = state.prepare('broken', corrupt);
  const newer = state.prepare('broken', corrupt);
  assert.equal(newer.accept('newer-fallback'), true);
  assert.equal(older.accept('older-fallback'), false);
  assert.equal(state.apply('broken'), 'newer-fallback');
});

test('snapshot error classification maps canonical object failures but preserves transient codes', () => {
  const objectFailure = new Error('content object checksum mismatch');
  assert.equal(classifyActiveSnapshotError(objectFailure).code, 'CXV_LOG_V2_CORRUPT');
  const transient = Object.assign(new Error('too many open files'), { code: 'EMFILE' });
  assert.equal(classifyActiveSnapshotError(transient).code, 'EMFILE');
});

test('live handle can replay from an acknowledged cursor behind the last socket write', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-live-resume-'));
  const req = new EventEmitter();
  try {
    const writer = LogV2Writer.open({
      rootDir: root, projectId: 'project', canonicalCwd: '/workspace/project',
      sessionId: 'session', rootThreadId: 'session', source: 'app-server', startReason: 'startup',
      durability: 'buffered',
    });
    const identity = { sessionId: 'session', rootThreadId: 'session', threadId: 'session', agentRole: 'main', isRoot: true };
    writer.append({ timestamp: '2026-07-15T00:00:00.000Z', url: 'codex://one', body: { input: [] } }, identity);
    const file = relative(root, join(writer.sessionDir, 'timeline.jsonl')).split('\\').join('/');
    const snapshot = readV2WireSnapshot(root, file);
    const handle = registerV2ObjectHandle(file, snapshot);
    writer.append({ timestamp: '2026-07-15T00:00:01.000Z', url: 'codex://two', body: { input: [] } }, identity);
    const suffix = readV2WireCommitsFromCursor(root, file, { cursor: snapshot.end.cursor });
    assert.equal(extendV2ObjectHandle(handle, snapshot.start.archive, suffix.commits[0].frame), true);

    const response = mockResponse();
    await serveLogV2Live(req, response, {
      logDir: root,
      file,
      getActiveFile: () => file,
      afterSeq: snapshot.end.cursor.throughSeq,
      generation: snapshot.start.archive.generation,
      objectHandle: handle,
    });
    await waitForBody(response, /event: v2_commit/);
    assert.equal(response.status, 200);
    assert.match(response.body, /event: v2_commit/);
  } finally {
    req.emit('close');
    closeIdleV2TimelinePublishers();
    rmSync(root, { recursive: true, force: true });
  }
});

test('readonly historical handles can page and hydrate but can never subscribe live', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-readonly-api-'));
  try {
    const writer = LogV2Writer.open({
      rootDir: root, projectId: 'project', canonicalCwd: '/workspace/project',
      sessionId: 'session', rootThreadId: 'session', source: 'app-server', startReason: 'startup',
      durability: 'buffered',
    });
    const identity = { sessionId: 'session', rootThreadId: 'session', threadId: 'session', agentRole: 'main', isRoot: true };
    writer.append({ timestamp: '2026-07-15T00:00:00.000Z', url: 'codex://one', body: { input: [] } }, identity);
    writer.append({ timestamp: '2026-07-15T00:00:01.000Z', url: 'codex://two', body: { input: [] } }, identity);
    const file = relative(root, join(writer.sessionDir, 'timeline.jsonl')).split('\\').join('/');
    const snapshot = readV2WireSnapshot(root, file, { limit: 1 });
    const handle = registerV2ObjectHandle(file, snapshot, { readOnly: true });
    let summaryWorkerCalls = 0;

    const pageResponse = mockResponse();
    await serveLogV2Page(new EventEmitter(), pageResponse, {
      logDir: root,
      body: { handle, archive: snapshot.start.archive, limit: 1 },
      readPage: () => { throw new Error('frozen handle must not replay the archive'); },
      readSummaries: async (nextRoot, nextFile, winners) => {
        summaryWorkerCalls++;
        await new Promise(resolve => setImmediate(resolve));
        return readV2WireSummariesForWinners(nextRoot, nextFile, winners);
      },
    });
    assert.equal(summaryWorkerCalls, 1);
    assert.equal(pageResponse.status, 200);
    assert.match(pageResponse.body, /"page":true/);
    assert.match(pageResponse.body, /"windowCount":1/);
    const firstPageStart = pageResponse.body.split('\n').map(line => line && JSON.parse(line))
      .find(value => value?.kind === 'cx-viewer.log-v2-wire.start');
    assert.equal(typeof firstPageStart.pageToken, 'string');

    const retryResponse = mockResponse();
    await serveLogV2Page(new EventEmitter(), retryResponse, {
      logDir: root,
      body: { handle, archive: snapshot.start.archive, limit: 1 },
      readPage: () => { throw new Error('frozen handle must not replay the archive'); },
    });
    assert.equal(retryResponse.status, 200);
    assert.equal(retryResponse.body, pageResponse.body);

    const ackResponse = mockResponse();
    await serveLogV2Page(new EventEmitter(), ackResponse, {
      logDir: root,
      body: { handle, archive: snapshot.start.archive, limit: 1, ackPageToken: firstPageStart.pageToken },
      readPage: () => { throw new Error('frozen handle must not replay the archive'); },
    });
    assert.equal(ackResponse.status, 204);

    const liveResponse = mockResponse();
    await serveLogV2Live(new EventEmitter(), liveResponse, {
      logDir: root,
      file,
      getActiveFile: () => file,
      afterSeq: snapshot.end.cursor.throughSeq,
      generation: snapshot.start.archive.generation,
      objectHandle: handle,
    });
    assert.equal(liveResponse.status, 409);
    assert.match(liveResponse.body, /CXV_LOG_V2_WIRE_RESET_REQUIRED/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function liveFailureFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-live-failure-'));
  const requests = [];
  t.after(() => {
    for (const req of requests) req.emit('close');
    closeIdleV2TimelinePublishers();
    rmSync(root, { recursive: true, force: true });
  });
  const writer = LogV2Writer.open({ rootDir: root, projectId: 'fixture', canonicalCwd: '/fixture',
    sessionId: 'failure', rootThreadId: 'failure', source: 'app-server', startReason: 'startup', durability: 'buffered' });
  const identity = { sessionId: 'failure', rootThreadId: 'failure', threadId: 'failure', agentRole: 'main', isRoot: true };
  const append = index => writer.append({ timestamp: `2026-07-15T00:00:0${index}Z`,
    url: `codex://fixture/${index}`, body: { input: [] } }, identity);
  append(0);
  const file = relative(root, join(writer.sessionDir, 'timeline.jsonl')).split('\\').join('/');
  const snapshot = readV2WireSnapshot(root, file);
  const handle = registerV2ObjectHandle(file, snapshot);
  append(1);
  append(2);
  const options = { logDir: root, file, getActiveFile: () => file,
    afterSeq: snapshot.end.cursor.throughSeq, generation: snapshot.start.archive.generation, objectHandle: handle };
  return { options, requests, append };
}

test('cold snapshot attachment replays its gap once and retains commits arriving during backpressure', async t => {
  const { options, requests, append } = liveFailureFixture(t);
  const req = new EventEmitter(), response = mockResponse();
  requests.push(req);
  const write = response.write;
  let blocked = true;
  response.write = value => { write(value); return !blocked; };
  await serveLogV2Live(req, response, options);
  await waitForBody(response, /id: [^\n]+:2\n/);
  append(3);
  blocked = false;
  response.emit('drain');
  await waitForBody(response, /id: [^\n]+:4\n/);
  assert.deepEqual([...response.body.matchAll(/^id: [^\n]+:(\d+)$/gm)].map(match => Number(match[1])), [2, 3, 4]);
  assert.equal(response.body.includes('event: v2_reset'), false);
  req.emit('close');
  assert.equal(getV2TimelineWatcherStats().subscribers, 0);
});

for (const mode of ['write', 'write-and-end', 'async-error']) {
  test(`live ${mode} failure closes the connection and subscription; reconnect replays the suffix`, async t => {
    const { options, requests } = liveFailureFixture(t);
    const req = new EventEmitter(), response = mockResponse();
    requests.push(req);
    const warnings = [];
    t.mock.method(console, 'warn', (...args) => warnings.push(args));
    let writes = 0;
    response.write = () => {
      writes++;
      if (mode === 'async-error') {
        queueMicrotask(() => response.emit('error', new Error('async write fixture')));
        return false;
      }
      throw new Error('write fixture');
    };
    response.end = () => {
      if (mode === 'write-and-end') throw new Error('end fixture');
      response.writableEnded = true;
      response.emit('fixture-finished');
    };
    response.destroy = () => { response.destroyed = true; response.emit('fixture-finished'); };
    const ended = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('live close timed out')), 2000);
      t.after(() => clearTimeout(timer));
      response.once('fixture-finished', () => { clearTimeout(timer); resolve(); });
    });
    await serveLogV2Live(req, response, options);
    await ended;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(writes, 1, 'a failed response never attempts a reset write');
    assert.equal(!!response.writableEnded || !!response.destroyed, true);
    assert.equal(getV2TimelineWatcherStats().subscribers, 0);
    assert.equal(response.listenerCount('drain'), 0);
    assert.ok(warnings.some(([tag]) => tag === '[cxv:log-v2.live-write]'));

    // Failed writes did not advance the handle; the original cursor still works.
    const resumedReq = new EventEmitter(), resumed = mockResponse();
    requests.push(resumedReq);
    await serveLogV2Live(resumedReq, resumed, options);
    await waitForBody(resumed, /id: [^\n]+:3\n/);
    assert.equal((resumed.body.match(/event: v2_commit/g) || []).length, 2);
    resumedReq.emit('close');
    assert.equal(getV2TimelineWatcherStats().subscribers, 0);
  });
}

test('an actual HTTP SSE response ends after a throwing write without stranding its subscriber', async t => {
  const { options, requests } = liveFailureFixture(t);
  t.mock.method(console, 'warn', () => {});
  const server = createServer((req, res) => {
    requests.push(req);
    res.write = () => { throw new Error('HTTP write fixture'); };
    void serveLogV2Live(req, res, options);
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/live`, { signal: AbortSignal.timeout(2000) });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');
  assert.equal(getV2TimelineWatcherStats().subscribers, 0);
});
