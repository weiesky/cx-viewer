import { randomBytes } from 'node:crypto';

import { isMainAgentEntry } from "../main-agent-entry.js";
import { getInputItemText, getResponseConversationItems } from "@cxv/core/openai-body";
import {
  BRACKET_PASTE_SUBMIT_SETTLE_MS,
  buildBracketPasteSubmitChunks,
} from "@cxv/core/ptyChunkBuilder";
import { rememberDingTalkImSender } from './dingtalk-im-senders.js';
import { readLastInbound, replyTarget, writeLastInbound } from './dingtalk-im-last-inbound.js';
import defaultAdapter from "../adapters/dingtalk-adapter.js";

export const MAX_DINGTALK_INPUT_BYTES = 8 * 1024;
export const MAX_DINGTALK_QUEUE = 20;
export const MAX_DINGTALK_REPLY_CHARS = 3800;
const MAX_SEEN_MESSAGE_IDS = 500;
const DEFAULT_TURN_TIMEOUT_MS = 2 * 60_000;
const CARD_ACK_TEXT = 'CX Viewer 已收到，正在处理…';
const CARD_STREAM_DELAY_MS = 300;
const CARD_STREAM_MIN_DELTA = 20;
const CARD_STREAM_MAX_FRAMES = 25;
const CARD_STREAM_MAX_CHARS = 20_000;

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function normalizedAllowlist(config) {
  return Array.isArray(config?.allowStaffIds)
    ? [...new Set(config.allowStaffIds.filter(nonEmpty).map((value) => value.trim()))]
    : [];
}

export function validateDingTalkBridgeConfig(config) {
  if (!config || !nonEmpty(config.appKey) || !nonEmpty(config.appSecret)) {
    throw new TypeError('DingTalk appKey and appSecret are required');
  }
  return Object.freeze({
    ...config,
    appKey: config.appKey.trim(),
    appSecret: config.appSecret.trim(),
    allowStaffIds: Object.freeze(normalizedAllowlist(config)),
  });
}

export function sanitizeDingTalkInput(value) {
  const text = typeof value === 'string' ? value : '';
  // ESC, CR and every other C0/C1 control byte can alter terminal state or submit early.
  // Preserve LF for genuine multi-line prompts and turn TAB into ordinary spacing.
  // eslint-disable-next-line no-control-regex
  return text.replace(/\t/g, ' ').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '').trim();
}

export function createDingTalkOriginMarker(nonce) {
  if (!/^[A-Za-z0-9_-]{16,}$/.test(nonce || '')) throw new TypeError('invalid DingTalk turn nonce');
  return `⟦im:dingtalk:${nonce}⟧ `;
}

export function buildDingTalkPasteChunks(text, nonce) {
  return buildBracketPasteSubmitChunks(createDingTalkOriginMarker(nonce) + text);
}

function identityFromCommit(entry, context) {
  const metadata = entry?.body?.metadata || {};
  const thread = context?.thread || {};
  const projectId = context?.projectId || entry?.project || null;
  const threadId = thread.id || thread.threadId || thread.thread_id
    || metadata.thread_id || entry?._agentThreadId || null;
  const sessionId = thread.sessionId || thread.session_id || metadata.session_id || null;
  const requestTurnId = metadata.turn_id || entry?.body?._turnId || null;
  const responseTurnId = entry?.response?.body?.turn?.id || requestTurnId;
  if (!nonEmpty(projectId) || !nonEmpty(threadId) || !nonEmpty(responseTurnId)) return null;
  if (requestTurnId && responseTurnId !== requestTurnId) return null;
  return { projectId, threadId, sessionId, turnId: responseTurnId };
}

function lastUserInputText(entry) {
  const input = getResponseConversationItems(entry?.body || {});
  for (let index = input.length - 1; index >= 0; index--) {
    const item = input[index];
    if (item?.role === 'user') return getInputItemText(item);
  }
  return '';
}

export function extractDingTalkFinalText(entry) {
  const content = entry?.response?.body?.content;
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.map((item) => {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object') return '';
    if (item.type === 'text' && typeof item.text === 'string') return item.text;
    if (item.type === 'output_text' && typeof item.text === 'string') return item.text;
    if (item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content)) {
      return item.content.map((part) => (
        part?.type === 'output_text' && typeof part.text === 'string' ? part.text : ''
      )).filter(Boolean).join('\n');
    }
    return '';
  }).filter(Boolean).join('\n').trim();
}

export function chunkDingTalkReply(text, maxChars = MAX_DINGTALK_REPLY_CHARS) {
  const limit = Math.max(500, Math.min(MAX_DINGTALK_REPLY_CHARS, Number(maxChars) || MAX_DINGTALK_REPLY_CHARS));
  const chunks = [];
  let rest = String(text || '').trim();
  while (rest) {
    if (rest.length <= limit) { chunks.push(rest); break; }
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < Math.floor(limit / 2)) cut = rest.lastIndexOf(' ', limit);
    if (cut < Math.floor(limit / 2)) cut = limit;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return chunks.filter(Boolean);
}

export function createDingTalkImBridge({
  adapter = defaultAdapter,
  getConfig,
  getActiveContext,
  getPtyState,
  writeToPtySequential,
  canInject = () => true,
  turnTimeoutMs = DEFAULT_TURN_TIMEOUT_MS,
  maxQueue = MAX_DINGTALK_QUEUE,
  rememberSender = rememberDingTalkImSender,
} = {}) {
  if (!adapter || typeof adapter.connect !== 'function' || typeof adapter.sendText !== 'function') {
    throw new TypeError('DingTalk adapter is required');
  }
  if (typeof getConfig !== 'function' || typeof getActiveContext !== 'function'
      || typeof getPtyState !== 'function' || typeof writeToPtySequential !== 'function' || typeof canInject !== 'function') {
    throw new TypeError('DingTalk bridge dependencies are incomplete');
  }

  let client = null;
  let config = null;
  let generation = 0;
  let running = false;
  let starting = null;
  let lastError = null;
  // Replacing only the transport must not invalidate an active turn or the dedup queue.
  let transport = 0;
  let poll = null;
  let heal = null;
  let active = null;
  let lastTarget = null;
  let lastSenderName = null;
  let drainRetry = null;
  function clearDrainRetry() { if (drainRetry) clearTimeout(drainRetry); drainRetry = null; }
  const queue = [];
  const seen = new Set();
  const seenOrder = [];

  function remember(messageId) {
    if (seen.has(messageId)) return false;
    seen.add(messageId);
    seenOrder.push(messageId);
    if (seenOrder.length > MAX_SEEN_MESSAGE_IDS) seen.delete(seenOrder.shift());
    return true;
  }

  function safeSend(target, text) {
    const currentConfig = config;
    if (!currentConfig || !running) return Promise.resolve(false);
    return adapter.sendText(currentConfig, target, text)
      .then(() => true)
      // Adapter errors are deliberately not surfaced here: an SDK error may echo credentials.
      .catch(() => { lastError = 'DingTalk send failed'; return false; });
  }

  async function resolveCard(pending) {
    if (!pending?.cardPromise) return null;
    if (pending.cardHandle !== undefined) return pending.cardHandle;
    pending.cardHandle = await pending.cardPromise.catch(() => null);
    return pending.cardHandle;
  }

  async function pushCardStream(pending) {
    if (active !== pending || pending.streamFrames >= CARD_STREAM_MAX_FRAMES) return false;
    const handle = await resolveCard(pending);
    if (active !== pending || !handle?.streaming || typeof adapter.streamCardText !== 'function') return false;
    const text = [...pending.liveItems.values()].filter(Boolean).join('\n\n').slice(0, CARD_STREAM_MAX_CHARS);
    if (text.length - pending.streamPushedLength < CARD_STREAM_MIN_DELTA) return false;
    const ok = await adapter.streamCardText(config, pending.target, handle, text).catch(() => false);
    if (active === pending && ok) {
      pending.streamPushedLength = text.length;
      pending.streamFrames++;
    }
    return ok;
  }

  function scheduleCardStream(pending) {
    if (active !== pending || !config?.aiCardTemplateId || pending.streamTimer
        || pending.streamFrames >= CARD_STREAM_MAX_FRAMES) return;
    pending.streamTimer = setTimeout(() => {
      pending.streamTimer = null;
      pending.streamChain = pending.streamChain.then(() => pushCardStream(pending));
    }, CARD_STREAM_DELAY_MS);
    pending.streamTimer.unref?.();
  }

  async function finalizeCard(pending, text, status, legacyText = text) {
    if (pending.streamTimer) { clearTimeout(pending.streamTimer); pending.streamTimer = null; }
    await pending.streamChain.catch(() => {});
    const handle = await resolveCard(pending);
    if (!handle || typeof adapter.updateAckCard !== 'function') return { updated: false, streaming: false };
    const cardText = handle.streaming
      ? String(text ?? '').slice(0, CARD_STREAM_MAX_CHARS)
      : String(legacyText ?? '');
    const updated = await adapter.updateAckCard(config, pending.target, handle, cardText, status).catch(() => false);
    return { updated: !!updated, streaming: handle.streaming === true };
  }

  function beginAckCard(pending) {
    if (config?.ackCard === false || typeof adapter.sendAckCard !== 'function') return;
    pending.cardPromise = adapter.sendAckCard(config, pending.target, CARD_ACK_TEXT).catch(() => null);
    void pending.cardPromise.then((handle) => {
      pending.cardHandle = handle;
      if (active === pending && !handle) void safeSend(pending.target, CARD_ACK_TEXT);
    });
  }

  function clearActive(expected = active) {
    if (!active || (expected && active !== expected)) return false;
    const released = active;
    active = null;
    clearTimeout(released.timer);
    if (released.streamTimer) clearTimeout(released.streamTimer);
    // Clear ownership before cancelling. A PTY cancellation can synchronously invoke its
    // completion callback; that callback must observe the slot as already released.
    try { released.cancelWrite?.(); } catch {}
    queueMicrotask(drain);
    return true;
  }

  async function failActive(pending, message) {
    if (!clearActive(pending)) return;
    const card = await finalizeCard(pending, message, 'error');
    if (!card.updated) void safeSend(pending.target, message);
  }

  function arm(item, context) {
    const nonce = randomBytes(18).toString('base64url');
    const pending = {
      ...item,
      nonce,
      marker: createDingTalkOriginMarker(nonce),
      projectId: context.projectId,
      threadId: context.threadId,
      sessionId: context.sessionId || null,
      baselineTurnId: context.turnId || null,
      turnId: null,
      generation,
      cancelWrite: null,
      timer: null,
      cardPromise: null,
      cardHandle: undefined,
      liveItems: new Map(),
      streamTimer: null,
      streamChain: Promise.resolve(),
      streamPushedLength: 0,
      streamFrames: 0,
    };
    pending.timer = setTimeout(() => { void failActive(pending, 'CX Viewer 请求超时，请重试。'); }, turnTimeoutMs);
    pending.timer.unref?.();
    active = pending;
    try { rememberSender(nonce, item.senderName); } catch { /* Optional profile metadata. */ }
    beginAckCard(pending);
    const chunks = buildDingTalkPasteChunks(item.text, nonce);
    let callbackCalled = false;
    const completed = (ok) => {
      callbackCalled = true;
      if (!ok) void failActive(pending, 'CX Viewer 无法提交请求，请重试。');
    };
    try {
      const result = writeToPtySequential(chunks, completed, {
        settleMs: BRACKET_PASTE_SUBMIT_SETTLE_MS,
      });
      if (typeof result === 'function') pending.cancelWrite = result;
      else if (result === false || result == null) {
        // Existing PTY manager returns a cancel function for accepted jobs and null on refusal.
        if (!callbackCalled) completed(false);
      }
    } catch {
      completed(false);
    }
  }

  function drain() {
    if (!running || active || queue.length === 0) { clearDrainRetry(); return; }
    const state = getPtyState();
    const context = getActiveContext();
    if (!state?.running || state.recovering || !nonEmpty(context?.projectId) || !nonEmpty(context?.threadId)) {
      const item = queue.shift();
      void safeSend(item.target, 'CX Viewer 当前没有可用的 Codex 会话。');
      queueMicrotask(drain);
      return;
    }
    let allowed = false;
    try { allowed = canInject() === true; } catch { lastError = 'Shared PTY injection probe failed'; }
    if (!allowed) {
      if (!drainRetry) {
        drainRetry = setTimeout(() => { drainRetry = null; drain(); }, 100);
        drainRetry.unref?.();
      }
      return;
    }
    clearDrainRetry();
    arm(queue.shift(), context);
  }

  function onInbound(inbound, raw, inboundGeneration, manual = false) {
    if (!running || inboundGeneration !== generation || !inbound) return 'not_running';
    if (!manual) adapter.ack?.(raw, client);
    if (!remember(inbound.messageId)) return 'rejected';
    if (config.allowStaffIds.length > 0 && !config.allowStaffIds.includes(inbound.senderStaffId)) return 'rejected';
    const text = sanitizeDingTalkInput(inbound.text);
    if (!text || Buffer.byteLength(text, 'utf8') > MAX_DINGTALK_INPUT_BYTES) {
      if (text && !manual) void safeSend(inbound.target, `消息过长，最多 ${MAX_DINGTALK_INPUT_BYTES} 字节。`);
      return text ? 'too_long' : 'empty';
    }
    if (queue.length >= Math.max(1, Math.min(MAX_DINGTALK_QUEUE, maxQueue))) {
      if (!manual) void safeSend(inbound.target, 'CX Viewer 请求队列已满，请稍后重试。');
      return 'queue_full';
    }
    // Only accepted messages can change the recipient for future manual sends.
    if (!manual) {
      lastTarget = replyTarget(inbound.target);
      lastSenderName = inbound.senderName;
      if (lastTarget) writeLastInbound(config.appKey, lastTarget);
    }
    queue.push({ target: inbound.target, text, messageId: inbound.messageId, senderName: inbound.senderName });
    drain();
    return null;
  }

  function injectManual(text, override = null) {
    if (!running || connectionState() !== 'connected') return { ok: false, error: 'not_running' };
    const target = override ? replyTarget(override) : lastTarget || readLastInbound(config.appKey);
    if (!target) return { ok: false, error: override ? 'bad_override' : 'no_target' };
    // A self-check cannot impersonate a different app or create a new unrestricted recipient.
    if (override && (target.robotCode !== config.appKey || target.conversationType !== '1'
        || !config.allowStaffIds.includes(target.senderStaffId))) return { ok: false, error: 'rejected' };
    const msgId = 'manual-' + randomBytes(18).toString('base64url');
    const error = onInbound({
      messageId: msgId, text, target, senderStaffId: target.senderStaffId,
      senderName: override ? null : lastSenderName,
    }, null, generation, true);
    return error ? { ok: false, error } : { ok: true, msgId };
  }

  function connectionState() {
    if (!running) return 'disconnected';
    if (!client) return 'reconnecting';
    try { return adapter.connectionState?.(client) || 'connected'; }
    catch { return 'reconnecting'; }
  }

  async function openStream(epoch) {
    const id = ++transport;
    const next = await adapter.connect(config, {
      onInbound(inbound, raw) {
        if (id === transport && client) onInbound(inbound, raw, epoch);
      },
    });
    if (epoch !== generation || id !== transport) {
      await adapter.disconnect(next);
      return false;
    }
    client = next;
    lastError = null;
    return true;
  }

  async function probe(epoch) {
    const h = heal;
    if (epoch !== generation || !running || h.busy) return;
    if (connectionState() === 'connected') {
      h.failed = 0;
      if (++h.healthy >= 24) {
        h.attempts = h.cooldown = 0;
        h.exhausted = false;
      }
      return;
    }
    h.healthy = 0;
    if (h.cooldown > 0) { h.cooldown--; return; }
    if (++h.failed < 6) return;
    const backoff = [2, 6, 12];
    if (h.attempts >= backoff.length) { h.exhausted = true; return; }
    h.busy = true;
    h.failed = 0;
    h.cooldown = backoff[h.attempts++];
    const old = client;
    client = null;
    transport++;
    try {
      if (old) await adapter.disconnect(old);
      if (epoch === generation) await openStream(epoch);
    } catch {
      if (epoch === generation) lastError = 'DingTalk reconnect failed';
    } finally { h.busy = false; }
  }

  async function start() {
    if (running) return true;
    if (starting) return starting;
    const epoch = ++generation;
    starting = (async () => {
      config = validateDingTalkBridgeConfig(getConfig());
      heal = { busy: false, attempts: 0, exhausted: false, failed: 0, healthy: 0, cooldown: 0 };
      try { await openStream(epoch); }
      catch {
        if (epoch === generation) lastError = 'DingTalk bridge failed to start';
      }
      if (epoch !== generation) return false;
      running = true;
      poll = setInterval(() => { void probe(epoch); }, 5000);
      poll.unref?.();
      return !!client;
    })().catch(() => {
      if (epoch === generation) lastError = 'DingTalk bridge failed to start';
      return false;
    }).finally(() => { if (epoch === generation) starting = null; });
    return starting;
  }

  async function stop() {
    generation++;
    transport++;
    running = false;
    starting = null;
    clearInterval(poll);
    poll = heal = null;
    lastTarget = lastSenderName = null;
    clearDrainRetry();
    queue.length = 0;
    if (active) {
      clearTimeout(active.timer);
      try { active.cancelWrite?.(); } catch {}
      active = null;
    }
    const oldClient = client;
    client = null;
    config = null;
    if (oldClient) await adapter.disconnect(oldClient);
  }

  async function reload() {
    await stop();
    return start();
  }

  async function notifyLogV2Commit(entry, _result, context) {
    const pending = active;
    if (!pending || pending.generation !== generation || !isMainAgentEntry(entry)) return false;
    const identity = identityFromCommit(entry, context);
    if (!identity || identity.projectId !== pending.projectId || identity.threadId !== pending.threadId) return false;
    if (pending.sessionId && identity.sessionId && identity.sessionId !== pending.sessionId) return false;
    if (pending.baselineTurnId && identity.turnId === pending.baselineTurnId) return false;
    if (pending.turnId && identity.turnId !== pending.turnId) return false;
    if (lastUserInputText(entry) !== `${pending.marker}${pending.text}`) return false;
    pending.turnId = identity.turnId;
    const status = entry?.response?.body?.turn?.status;
    if (status && !['completed', 'complete', 'failed', 'interrupted', 'cancelled'].includes(status)) return false;
    const text = extractDingTalkFinalText(entry);
    if (!text) {
      const message = status === 'failed' ? 'Codex 执行失败。' : 'Codex 未返回可发送的文本。';
      clearActive(pending);
      const card = await finalizeCard(pending, message, status === 'failed' ? 'error' : 'done');
      if (!card.updated) await safeSend(pending.target, message);
      return true;
    }
    const chunks = chunkDingTalkReply(text, config?.maxChunkChars);
    clearActive(pending);
    const card = await finalizeCard(pending, text, status === 'failed' ? 'error' : 'done', chunks[0] || text);
    if (!card.updated) {
      for (const chunk of chunks) await safeSend(pending.target, chunk);
    } else if (!card.streaming) {
      for (const chunk of chunks.slice(1)) await safeSend(pending.target, chunk);
    }
    return true;
  }

  function notifyAgentMessageDelta(event) {
    const pending = active;
    if (!pending || !event || event.threadId !== pending.threadId || !nonEmpty(event.delta)) return false;
    if (pending.baselineTurnId && event.turnId === pending.baselineTurnId) return false;
    if (pending.turnId && event.turnId && event.turnId !== pending.turnId) return false;
    if (!pending.turnId && event.turnId) pending.turnId = event.turnId;
    const itemId = nonEmpty(event.itemId) ? event.itemId : 'agentMessage';
    pending.liveItems.set(itemId, (pending.liveItems.get(itemId) || '') + event.delta);
    scheduleCardStream(pending);
    return true;
  }

  async function notifyTurnTerminal(event) {
    const pending = active;
    if (!pending || !event || event.threadId !== pending.threadId) return false;
    if (pending.baselineTurnId && event.turnId === pending.baselineTurnId) return false;
    if (!['failed', 'cancelled', 'canceled', 'interrupted'].includes(event.status)) return false;
    const message = 'Codex 执行失败或已中断。';
    clearActive(pending);
    const card = await finalizeCard(pending, message, 'error');
    if (!card.updated) await safeSend(pending.target, message);
    return true;
  }

  return Object.freeze({
    start,
    stop,
    reload,
    injectManual,
    notifyLogV2Commit,
    notifyAgentMessageDelta,
    notifyTurnTerminal,
    testConnection: (candidate = getConfig()) => adapter.testConnection(validateDingTalkBridgeConfig(candidate)),
    getStatus: () => Object.freeze({
      running,
      connectionState: connectionState(),
      selfHeal: { attempts: heal?.attempts || 0, exhausted: !!heal?.exhausted },
      queued: queue.length,
      pending: !!active,
      lastError,
    }),
  });
}
