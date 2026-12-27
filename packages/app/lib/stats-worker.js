import { existsSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parentPort } from 'node:worker_threads';

import { projectArchiveDirectoryName } from './log-v2/identity.js';
import {
  countV2LogEntries, discoverV2SessionArchives, listV2LocalLogs, resolveV2SessionFile, scanWinningSessionEntries,
} from './log-v2/materializer.js';
import { readShardLayout, timelinePartPath } from './log-v2/shards.js';
import { atomicWriteJsonSync, withFileLockSync } from './log-v2/storage.js';
import { SNAPSHOT_CHANGED } from './log-v2/timeline-read.js';
import { fileId, fileStamp } from './log-v2/timeline-version.js';
import { StatsCache } from './stats-cache.js';
import { StatsVerifier } from './stats-verifier.js';
import { getInputCacheUsage } from "@cxv/core/token-usage";

function cachePath(logDir, project) {
  return join(logDir, 'v2-stats', `${encodeURIComponent(project)}.json`);
}

function projectStatsPart(part, value) {
  if (part === 'response.body') return { model: value?.model, usage: value?.usage };
  if (part === 'root.body' || part === 'request.body') return { model: value?.model };
  return {};
}

function emptyUsage() {
  return { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 };
}

function addUsage(total, usage, sign = 1) {
  total.input_tokens += sign * usage.input_tokens;
  total.output_tokens += sign * usage.output_tokens;
  total.cache_read_tokens += sign * usage.cache_read_tokens;
  total.cache_write_tokens += sign * usage.cache_write_tokens;
}

function safeUsage(usage) {
  return Object.values(usage).every(n => Number.isSafeInteger(n) && n >= 0);
}

function contribution(entry) {
  const model = entry?.body?.model || entry?.request?.body?.model || entry?.response?.body?.model;
  const usage = entry?.response?.body?.usage || {};
  const cache = getInputCacheUsage(usage);
  return { model, usage: {
    input_tokens: Number(usage.input_tokens || usage.prompt_tokens || 0),
    output_tokens: Number(usage.output_tokens || usage.completion_tokens || 0),
    cache_read_tokens: cache.read,
    cache_write_tokens: cache.write,
  } };
}

function adjust(session, { model, usage }, sign) {
  session.requestCount += sign;
  addUsage(session.usage, usage, sign);
  if (!model) return;
  if (!Object.hasOwn(session.models, model)) {
    Object.defineProperty(session.models, model, {
      value: { count: 0, ...emptyUsage() }, configurable: true, enumerable: true,
    });
  }
  const detail = session.models[model];
  detail.count += sign;
  addUsage(detail, usage, sign);
  if (detail.count === 0) delete session.models[model];
}

function countSession(archive, checkpoint, winners, prior, projectUsage) {
  const session = prior ?? { requestCount: 0, usage: emptyUsage(), models: {}, safe: true };
  scanWinningSessionEntries(archive.sessionDir, (entry, record) => {
    const next = contribution(entry);
    if (checkpoint) {
      const previous = winners.get(record.entryKey);
      if (previous) adjust(session, previous, -1);
      winners.set(record.entryKey, next);
    } else {
      // The uncached path preserves the original global addition order.
      addUsage(projectUsage, next.usage);
    }
    adjust(session, next, 1);
    if (checkpoint && (!safeUsage(next.usage) || !safeUsage(session.usage))) session.safe = false;
  }, { projectPart: projectStatsPart, checkpoint });
  return session;
}

export function buildStats(logDir, project, logs, cache = null) {
  const models = Object.create(null);
  const files = {};
  const usage = emptyUsage();
  const scope = cachePath(logDir, project);
  let requestCount = 0;
  for (const log of logs) {
    const archive = resolveV2SessionFile(logDir, log.file);
    const session = cache
      ? cache.read(scope, log.file, archive, (checkpoint, winners, prior) =>
        countSession(archive, checkpoint, winners, prior, null))
      : countSession(archive, null, null, null, usage);
    if (cache) {
      addUsage(usage, session.usage);
      // Subtract/add and grouping by file are exact only for safe counters.
      if (!session.safe || !safeUsage(usage)) return buildStats(logDir, project, logs);
    }
    requestCount += session.requestCount;
    for (const [model, detail] of Object.entries(session.models)) {
      models[model] = (models[model] || 0) + detail.count;
    }
    files[log.file] = {
      summary: { requestCount: session.requestCount, sessionCount: 1, turnCount: log.turns || 0 },
      preview: log.preview || [],
      size: log.size || 0,
      models: session.models,
    };
  }
  return {
    _v: 2,
    project,
    updatedAt: new Date().toISOString(),
    models: { ...models },
    files,
    summary: {
      requestCount,
      sessionCount: logs.length,
      turnCount: logs.reduce((sum, log) => sum + (log.turns || 0), 0),
      fileCount: logs.length,
      ...usage,
    },
  };
}

const verifier = parentPort ? new StatsVerifier() : null;
const workerCache = new StatsCache(undefined, verifier);

function version(path) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stat ? fileId(stat) + ':' + fileStamp(stat) : null;
}

// These stamps detect concurrent changes during one publication attempt.
// Reuse across notifications additionally requires the full content checks.
function inventory(logDir, projectId) {
  const { archives, errors } = discoverV2SessionArchives(logDir, { projectId });
  const target = projectArchiveDirectoryName(projectId);
  // Discovery skips directories without project.json. A lost manifest must
  // not turn a whole project into an apparently empty inventory.
  const directory = lstatSync(join(logDir, target), { throwIfNoEntry: false });
  if (directory && (!directory.isDirectory() || !existsSync(join(logDir, target, 'project.json')))) {
    throw new Error('Missing stats project manifest');
  }
  for (const { path, error } of errors) {
    if (path === target) throw new Error('Invalid stats project manifest');
    // A directory belonging to another project is outside this inventory.
    if (dirname(path) === target && error !== 'session project identity mismatch'
        && version(join(logDir, path, 'timeline.jsonl'))) throw new Error('Invalid stats session manifest');
  }
  const result = new Map();
  for (const { sessionDir, manifest, file } of archives) {
    const layout = readShardLayout(sessionDir, manifest);
    const parts = [version(join(sessionDir, 'manifest.json')), version(join(sessionDir, 'summary.json'))];
    for (let i = 0; i <= layout.activePart; i++) parts.push(version(timelinePartPath(sessionDir, i)));
    result.set(file, parts.join('/'));
  }
  return result;
}

export function scan(logDir, project, cache = workerCache) {
  const output = cachePath(logDir, project);
  mkdirSync(join(logDir, 'v2-stats'), { recursive: true });
  const checked = new Map();
  for (let attempt = 0; attempt < 3; attempt++) {
    const previous = version(output);
    const before = inventory(logDir, project);
    const logs = listV2LocalLogs(logDir, project, new Set([project]))[project] ?? [];
    const live = new Set(logs.map(log => log.file));
    // If another session changed during a long scan, retry only those that
    // moved. This memo is discarded at the end of this notification.
    const batch = {
      read(scope, file, archive, replay) {
        const stamp = before.get(file);
        const saved = checked.get(file);
        if (stamp && saved?.stamp === stamp) return saved.summary;
        const summary = cache.read(scope, file, archive, replay);
        checked.set(file, { stamp, summary });
        return summary;
      },
    };
    const publish = commit => {
      if (!isDeepStrictEqual(before, inventory(logDir, project))) return false;
      // Other viewer instances may have published while we were reading.
      // Hold only the stats lock, and only across compare + rename/unlink.
      return withFileLockSync(output + '.lock', () => {
        if (version(output) !== previous) return false;
        commit();
        return true;
      });
    };
    try {
      // The history picker tolerates bad archives. Don't mistake a skipped
      // committed timeline for a deletion and overwrite a good cache.
      for (const file of before.keys()) {
        if (!live.has(file) && countV2LogEntries(logDir, file)) throw new Error('V2 stats session is unavailable');
      }
      const published = logs.length
        ? atomicWriteJsonSync(output, buildStats(logDir, project, logs, batch), { durable: false, chunked: true, publish })
        : publish(() => { if (previous) unlinkSync(output); });
      if (!published) continue;
      cache.prune(output, live);
      return logs.length ? [project] : [];
    } catch (error) {
      if (error.code !== SNAPSHOT_CHANGED && isDeepStrictEqual(before, inventory(logDir, project))) throw error;
    }
  }
  throw Object.assign(new Error('V2 project changed during stats scan'), { code: SNAPSHOT_CHANGED });
}

const pendingUpdates = new Map();
let drainScheduled = false;

function scheduleDrain() {
  if (drainScheduled) return;
  drainScheduled = true;
  setImmediate(() => {
    drainScheduled = false;
    const updates = [...pendingUpdates.values()];
    pendingUpdates.clear();
    for (const { logDir, projectName } of updates) {
      try {
        if (existsSync(logDir)) scan(logDir, projectName);
      } catch (error) {
        console.error(`[CX Viewer] Stats worker scan failed for ${projectName}:`, error.message);
      }
    }
    verifier?.close();
  });
}

parentPort?.on('message', ({ type, logDir, projectName }) => {
  if (type === 'update' && projectName) {
    pendingUpdates.set(`${logDir}\0${projectName}`, { logDir, projectName });
  }
  scheduleDrain();
});
