import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setLogDir } from '../findcx.js';

const root = mkdtempSync('/tmp/cxv-im-bridge-');
setLogDir(root);
test.after(() => rmSync(root, { recursive: true, force: true }));

import {
  MAX_DINGTALK_INPUT_BYTES,
  buildDingTalkPasteChunks,
  createDingTalkImBridge,
  extractDingTalkFinalText,
  sanitizeDingTalkInput,
  validateDingTalkBridgeConfig,
} from '../lib/dingtalk-im-bridge.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

function makeHarness(overrides = {}) {
  let inbound;
  const calls = { ack: [], sent: [], writes: [], disconnected: 0 };
  const adapter = {
    async connect(_config, hooks) {
      inbound = hooks.onInbound;
      return { connected: true };
    },
    ack(raw) { calls.ack.push(raw.headers.messageId); },
    async disconnect() { calls.disconnected++; },
    connectionState() { return 'connected'; },
    async sendText(_config, target, text) { calls.sent.push({ target, text }); },
    async testConnection() { return { ok: true }; },
  };
  const config = {
    enabled: true,
    appKey: 'app-key',
    appSecret: 'app-secret',
    allowStaffIds: ['staff-1'],
    maxChunkChars: 1000,
  };
  let writeResult = true;
  const bridge = createDingTalkImBridge({
    adapter,
    getConfig: () => config,
    getPtyState: () => ({ running: true, recovering: false }),
    getActiveContext: () => ({ projectId: 'project-1', threadId: 'thread-1', sessionId: 'session-1' }),
    writeToPtySequential(chunks, callback, options) {
      calls.writes.push({ chunks, options });
      callback(writeResult);
      return writeResult ? () => {} : null;
    },
    turnTimeoutMs: 10_000,
    ...overrides,
  });
  return {
    adapter, bridge, calls, config,
    setWriteResult(value) { writeResult = value; },
    receive({
      messageId = `message-${Math.random()}`,
      text = 'hello',
      senderStaffId = 'staff-1',
      senderName = null,
      conversationId = 'conversation-1',
    } = {}) {
      const raw = { headers: { messageId } };
      inbound?.({
        messageId, text, senderStaffId, senderName, conversationId, conversationType: '1',
        target: { conversationId, conversationType: '1', robotCode: 'robot-1', senderStaffId },
      }, raw);
    },
  };
}

function injectedText(write) {
  return write.chunks[0].slice('\x1b[200~'.length, -'\x1b[201~'.length);
}

function completedEntry(prompt, {
  projectId = 'project-1', threadId = 'thread-1', turnId = 'turn-1', text = 'final answer',
} = {}) {
  return {
    timestamp: '2026-07-21T00:00:00.000Z',
    url: 'https://chatgpt.com/backend-api/codex/responses',
    method: 'POST',
    mainAgent: true,
    project: projectId,
    body: {
      instructions: 'You are Codex',
      tools: [{ name: 'shell_command' }],
      metadata: { thread_id: threadId, turn_id: turnId },
      input: [{ role: 'user', content: prompt }],
    },
    response: {
      status: 200,
      body: {
        content: [
          { type: 'reasoning', text: 'private reasoning' },
          { type: 'text', text },
          { type: 'tool_use', text: 'private tool' },
        ],
        turn: { id: turnId, status: 'completed' },
      },
    },
  };
}

test('configuration accepts an optional DingTalk allowlist', () => {
  assert.deepEqual(
    validateDingTalkBridgeConfig({ appKey: 'key', appSecret: 'secret', allowStaffIds: [] }).allowStaffIds,
    [],
  );
  const normalized = validateDingTalkBridgeConfig({
    appKey: ' key ', appSecret: ' secret ', allowStaffIds: [' staff-1 ', 'staff-1'],
  });
  assert.deepEqual(normalized.allowStaffIds, ['staff-1']);
});

test('an empty allowlist accepts any sender', async () => {
  const harness = makeHarness();
  harness.config.allowStaffIds = [];
  await harness.bridge.start();
  harness.receive({ messageId: 'open', senderStaffId: 'any-staff' });
  assert.equal(harness.calls.writes.length, 1);
});

test('input sanitizer removes terminal controls and bracket-paste escape attempts', () => {
  assert.equal(sanitizeDingTalkInput(' hello\r\x1b[201~\x00world\t! '), 'hello[201~world !');
  const chunks = buildDingTalkPasteChunks('hello', 'abcdefghijklmnop');
  assert.equal(chunks.length, 2);
  assert.match(chunks[0], /^\x1b\[200~⟦im:dingtalk:abcdefghijklmnop⟧ hello/);
  assert.equal(chunks[1], '\r');
});

test('authorized messages ACK, deduplicate and inject one bracket-paste job', async () => {
  const harness = makeHarness();
  assert.equal(await harness.bridge.start(), true);
  harness.receive({ messageId: 'same' });
  harness.receive({ messageId: 'same' });
  assert.deepEqual(harness.calls.ack, ['same', 'same']);
  assert.equal(harness.calls.writes.length, 1);
  assert.equal(harness.calls.writes[0].options.settleMs, 250);
  assert.match(injectedText(harness.calls.writes[0]), /^⟦im:dingtalk:[A-Za-z0-9_-]+⟧ hello$/);
});

test('unauthorized, empty and oversized messages never reach the PTY', async () => {
  const harness = makeHarness();
  await harness.bridge.start();
  harness.receive({ messageId: 'unauthorized', senderStaffId: 'intruder' });
  harness.receive({ messageId: 'empty', text: '\x1b\r' });
  harness.receive({ messageId: 'large', text: '界'.repeat(Math.ceil(MAX_DINGTALK_INPUT_BYTES / 3) + 1) });
  await tick();
  assert.equal(harness.calls.writes.length, 0);
  assert.equal(harness.calls.sent.length, 1);
  assert.match(harness.calls.sent[0].text, /过长/);
});

test('single-flight queues a second message and drains it after the exact V2 final commit', async () => {
  const harness = makeHarness();
  await harness.bridge.start();
  harness.receive({ messageId: 'first', text: 'one' });
  harness.receive({ messageId: 'second', text: 'two' });
  assert.equal(harness.calls.writes.length, 1);
  assert.equal(harness.bridge.getStatus().queued, 1);

  const prompt = injectedText(harness.calls.writes[0]);
  const consumed = await harness.bridge.notifyLogV2Commit(
    completedEntry(prompt), {},
    { projectId: 'project-1', thread: { id: 'thread-1', sessionId: 'session-1' } },
  );
  assert.equal(consumed, true);
  assert.deepEqual(harness.calls.sent.map((item) => item.text), ['final answer']);
  await tick();
  assert.equal(harness.calls.writes.length, 2);
  assert.match(injectedText(harness.calls.writes[1]), /two$/);
});

test('commit correlation rejects another project, thread, previous turn and last user prompt', async () => {
  const harness = makeHarness({
    getActiveContext: () => ({
      projectId: 'project-1', threadId: 'thread-1', sessionId: 'session-1', turnId: 'turn-expected',
    }),
  });
  await harness.bridge.start();
  harness.receive({ messageId: 'first' });
  const prompt = injectedText(harness.calls.writes[0]);
  assert.equal(await harness.bridge.notifyLogV2Commit(
    completedEntry(prompt, { projectId: 'other', turnId: 'turn-new' }), {},
    { projectId: 'other', thread: { id: 'thread-1', sessionId: 'session-1' } },
  ), false);
  assert.equal(await harness.bridge.notifyLogV2Commit(
    completedEntry(prompt, { threadId: 'other', turnId: 'turn-new' }), {},
    { projectId: 'project-1', thread: { id: 'other', sessionId: 'session-1' } },
  ), false);
  assert.equal(await harness.bridge.notifyLogV2Commit(
    completedEntry(prompt, { turnId: 'turn-expected' }), {},
    { projectId: 'project-1', thread: { id: 'thread-1', sessionId: 'session-1' } },
  ), false);
  assert.equal(await harness.bridge.notifyLogV2Commit(
    completedEntry('local prompt', { turnId: 'turn-new' }), {},
    { projectId: 'project-1', thread: { id: 'thread-1', sessionId: 'session-1' } },
  ), false);
  assert.equal(harness.bridge.getStatus().pending, true);
  assert.equal(harness.calls.sent.length, 0);

  assert.equal(await harness.bridge.notifyLogV2Commit(
    completedEntry(prompt, { turnId: 'turn-new' }), {},
    { projectId: 'project-1', thread: { id: 'thread-1', sessionId: 'session-1' } },
  ), true);
  assert.deepEqual(harness.calls.sent.map((item) => item.text), ['final answer']);
});

test('failed PTY injection releases single-flight so the following message can proceed', async () => {
  const callbacks = [];
  const harness = makeHarness({
    writeToPtySequential(chunks, callback, options) {
      harness.calls.writes.push({ chunks, options });
      callbacks.push(callback);
      return () => {};
    },
  });
  await harness.bridge.start();
  harness.receive({ messageId: 'first', text: 'one' });
  harness.receive({ messageId: 'second', text: 'two' });
  callbacks[0](false);
  await tick();
  assert.match(harness.calls.sent[0].text, /无法提交/);
  assert.equal(harness.calls.writes.length, 2);
});

test('only final assistant text is returned; reasoning and tool text are excluded', () => {
  const entry = completedEntry('prompt', { text: 'safe answer' });
  assert.equal(extractDingTalkFinalText(entry), 'safe answer');
  assert.doesNotMatch(extractDingTalkFinalText(entry), /private/);
});

test('AI card receives live deltas and is finalized without a duplicate text reply', async () => {
  let inbound;
  const calls = { streamed: [], updated: [], sent: [], writes: [] };
  const config = {
    enabled: true,
    appKey: 'app-key',
    appSecret: 'app-secret',
    allowStaffIds: [],
    maxChunkChars: 1000,
    ackCard: true,
    aiCardTemplateId: 'ai-template',
    aiCardStreamKey: 'content',
  };
  const adapter = {
    async connect(_config, hooks) { inbound = hooks.onInbound; return { connected: true }; },
    ack() {},
    async disconnect() {},
    connectionState() { return 'connected'; },
    async sendText(_config, _target, text) { calls.sent.push(text); },
    async sendAckCard() { return { outTrackId: 'card-1', streaming: true }; },
    async streamCardText(_config, _target, _handle, text) { calls.streamed.push(text); return true; },
    async updateAckCard(_config, _target, _handle, text, status) { calls.updated.push({ text, status }); return true; },
    async testConnection() { return { ok: true }; },
  };
  const bridge = createDingTalkImBridge({
    adapter,
    getConfig: () => config,
    getPtyState: () => ({ running: true, recovering: false }),
    getActiveContext: () => ({ projectId: 'project-1', threadId: 'thread-1', sessionId: 'session-1' }),
    writeToPtySequential(chunks, callback) { calls.writes.push(chunks); callback(true); return () => {}; },
    turnTimeoutMs: 10_000,
  });
  await bridge.start();
  inbound({
    messageId: 'message-ai', text: 'question', senderStaffId: 'staff-1', conversationId: 'conversation-1', conversationType: '1',
    target: { conversationId: 'conversation-1', conversationType: '1', robotCode: 'robot-1', senderStaffId: 'staff-1' },
  }, { headers: { messageId: 'message-ai' } });
  const prompt = injectedText({ chunks: calls.writes[0] });
  assert.equal(bridge.notifyAgentMessageDelta({
    threadId: 'thread-1', turnId: 'turn-ai', itemId: 'answer', delta: 'a sufficiently long partial answer',
  }), true);
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.deepEqual(calls.streamed, ['a sufficiently long partial answer']);

  assert.equal(await bridge.notifyLogV2Commit(
    completedEntry(prompt, { turnId: 'turn-ai', text: 'authoritative final answer' }), {},
    { projectId: 'project-1', thread: { id: 'thread-1', sessionId: 'session-1' } },
  ), true);
  assert.deepEqual(calls.updated, [{ text: 'authoritative final answer', status: 'done' }]);
  assert.deepEqual(calls.sent, []);
  await bridge.stop();
});

test('stop disconnects and invalidates callbacks from the old client generation', async () => {
  const harness = makeHarness();
  await harness.bridge.start();
  await harness.bridge.stop();
  harness.receive({ messageId: 'late' });
  assert.equal(harness.calls.disconnected, 1);
  assert.equal(harness.calls.writes.length, 0);
  assert.equal(harness.bridge.getStatus().running, false);
});

test('shared PTY ownership parks IM input without dropping it, retries after release and cancels retries on stop', async () => {
  let allowed = false, probes = 0;
  const harness = makeHarness({ canInject: () => { probes++; return allowed; } });
  try {
    await harness.bridge.start(); harness.receive({ text: 'waiting for shared PTY' });
    assert.equal(harness.bridge.getStatus().queued, 1); assert.equal(harness.bridge.getStatus().pending, false); assert.equal(harness.calls.writes.length, 0);
    allowed = true; await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(harness.calls.writes.length, 1); assert.equal(harness.bridge.getStatus().pending, true);
    assert.match(injectedText(harness.calls.writes[0]), /waiting for shared PTY$/);
    await harness.bridge.stop(); allowed = false; await harness.bridge.start(); harness.receive({ text: 'must not wake after stop' });
    await harness.bridge.stop(); const before = probes; await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(probes, before); assert.equal(harness.calls.writes.length, 1);
  } finally { await harness.bridge.stop(); }
});

test('native web queue and IM own mutually exclusive writes across web dispatch and an entire IM turn', async () => {
  const { createPtyChatQueue } = await import('../server/lib/pty-chat-queue.js');
  let nativeBusy = true, finishWeb; const webWrites = [];
  let web;
  const harness = makeHarness({ canInject: () => !nativeBusy && !web.isDispatching() });
  web = createPtyChatQueue({ getPtyKind: () => 'codex', isStreaming: () => nativeBusy,
    hasPendingApproval: () => false, hasExternalInjection: () => harness.bridge.getStatus().pending,
    broadcastWs() {}, writeToPtySequential(chunks, done) { webWrites.push(chunks); finishWeb = done; } });
  try {
    await harness.bridge.start(); harness.receive({ text: 'IM parked' });
    web.enqueue('web first'); nativeBusy = false; web.onTurnEnd();
    assert.equal(web.isDispatching(), true); await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(harness.calls.writes.length, 0, 'IM cannot enter a web paste dispatch');
    nativeBusy = true; finishWeb(true); await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(harness.calls.writes.length, 0, 'IM waits for the native web turn too');
    nativeBusy = false; await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(harness.calls.writes.length, 1); assert.equal(harness.bridge.getStatus().pending, true);
    web.enqueue('web second'); web.onTurnEnd(); assert.equal(webWrites.length, 1, 'web cannot enter an owned IM turn');
    const prompt = injectedText(harness.calls.writes[0]);
    await harness.bridge.notifyLogV2Commit(completedEntry(prompt), null, { projectId: 'project-1' });
    assert.equal(harness.bridge.getStatus().pending, false);
    web.onTurnEnd(); await new Promise(resolve => setTimeout(resolve, 130));
    assert.equal(webWrites.length, 2); assert.equal(web.isDispatching(), true); finishWeb(true);
  } finally { web.stop(); await harness.bridge.stop(); }
});

test('sender profile metadata uses the native correlation nonce without changing injection or authorization', async () => {
  const profiles = [];
  const harness = makeHarness({ rememberSender: (nonce, name) => profiles.push({ nonce, name }) });
  try {
    await harness.bridge.start();
    harness.receive({ messageId: 'unauthorized-profile', senderStaffId: 'intruder', senderName: 'Mallory' });
    harness.receive({ messageId: 'named', senderName: 'Alice', text: 'hello' });
    harness.receive({ messageId: 'named', senderName: 'Alice', text: 'hello' });
    const prompt = injectedText(harness.calls.writes[0]);
    const nonce = prompt.match(/^⟦im:dingtalk:([A-Za-z0-9_-]+)⟧ hello$/)[1];
    assert.deepEqual(profiles, [{ nonce, name: 'Alice' }]);
    assert.equal(harness.calls.writes.length, 1);
  } finally { await harness.bridge.stop(); }
});

test('DingTalk heal fences stale callbacks without losing an active reply, queued turn or dedup state', async t => {
  let poll;
  t.mock.method(globalThis, 'setInterval', fn => { poll = fn; return {}; });
  const { bridge, adapter, calls, receive } = makeHarness();
  const original = adapter.connect;
  const receivers = [];
  adapter.connect = (cfg, hooks) => { receivers.push(hooks.onInbound); return original(cfg, hooks); };
  await bridge.start();
  receive({ messageId: 'a' });
  receive({ messageId: 'b' });
  adapter.connectionState = () => 'reconnecting';
  for (let i = 0; i < 10; i++) poll();
  await tick();
  assert.equal(calls.disconnected, 1);
  assert.equal(receivers.length, 2);
  receivers[0]({ messageId: 'late' }, { headers: { messageId: 'late' } });
  assert.deepEqual(calls.ack, ['a', 'b']);
  receive({ messageId: 'a' });
  assert.equal(bridge.getStatus().queued, 1);
  await bridge.notifyLogV2Commit(completedEntry(injectedText(calls.writes[0])));
  await tick();
  assert.equal(calls.writes.length, 2);
  assert.equal(calls.sent[0].text, 'final answer');
  adapter.connectionState = () => 'connected';
  for (let i = 0; i < 24; i++) poll();
  assert.equal(bridge.getStatus().selfHeal.attempts, 0);
  await bridge.stop();
});

test('initial failure retries with a bounded budget and stop fences a late connection', async t => {
  let poll;
  t.mock.method(globalThis, 'setInterval', fn => { poll = fn; return {}; });
  const { bridge, adapter, calls } = makeHarness();
  let attempts = 0;
  adapter.connect = async () => { attempts++; throw new Error('private'); };
  assert.equal(await bridge.start(), false);
  for (let i = 0; i < 60; i++) { poll(); await tick(); }
  assert.equal(attempts, 4);
  assert.equal(bridge.getStatus().selfHeal.exhausted, true);
  assert.doesNotMatch(JSON.stringify(bridge.getStatus()), /private/);
  await bridge.stop();
  let resolve;
  adapter.connect = () => new Promise(done => { resolve = done; });
  const pending = bridge.start();
  await bridge.stop();
  resolve({});
  assert.equal(await pending, false);
  assert.equal(calls.disconnected, 1);
  assert.equal(bridge.getStatus().running, false);
});

test('manual inbound reuses only an authorized route across restart and cannot poison that route', async t => {
  const { bridge, calls, config, receive } = makeHarness({ maxQueue: 1 });
  config.appKey = 'isolated';
  await bridge.start();
  t.after(() => bridge.stop());
  assert.equal(bridge.injectManual('test').error, 'no_target');
  receive({ text: 'private prompt', conversationId: 'authorized-chat' });
  receive({ senderStaffId: 'out', conversationId: 'denied-chat' });
  receive({ text: '  ', conversationId: 'empty-chat' });
  await bridge.reload();
  const file = join(root, 'im', 'dingtalk', 'im-last-inbound.json');
  const saved = readFileSync(file, 'utf8');
  assert.doesNotMatch(saved, /private prompt|app-secret|denied-chat|empty-chat/);
  assert.equal(bridge.injectManual('你好').ok, true);
  assert.equal(bridge.injectManual('next').ok, true);
  assert.equal(bridge.injectManual('extra').error, 'queue_full');
  receive({ text: 'overflow', conversationId: 'overflow-chat' });
  assert.equal(readFileSync(file, 'utf8'), saved);
  assert.equal(calls.ack.length, 4);
  await bridge.notifyLogV2Commit(completedEntry(injectedText(calls.writes[1])));
  assert.equal(calls.sent.at(-1).target.conversationId, 'authorized-chat');
  config.allowStaffIds = ['staff-2'];
  await bridge.reload();
  assert.equal(bridge.injectManual('test').error, 'rejected');
  const override = { robotCode: config.appKey, conversationId: 'self', conversationType: '1', senderStaffId: 'staff-2' };
  assert.equal(bridge.injectManual('test', { ...override, conversationType: '2' }).error, 'rejected');
  assert.equal(bridge.injectManual('test', override).ok, true);
  assert.equal(saved, readFileSync(file, 'utf8'));
  config.appKey = 'different-app';
  await bridge.reload();
  assert.equal(bridge.injectManual('test').error, 'no_target');
  config.appKey = 'isolated';
  writeFileSync(file, '{broken');
  await bridge.reload();
  assert.equal(bridge.injectManual('test').error, 'no_target');
});
