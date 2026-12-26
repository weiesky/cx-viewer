import { parentPort, workerData } from 'node:worker_threads';
import { readArchivedPromptImage } from './prompt-images.js';

import {
  findActiveV2SessionFile,
  latestV2Log,
  listV2LocalLogs,
  listV2LocalLogsPage,
  readV2PagedEntries,
  resolveV2SessionFile,
  streamV2LogEntriesInProcess,
} from './materializer.js';
import {
  readV2WireCommitsFromCursor,
  readV2WirePage,
  readV2WireSnapshot,
  readV2WireSummariesForWinners,
  rebuildRequestSummary,
} from './transport.js';
import {
  applyWireCommit,
  checkpointWireArchiveState,
  restoreWireArchiveState,
} from "@cxv/core/log-v2/reducer";

function serializeError(error) {
  return {
    type: 'error',
    message: error?.message || String(error),
    code: typeof error?.code === 'string' ? error.code : null,
    status: Number.isInteger(error?.status) ? error.status : null,
    stack: typeof error?.stack === 'string' ? error.stack : null,
  };
}

function postEntryWithBackpressure(raw, flags, ack) {
  const expected = Atomics.load(ack, 0);
  parentPort.postMessage({ type: 'entry', raw, ...flags });
  Atomics.wait(ack, 0, expected);
}

function materializeLiveResult(state, payload, options) {
  const result = readV2WireCommitsFromCursor(payload.logDir, payload.file, options);
  let sessionDir;
  const commits = result.commits.map((commit) => {
    const descriptor = applyWireCommit(state, commit.frame);
    // Shards have their own timeline, but canonical objects live at the session root.
    if (!commit.summary) sessionDir ??= resolveV2SessionFile(payload.logDir, payload.file).sessionDir;
    return Object.freeze({
      ...commit,
      summary: commit.summary || rebuildRequestSummary(sessionDir, descriptor),
      frame: Object.freeze({
        ...commit.frame,
        entry: Object.freeze({
          ...commit.frame.entry,
          upsert: true,
          baseRevision: 0,
          set: Object.freeze(Object.fromEntries(descriptor.parts)),
          delete: Object.freeze([]),
        }),
      }),
    });
  });
  return { commits, cursor: result.cursor };
}

const { operation, payload, ackBuffer } = workerData || {};

if (operation === 'wire-live-session') {
  try {
    const state = restoreWireArchiveState(payload.checkpoint);
    const prefix = {};
    let failed = false;
    parentPort.on('message', (message) => {
      if (failed || message?.type !== 'read') return;
      try {
        const pendingCheck = {};
        parentPort.postMessage({
          type: 'live-result',
          id: message.id,
          value: materializeLiveResult(state, payload, { prefix, pendingCheck, cursor: message.cursor, appendedThrough: message.appendedThrough }),
          pendingCheck,
        });
      } catch (error) {
        failed = true;
        parentPort.postMessage({ ...serializeError(error), type: 'live-error', id: message.id });
      }
    });
    parentPort.postMessage({ type: 'live-ready' });
  } catch (error) {
    parentPort.postMessage({ ...serializeError(error), type: 'live-error', id: null });
  }
} else try {
  if (operation === 'stream') {
    const ack = new Int32Array(ackBuffer);
    const options = payload.options || {};
    const result = streamV2LogEntriesInProcess(
      payload.logDir,
      payload.file,
      () => {},
      {
        since: options.since || null,
        limit: options.limit || 0,
        requireComplete: !!options.requireComplete,
        onScan: options.wantScan ? () => {} : null,
        onReady(value) { parentPort.postMessage({ type: 'ready', value }); },
        onRecord(raw, flags) { postEntryWithBackpressure(raw, flags, ack); },
      },
    );
    parentPort.postMessage({ type: 'result', value: result });
  } else if (operation === 'workspaces') {
    const { listWorkspaceLogTotals } = await import('./workspace-logs.js');
    parentPort.postMessage({ type: 'result', value: listWorkspaceLogTotals(payload.logDir, payload.list) });
  } else if (operation === 'local-logs') {
    const { logDir, projectId, options } = payload;
    const logs = options ? listV2LocalLogsPage(logDir, projectId, options) : listV2LocalLogs(logDir, projectId);
    // Large previews should not be cloned and serialized again on the HTTP thread.
    const value = new TextEncoder().encode(JSON.stringify(logs));
    parentPort.postMessage({ type: 'result', value }, [value.buffer]);
  } else if (operation === 'resume-sessions') {
    const { listSdkResumeSessions } = await import('../sdk-resume-history.js');
    const { logDir, view, limit, sessionId } = payload;
    parentPort.postMessage({ type: 'result', value: listSdkResumeSessions(logDir, view, limit, { sessionId }) });
  } else if (operation === 'latest-workspace-log') {
    parentPort.postMessage({ type: 'result', value: latestV2Log(payload.logDir, payload.project) });
  } else if (operation === 'page') {
    const result = readV2PagedEntries(payload.logDir, payload.file, payload.options);
    parentPort.postMessage({ type: 'result', value: result });
  } else if (operation === 'wire-snapshot' || operation === 'wire-page') {
    const pendingCheck = {};
    const read = operation === 'wire-snapshot' ? readV2WireSnapshot : readV2WirePage;
    const result = read(payload.logDir, payload.file, { ...payload.options, pendingCheck });
    parentPort.postMessage({ type: 'result', value: result, pendingCheck });
  } else if (operation === 'wire-summaries') {
    const result = readV2WireSummariesForWinners(payload.logDir, payload.file, payload.winners);
    parentPort.postMessage({ type: 'result', value: result });
  } else if (operation === 'prompt-image') {
    const result = readArchivedPromptImage(payload.logDir, payload.file, payload.prompt, payload.image);
    parentPort.postMessage({ type: 'result', value: result });
  } else if (operation === 'active-file') {
    const result = findActiveV2SessionFile(payload.logDir, payload.options);
    parentPort.postMessage({ type: 'result', value: result });
  } else if (operation === 'wire-live-suffix') {
    const state = restoreWireArchiveState(payload.checkpoint);
    const pendingCheck = {};
    const value = materializeLiveResult(state, payload, { cursor: payload.cursor, pendingCheck });
    parentPort.postMessage({ type: 'result', pendingCheck, value: {
      ...value,
      checkpoint: checkpointWireArchiveState(state),
    } });
  } else {
    throw new TypeError(`unsupported V2 reader worker operation: ${operation}`);
  }
} catch (error) {
  parentPort.postMessage(serializeError(error));
}
