import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';

import { buildStats, scan } from '../lib/stats-worker.js';
import { StatsCache } from '../lib/stats-cache.js';
import { StatsVerifier } from '../lib/stats-verifier.js';
import { resolveAppServerThreadIdentity } from '../lib/log-v2/identity.js';
import { listV2LocalLogs, listV2LocalLogsPage } from '../lib/log-v2/materializer.js';
import { readArchivedPromptImage } from '../lib/log-v2/prompt-images.js';
import { LogV2Writer } from '../lib/log-v2/writer.js';
import { deleteLogFiles } from '../lib/log-management.js';
import { listSdkResumeSessions } from '../lib/sdk-resume-history.js';

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-stats-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sessionId = 'thread-native';
  const writer = LogV2Writer.open({
    rootDir: root, projectId: 'project', canonicalCwd: '/workspace/project',
    sessionId, rootThreadId: sessionId, source: 'sdk', durability: 'buffered', ...options,
  });
  const main = resolveAppServerThreadIdentity({ id: sessionId, sessionId });
  const child = resolveAppServerThreadIdentity({ id: 'child', sessionId, parentThreadId: sessionId });
  const cache = join(root, 'v2-stats', 'project.json');
  const rebuild = () => {
    scan(root, 'project');
    return JSON.parse(readFileSync(cache, 'utf8'));
  };
  return { root, writer, main, child, cache, rebuild };
}

function turn(n, body, usage) {
  return {
    timestamp: new Date(1700000000000 + n * 1000).toISOString(), url: 'codex://turn',
    mainAgent: true, body, response: { body: { usage } },
  };
}

class CountingCache extends StatsCache {
  scans = [];
  read(scope, file, archive, replay) {
    return super.read(scope, file, archive, (checkpoint, winners, prior) => {
      const start = checkpoint.state?.nextSeq ?? 1;
      const result = replay(checkpoint, winners, prior);
      this.scans.push([start, checkpoint.state.nextSeq - start]);
      return result;
    });
  }
}

function compareWithRebuild(root, cache) {
  scan(root, 'project', cache);
  const logs = listV2LocalLogs(root, 'project').project;
  const { updatedAt, ...actual } = JSON.parse(readFileSync(join(root, 'v2-stats', 'project.json')));
  const { updatedAt: ignored, ...expected } = buildStats(root, 'project', logs);
  assert.ok(Number.isFinite(Date.parse(updatedAt)));
  assert.deepEqual(actual, expected);
  return actual;
}

test('worker replays only changed revisions and reuses other sessions across notifications', t => {
  const { root, writer, main, child } = fixture(t);
  const cache = new CountingCache();
  const other = LogV2Writer.open({
    rootDir: root, projectId: 'project', canonicalCwd: '/workspace/project',
    sessionId: 'other', rootThreadId: 'other', durability: 'buffered',
  });
  other.append(turn(1, { model: 'A' }, { input_tokens: 2 }),
    resolveAppServerThreadIdentity({ id: 'other', sessionId: 'other' }));
  writer.append(turn(1, { model: 'A' }, { input_tokens: 10 }), main);
  compareWithRebuild(root, cache);
  assert.deepEqual(cache.scans.splice(0), [[1, 1], [1, 1]]);
  compareWithRebuild(root, cache);
  assert.deepEqual(cache.scans, []);
  writer.append(turn(1, { model: 'B' }, { input_tokens: 8 }), child);
  writer.append(turn(1, { model: 'C' }, { input_tokens: 7 }), main);
  writer.append(turn(2, {}, { output_tokens: 3 }), main);
  const replaced = compareWithRebuild(root, cache);
  assert.deepEqual(cache.scans.splice(0), [[2, 3]]);
  assert.deepEqual(replaced.models, { A: 1, C: 1 });
  assert.equal(replaced.summary.input_tokens, 9);
  const { file } = listV2LocalLogsPage(root, 'project').items.find(row => row.sessionId === 'other');
  const before = cache.bytes;
  assert.ok(deleteLogFiles(root, [file])[0].ok);
  assert.equal(compareWithRebuild(root, cache).summary.requestCount, 2);
  assert.ok(cache.bytes < before);
  const restarted = new CountingCache(1);
  compareWithRebuild(root, restarted);
  compareWithRebuild(root, restarted);
  assert.equal(restarted.bytes, 0);
  assert.deepEqual(restarted.scans, [[1, 4], [1, 4]]);
});

test('verified prefixes handle incomplete tails, truncation and in-place rewrites without trusting timestamps', t => {
  const { root, writer, main, cache: file } = fixture(t);
  const cache = new CountingCache();
  const timeline = join(writer.sessionDir, 'timeline.jsonl');
  writer.append(turn(1, { model: 'A' }, { input_tokens: 1 }), main);
  const first = readFileSync(timeline);
  writer.append(turn(2, { model: 'B' }, { input_tokens: 2 }), main);
  const both = readFileSync(timeline);
  compareWithRebuild(root, cache);
  appendFileSync(timeline, '{"seq":');
  assert.equal(compareWithRebuild(root, cache).summary.requestCount, 2);
  writeFileSync(timeline, first);
  assert.deepEqual(compareWithRebuild(root, cache).models, { A: 1 });
  writeFileSync(timeline, both);
  assert.deepEqual(compareWithRebuild(root, cache).models, { A: 1, B: 1 });
  const previous = readFileSync(file);
  const rewritten = both.toString().replace('"entryRevision":1', '"entryRevision":9');
  assert.notEqual(rewritten, both.toString());
  writeFileSync(timeline, rewritten);
  assert.throws(() => scan(root, 'project', cache), /revision mismatch/);
  assert.deepEqual(readFileSync(file), previous);
  writeFileSync(timeline, both);
  compareWithRebuild(root, cache);
  const ref = JSON.parse(first).entryRef;
  const thread = join(writer.sessionDir, 'threads', ref.thread, 'entries.jsonl');
  const data = readFileSync(thread);
  data[10] ^= 1;
  writeFileSync(thread, data);
  const valid = readFileSync(file);
  assert.throws(() => scan(root, 'project', cache), /checksum mismatch/);
  assert.deepEqual(readFileSync(file), valid);
});

test('rotation invalidates replay state, and archived parts remain checked after rotation', t => {
  const { root, writer, main, cache: file } = fixture(t, { shardPrompts: 2 });
  const cache = new CountingCache();
  const append = n => writer.append(turn(n, { model: 'A', input: [{ role: 'user', content: 'prompt-' + n }],
    client_metadata: { turn_id: 't' + n } }, { input_tokens: n }), main);
  append(1); append(2);
  compareWithRebuild(root, cache);
  append(3);
  compareWithRebuild(root, cache);
  assert.deepEqual(cache.scans, [[1, 2], [1, 3]]);
  writer.append(turn(1, { model: 'B' }, { input_tokens: 42 }), main);
  assert.equal(compareWithRebuild(root, cache).summary.input_tokens, 47);
  assert.deepEqual(cache.scans.at(-1), [4, 1]);
  const previous = readFileSync(file);
  appendFileSync(join(writer.sessionDir, 'timeline.jsonl'), 'bad\n');
  assert.throws(() => scan(root, 'project', cache), /frozen V2 shard/);
  assert.deepEqual(readFileSync(file), previous);
});

test('corrupt manifests and invalid first commits cannot be mistaken for deleting the last session', t => {
  const { writer, main, cache, rebuild } = fixture(t);
  writer.append(turn(1, { model: 'A' }, { input_tokens: 1 }), main);
  rebuild();
  const valid = readFileSync(cache);
  for (const name of ['manifest.json', '../project.json', 'timeline.jsonl']) {
    const path = join(writer.sessionDir, name);
    const bytes = readFileSync(path);
    writeFileSync(path, '{}\n');
    assert.throws(rebuild, /manifest|timeline/i);
    assert.deepEqual(readFileSync(cache), valid);
    if (name.endsWith('.json')) {
      rmSync(path);
      assert.throws(rebuild, /manifest/i);
      assert.deepEqual(readFileSync(cache), valid);
    }
    writeFileSync(path, bytes);
  }
});

test('non-integral counters fall back to ordered aggregation across revisions', t => {
  const { root, writer, main } = fixture(t);
  const cache = new CountingCache();
  writer.append(turn(1, { model: 'A' }, { input_tokens: 0.1 }), main);
  writer.append(turn(2, { model: 'A' }, { input_tokens: 0.2 }), main);
  compareWithRebuild(root, cache);
  assert.equal(cache.bytes, 0);
  writer.append(turn(1, { model: 'A' }, { input_tokens: 0.4 }), main);
  compareWithRebuild(root, cache);
});

test('a concurrent writer and second publisher cannot be overwritten by the older scan', t => {
  const { root, writer, main, cache: file } = fixture(t);
  writer.append(turn(1, { model: 'A' }, { input_tokens: 2 }), main);
  const cache = new CountingCache();
  const read = cache.read.bind(cache);
  let second = null;
  cache.read = (...args) => {
    const result = read(...args);
    if (!second) {
      writer.append(turn(1, { model: 'B' }, { input_tokens: 4 }), main);
      scan(root, 'project', new StatsCache());
      second = readFileSync(file);
    } else assert.deepEqual(readFileSync(file), second);
    return result;
  };
  assert.deepEqual(compareWithRebuild(root, cache).models, { B: 1 });
  assert.deepEqual(cache.scans, [[1, 1], [2, 1]]);
});

test('stats count final revisions across threads and preserve model precedence and token aliases', t => {
  const { writer, main, child, rebuild } = fixture(t);
  writer.append({ ...turn(1, { model: 'pending' }, { input_tokens: 99 }), inProgress: true }, main);
  writer.append(turn(1, { model: 'final' }, {
    prompt_tokens: 7, completion_tokens: 3, inputTokensDetails: { cachedTokens: 4, cacheWriteTokens: 5 },
  }), main);
  writer.append({ ...turn(2, {}, {}), request: { body: { model: 'request' } },
    response: { body: { model: 'ignored', usage: { input_tokens: 11, cache_read_input_tokens: 3 } } } }, main);
  writer.append({ ...turn(3, {}, {}), response: { body: { model: 'response', usage: {
    input_tokens: 8, cache_write_tokens: 1,
  } } } }, main);
  writer.append(turn(4, {}, { input_tokens: 6, output_tokens: 9 }), main);
  const stats = rebuild();
  assert.deepEqual(stats.models, { final: 1, request: 1, response: 1 });
  assert.deepEqual(stats.summary, {
    requestCount: 4, fileCount: 1, sessionCount: 1, turnCount: 0,
    input_tokens: 32, output_tokens: 12, cache_read_tokens: 7, cache_write_tokens: 6,
  });
  assert.deepEqual(Object.values(stats.files)[0].models.final, {
    count: 1, input_tokens: 7, output_tokens: 3, cache_read_tokens: 4, cache_write_tokens: 5,
  });
  writer.append({ ...turn(1, { model: 'child' }, { output_tokens: 1 }), mainAgent: false }, child);
  assert.deepEqual(rebuild().models, { child: 1, request: 1, response: 1 });
  writer.append({ ...turn(1, { model: 'failed' }, {}), status: 'failed', response: null }, main);
  const replaced = rebuild();
  assert.deepEqual(replaced.models, { failed: 1, request: 1, response: 1 });
  assert.equal(replaced.summary.requestCount, 4);
  assert.equal(replaced.summary.input_tokens, 25);
  assert.equal(replaced.summary.output_tokens, 9);
});

test('stats preserve ordered history previews and SDK resume titles across shards, including image positions', t => {
  const { root, writer, main, rebuild } = fixture(t, { shardPrompts: 2 });
  const input = [];
  for (const [i, content] of ['第一条 🐾', [
    { type: 'input_text', text: '第二条' }, { type: 'input_image', image_url: 'data:image/png;base64,AQID' },
  ], '第三条'].entries()) {
    input.push({ type: 'message', role: 'user', content });
    writer.append(turn(i, { model: 'model', input, client_metadata: { turn_id: 'turn-' + i } }, {}), main);
  }
  const [history] = listV2LocalLogsPage(root, 'project').items;
  assert.equal(history.preview.length, 3);
  assert.equal(history.preview[0], '第一条 🐾');
  assert.match(history.preview[1], /\[Image\]/);
  const stats = rebuild();
  assert.deepEqual(stats.files[history.file].preview, history.preview);
  assert.equal(stats.files[history.file].summary.requestCount, 3);
  assert.deepEqual(listV2LocalLogsPage(root, 'project').items[0].preview, history.preview);
  assert.deepEqual(listSdkResumeSessions(root, { cwd: '/workspace/project', projectId: 'project' })[0].preview, history.preview);
  assert.deepEqual(readArchivedPromptImage(root, history.file, 1, 0)?.bytes, Buffer.from([1, 2, 3]));
});

test('batched verification checks every group and the final partial batch before publishing', t => {
  const { root, writer, main, cache: file } = fixture(t);
  const verifier = new StatsVerifier();
  t.after(() => verifier.close());
  const cache = new CountingCache(undefined, verifier);
  const input = Array.from({ length: 1541 }, (_, i) => ({ role: 'assistant', content: 'item-' + i }));
  writer.append(turn(1, { model: 'test', input }, { input_tokens: 42 }), main);
  scan(root, 'project', cache);
  scan(root, 'project', cache);
  assert.deepEqual(cache.scans, [[1, 1]]);
  const previous = readFileSync(file);
  const record = JSON.parse(readFileSync(join(writer.sessionDir, 'timeline.jsonl')));
  const { append } = JSON.parse(readFileSync(join(writer.sessionDir, 'threads', record.entryRef.thread, 'input.jsonl')));
  for (const ref of [append[0], append[1], append[2], append.at(-1)]) {
    const path = join(writer.sessionDir, ref.path);
    const bytes = readFileSync(path);
    writeFileSync(path, '{}');
    assert.throws(() => scan(root, 'project', cache), /checksum mismatch/);
    assert.deepEqual(readFileSync(file), previous);
    writeFileSync(path, bytes);
  }
  writer.append(turn(1, { model: 'test' }, { input_tokens: 57 }), main);
  assert.equal(compareWithRebuild(root, cache).summary.input_tokens, 57);
  assert.deepEqual(cache.scans.at(-1), [2, 1]);
});

test('corrupt superseded bodies and appended inputs cannot replace a valid stats cache', t => {
  const { writer, main, cache, rebuild } = fixture(t);
  const input = [{ role: 'user', content: 'preserve' }];
  writer.append(turn(1, { model: 'old', input }, { input_tokens: 12 }), main);
  writer.append(turn(1, { model: 'new', input }, { input_tokens: 4 }), main);
  assert.deepEqual(rebuild().models, { new: 1 });
  const previous = readFileSync(cache);
  const first = file => JSON.parse(readFileSync(file, 'utf8').split('\n')[0]);
  const record = first(join(writer.sessionDir, 'timeline.jsonl'));
  const dir = join(writer.sessionDir, 'threads', record.entryRef.thread);
  const parts = first(join(dir, 'entries.jsonl')).set;
  const added = first(join(dir, 'input.jsonl')).append;
  for (const ref of [parts['response.body'], added[0]]) {
    const path = join(writer.sessionDir, ref.path);
    const bytes = readFileSync(path);
    writeFileSync(path, '{}');
    assert.throws(rebuild, /checksum mismatch/);
    assert.deepEqual(readFileSync(cache), previous);
    writeFileSync(path, bytes);
  }
});

test('project stats are derived exclusively from V2 archives', () => {
  const root = mkdtempSync(join(tmpdir(), 'cxv-v2-stats-'));
  try {
    const writer = LogV2Writer.open({
      rootDir: root,
      projectId: 'project',
      canonicalCwd: '/workspace/project',
      sessionId: 'session-root',
      rootThreadId: 'session-root',
    });
    writer.append({
      timestamp: '2026-07-20T00:00:00.000Z',
      url: 'codex://turn',
      method: 'POST',
      mainAgent: true,
      body: { model: 'gpt-test', input: [{ role: 'user', content: 'hello' }] },
      response: { status: 200, body: { usage: {
        input_tokens: 10,
        output_tokens: 4,
        input_tokens_details: { cached_tokens: 6, cache_write_tokens: 2 },
      } } },
    }, resolveAppServerThreadIdentity({ id: 'session-root', sessionId: 'session-root' }));

    const other = LogV2Writer.open({
      rootDir: root, projectId: 'other', canonicalCwd: '/workspace/other',
      sessionId: 'other-session', rootThreadId: 'other-session',
    });
    other.append({
      timestamp: '2026-07-20T00:00:01.000Z', url: 'codex://turn', method: 'POST',
      mainAgent: true, body: { input: [{ role: 'user', content: 'other' }] },
    }, resolveAppServerThreadIdentity({ id: 'other-session', sessionId: 'other-session' }));

    const unrelatedSummary = join(other.sessionDir, 'summary.json');
    rmSync(unrelatedSummary);
    assert.deepEqual(scan(root, 'project'), ['project']);
    assert.equal(existsSync(unrelatedSummary), false, 'stats must not replay another project');
    assert.equal(existsSync(join(root, 'v2-stats', 'other.json')), false);
    const stats = JSON.parse(readFileSync(join(root, 'v2-stats', 'project.json'), 'utf8'));
    assert.equal(stats._v, 2);
    assert.equal(stats.summary.requestCount, 1);
    assert.equal(stats.summary.sessionCount, 1);
    assert.equal(stats.summary.input_tokens, 10);
    assert.equal(stats.summary.output_tokens, 4);
    assert.equal(stats.summary.cache_read_tokens, 6);
    assert.equal(stats.summary.cache_write_tokens, 2);
    assert.deepEqual(stats.models, { 'gpt-test': 1 });
    const file = Object.values(stats.files)[0];
    assert.equal(file.summary.requestCount, 1);
    assert.deepEqual(file.models['gpt-test'], {
      count: 1,
      input_tokens: 10,
      output_tokens: 4,
      cache_read_tokens: 6,
      cache_write_tokens: 2,
    });
    const locator = relative(root, join(writer.sessionDir, 'timeline.jsonl')).split(sep).join('/');
    assert.deepEqual(deleteLogFiles(root, [locator]), [{ file: locator, ok: true }]);
    scan(root, 'project');
    assert.equal(existsSync(join(root, 'v2-stats', 'project.json')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
