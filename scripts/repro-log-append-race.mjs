// Manual regression probe. Only the temporary archive is modified.
// Run in its own Node process since the probe observes synchronous reads.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { LogV2Writer } from '../packages/app/lib/log-v2/writer.js';
import {
  assertV2WireCursorFile, readV2WireCommitsFromCursor, readV2WireSnapshot,
} from '../packages/app/lib/log-v2/transport.js';

const root = fs.mkdtempSync(join(tmpdir(), 'cxv-prefix-check-'));
const read = fs.readSync;
try {
  const sessionId = 'probe';
  const writer = LogV2Writer.open({
    rootDir: root, canonicalCwd: root, projectId: 'test', sessionId, rootThreadId: sessionId,
    durability: 'buffered', shardPrompts: 0,
  });
  for (let i = 1; i <= 15; i++) {
    const result = writer.append({
      timestamp: new Date(1800000000000 + i * 1000).toISOString(), url: 'codex://probe', mainAgent: true,
      body: { input: [{ role: 'user', content: 'prompt-' + i }] },
      response: { status: 200, body: { content: [] } },
    }, { sessionId, threadId: sessionId, agentRole: 'main', isRoot: true }, { entryKey: 'key-' + i });
    assert.equal(result.seq, i);
  }
  const timeline = join(writer.sessionDir, 'timeline.jsonl');
  const file = relative(root, timeline).split(sep).join('/');
  const records = fs.readFileSync(timeline, 'utf8').trimEnd().split('\n');
  // Replay valid commits on a fresh inode, outside this reader's receipt chain.
  fs.renameSync(timeline, timeline + '.fixture');
  fs.writeFileSync(timeline, records.slice(0, 12).join('\n') + '\n');
  const { cursor } = readV2WireSnapshot(root, file, { limit: 2 }).end;
  assert.equal(cursor.throughSeq, 12);
  assert.ok(cursor.timelineBytes > 4096);
  const { dev, ino } = fs.statSync(timeline);
  let published = 12;
  const append = () => fs.appendFileSync(timeline, records[published++] + '\n');
  append();
  fs.readSync = (fd, buffer, offset, length, position) => {
    const n = read(fd, buffer, offset, length, position);
    if (published < records.length && position === 0 && n === cursor.timelineBytes) {
      const stat = fs.fstatSync(fd);
      if (stat.dev === dev && stat.ino === ino) append();
    }
    return n;
  };
  syncBuiltinESMExports();
  let busyError;
  try {
    assertV2WireCursorFile(root, file, cursor);
  } catch (error) {
    busyError = error;
  } finally {
    fs.readSync = read;
    syncBuiltinESMExports();
  }
  // Readers that don't re-read the full prefix may have finished earlier.
  const duringCheck = published - 13;
  while (published < records.length) append();
  assertV2WireCursorFile(root, file, cursor);
  const { commits } = readV2WireCommitsFromCursor(root, file, { cursor });
  assert.deepEqual(commits.map(c => c.frame.timeline.seq), [13, 14, 15]);
  assert.deepEqual(commits.map(c => c.frame.timeline.eventId), records.slice(12).map(line => JSON.parse(line).eventId));
  console.log({ duringCheck, afterWrites: 'ok', recovered: commits.length, busy: busyError?.code || 'ok' });
  assert.ifError(busyError);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
