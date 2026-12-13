import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createWorkspaceQueueStore } from '../lib/workspace-queue-store.js';
import {
  getSdkQueueState, initSdkSession, removeSdkQueuedMessage, sendSdkQueuedNow, sendUserMessage, stopSession,
} from '../lib/sdk-manager.js';

test('interrupted owners transfer queues atomically and mark only the writing prompt uncertain', async (t) => {
  for (const mode of ['sdk', 'pty']) {
    await t.test(mode, { timeout: 10000 }, () => assertOwnerRecovery(mode));
  }
});

async function assertOwnerRecovery(mode) {
  const root = mkdtempSync(join(tmpdir(), 'cxv-queue-recovery-'));
  const cwd = join(root, 'one', 'same');
  const key = 'cxv-' + createHash('sha256').update(cwd).digest('hex').slice(0, 32);
  const target = createWorkspaceQueueStore(root, cwd, mode);
  const items = ['unsubmitted', 'possibly submitted'].map((text, index) => ({
    id: mode === 'sdk' ? randomUUID() : `q_test_${index}`, text, ts: Date.now(),
  }));
  const moduleUrl = new URL('../lib/workspace-queue-store.js', import.meta.url);
  const script = `
    import { createWorkspaceQueueStore } from ${JSON.stringify(moduleUrl.href)};
    const [root, cwd, mode, unsent, writing] = JSON.parse(process.argv[1]);
    createWorkspaceQueueStore(root, cwd, mode).save([unsent], writing, true);
    console.log('ready');
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, JSON.stringify([root, cwd, mode, ...items])],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  try {
    await Promise.race([
      once(child.stdout, 'data').then(([data]) => assert.match(data.toString(), /ready/)),
      exited.then(() => assert.fail('queue owner exited before writing')),
    ]);
    assert.deepEqual(target.recover(), [], 'live owners retain their records');
    assert.equal(child.kill('SIGKILL'), true);
    await exited;

    const sibling = createWorkspaceQueueStore(root, join(root, 'two', 'same'), mode);
    assert.deepEqual(sibling.recover(), []);
    assert.deepEqual(createWorkspaceQueueStore(root, cwd, mode === 'sdk' ? 'pty' : 'sdk').recover(), []);
    assert.deepEqual(target.recover(), [
      { ...items[0], restored: true },
      { ...items[1], restored: true, restoredUncertain: true },
    ]);
    const file = join(root, `.${mode}-queue-${key}.json`);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(saved.owners.map(owner => owner.pid), [process.pid]);
    assert.deepEqual(target.recover(), [], 'the same owner does not adopt the prompts twice');
    target.save([], null, false);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).owners, []);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    rmSync(root, { recursive: true, force: true });
  }
}


test('SDK restart parks browser prompts without replay or cross-workspace delivery', { timeout: 15000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cxv-sdk-restart-')));
  const a = join(root, 'a', 'same'), b = join(root, 'b', 'same');
  mkdirSync(a, { recursive: true });
  mkdirSync(b, { recursive: true });
  const executable = join(root, 'fake-codex.mjs'), logDir = join(root, 'logs');
  writeFileSync(executable, String.raw`#!/usr/bin/env node
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
const threadId = 'a1020304-1111-7111-8111-111111111111';
const emit = f => process.stdout.write(JSON.stringify(f)+'\n');
let next = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const f = JSON.parse(line);
  if (f.id == null) continue;
  if (f.method === 'thread/start' || f.method === 'thread/resume') {
    emit({ id: f.id, result: { thread: { id: threadId } } });
  } else if (f.method === 'turn/start') {
    const text = f.params.input[0].text;
    appendFileSync(join(process.cwd(), 'calls'), JSON.stringify(text)+'\n');
    const id = 'turn-' + (++next);
    if (text === 'unconfirmed browser prompt') {
      writeFileSync(join(process.cwd(), 'unconfirmed'), 'ready');
      continue;
    }
    emit({ id: f.id, result: { turn: { id } } });
    emit({ method: 'turn/started', params: { threadId, turn: { id, status: 'inProgress' } } });
    if (text === 'running') writeFileSync(join(process.cwd(), 'running'), 'ready');
    else emit({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
  } else if (f.method === 'turn/interrupt') {
    emit({ id: f.id, result: {} });
    emit({ method: 'turn/completed', params: { threadId, turn: { id: f.params.turnId, status: 'interrupted' } } });
  } else emit({ id: f.id, result: {} });
}
`, { mode: 0o755 });
  const options = { codexPath: executable, queueLogDir: logDir, transport: 'appserver' };
  const moduleUrl = new URL('../lib/sdk-manager.js', import.meta.url);
  const script = `
    import * as sdk from ${JSON.stringify(moduleUrl.href)};
    import { existsSync } from 'node:fs';
    import { join } from 'node:path';
    import { setTimeout as delay } from 'node:timers/promises';
    const [cwd, options] = JSON.parse(process.argv[1]);
    const { instanceKey } = sdk.initSdkSession(cwd, 'same', options);
    const anchor = { instanceKey };
    void sdk.sendUserMessage('running', anchor);
    while (!existsSync(join(cwd, 'running'))) await delay(10);
    const pending = await sdk.sendUserMessage('parked browser prompt', anchor, { browserPrompt: true });
    const writing = await sdk.sendUserMessage('unconfirmed browser prompt', anchor, { browserPrompt: true });
    await sdk.sendUserMessage('machine prompt', anchor);
    void sdk.sendSdkQueuedNow(writing.id, anchor);
    while (!existsSync(join(cwd, 'unconfirmed'))) await delay(10);
    process.send({ pending: pending.id, writing: writing.id });
  `;
  const previousCodexDir = process.env.CODEX_HOME;
  process.env.CODEX_HOME = join(root, 'codex');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, JSON.stringify([a, options])],
    { env: process.env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exited = once(child, 'exit');
  try {
    const [ids] = await Promise.race([
      once(child, 'message'), exited.then(() => assert.fail('Viewer exited before the queue was in flight')),
      delay(6000, undefined, { ref: false }).then(() => assert.fail('Viewer did not reach the dispatch window')),
    ]);
    assert.equal(child.kill('SIGKILL'), true);
    await exited;
    const readCalls = () => readFileSync(join(a, 'calls'), 'utf8').trim().split('\n').map(JSON.parse);
    const current = initSdkSession(a, 'same', options), sibling = initSdkSession(b, 'same', options);
    assert.deepEqual(getSdkQueueState(sibling).items, []);
    const queue = () => getSdkQueueState(current).items;
    assert.deepEqual(queue().map(item => [item.id, item.restored, !!item.restoredUncertain]), [
      [ids.pending, true, false], [ids.writing, true, true],
    ]);
    await assert.rejects(sendSdkQueuedNow(ids.pending, sibling), { code: 'SDK_QUEUE_NOT_FOUND' });
    await sendUserMessage('fresh prompt', current);
    assert.deepEqual(readCalls(), ['running', 'unconfirmed browser prompt', 'fresh prompt']);
    assert.equal(queue().length, 2);
    assert.equal(removeSdkQueuedMessage(ids.writing, current), true);
    await sendSdkQueuedNow(ids.pending, current);
    assert.deepEqual(readCalls(), ['running', 'unconfirmed browser prompt', 'fresh prompt', 'parked browser prompt']);
    assert.deepEqual(queue(), []);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    await stopSession();
    if (previousCodexDir === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousCodexDir;
    rmSync(root, { recursive: true, force: true });
  }
});
