import { mergeMainAgentSessions } from './sessionMerge.js';

// Only IM batch placeholders use null for a missing reply. The live Codex
// conversation treats an explicit null as authoritative, including on rewind.
export function mergeImHistoryEntry(sessions, entry) {
  return mergeMainAgentSessions(sessions, entry.inProgress && entry.response === null
    ? { ...entry, response: undefined } : entry);
}

// V2 projections are complete. The legacy reconstructor skips in-flight slices.
export function isMergeBlockedForImHistory(entry) {
  if (!entry || entry._staleReorder || entry._reconstructBroken) return true;
  if (!entry.inProgress) return false;
  const input = entry.body?.input ?? entry.body?.messages;
  return !Array.isArray(input) || !input.length || !(entry._v2Descriptor || entry._isCheckpoint
    || entry._v3Assembled || entry._syntheticV2);
}

export function lastReplyBlocks(session) {
  // body can be null (v3 assembler emits response:{body:null} for a missing resp).
  const respContent = session?.response?.body?.content;
  if (!Array.isArray(respContent)) return [];
  return respContent.filter((b) =>
    (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) ||
    (b?.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()));
}

/**
 * Map an inject error code (server machine code) to the composer toast i18n key.
 * Pure, extracted so the mapping is behavior-testable (source-grep can't pin it).
 * @param {string} code - body.error from POST /api/im/:platform/inject
 * @returns {string} an i18n key under ui.imRecord.*
 */
export function injectErrorKey(code) {
  if (code === 'no_target') return 'ui.imRecord.injectNoTarget';
  if (code === 'not_running' || code === 'worker_not_ready' || code === 'worker_unreachable' || code === 'worker_timeout') {
    return 'ui.imRecord.injectOffline';
  }
  return 'ui.imRecord.injectFailed';
}
