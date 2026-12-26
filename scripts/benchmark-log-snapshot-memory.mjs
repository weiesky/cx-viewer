// Run with node --expose-gc. Measure the route's retained heap without a
// browser, socket buffers or a copy of the response body in the test client.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { LogV2Writer } from '../packages/app/lib/log-v2/writer.js';
import { readV2WireSnapshotAsync } from '../packages/app/lib/log-v2/materializer.js';
import { serveLogV2Snapshot } from '../packages/app/server/lib/log-v2-routes.js';

if (!global.gc) throw new Error('Run with node --expose-gc');
const logDir = mkdtempSync(join(tmpdir(), 'cxv-snapshot-memory-'));
try {
  const sessionId = 'bench';
  const writer = LogV2Writer.open({
    rootDir: logDir, projectId: 'bench', canonicalCwd: logDir, sessionId, rootThreadId: sessionId,
    durability: 'buffered', summaryMode: 'deferred', shardPrompts: 0,
  });
  const file = relative(logDir, join(writer.sessionDir, 'timeline.jsonl')).split(sep).join('/');
  const scope = ['local', 'sdk', sessionId, logDir];
  function append(i) {
    const entryKey = 'entry-' + (i > 1800 && i % 3 === 0 ? i - 800 : i);
    const result = writer.append({
      timestamp: new Date(1800000000000 + 1000 * i).toISOString(), url: 'codex://bench', mainAgent: true,
      body: { input: [{ type: 'message', role: 'user', content: 'query-' + i }] },
      response: { status: 200, body: { content: [{ type: 'text', text: 'answer-' + i }] } },
    }, { sessionId, threadId: sessionId, agentRole: 'main', isRoot: true }, { entryKey });
    assert.equal(result.seq, i);
  }
  let reads = 0;
  const readSnapshot = (...args) => { reads++; return readV2WireSnapshotAsync(...args); };
  async function snapshot(seq, readOnly = false) {
    let start;
    const response = Object.assign(new EventEmitter(), {
      writeHead(status) { this.status = status; this.headersSent = true; },
      write(chunk) { start ??= JSON.parse(chunk); return true; },
      end() { this.writableEnded = true; },
    });
    await serveLogV2Snapshot(new EventEmitter(), response, { logDir, file, scope, limit: 400, readOnly, readSnapshot });
    assert.equal(response.status, 200);
    assert.equal(start.cursor.throughSeq, seq);
    assert.equal(start.total, seq - Math.floor((seq - 1800) / 3));
    assert.equal(start.windowCount, 400);
    return start.objectHandle;
  }
  for (let i = 1; i <= 1800; i++) append(i);
  const samples = [];
  for (let n = 1; n <= 16; n++) {
    const seq = 1799 + n;
    if (n > 1) append(seq);
    await snapshot(seq);
    if (![1, 4, 8, 16].includes(n)) continue;
    await setTimeout(100);
    global.gc();
    global.gc();
    const { heapUsed, rss } = process.memoryUsage();
    samples.push({ snapshots: n, heapMiB: heapUsed / 1048576, rssMiB: rss / 1048576 });
  }
  assert.equal(reads, 16);
  reads = 0;
  const handles = new Set(await Promise.all(Array.from({ length: 4 }, () => snapshot(1815, true))));
  assert.equal(handles.size, 4);
  console.log(JSON.stringify({
    samples, extraHeapMiB: samples.at(-1).heapMiB - samples[0].heapMiB,
    concurrentReads: reads, independentHandles: handles.size,
  }));
} finally {
  rmSync(logDir, { recursive: true, force: true });
}
