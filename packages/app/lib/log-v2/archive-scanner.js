// Shared archive scanner: below both materializer and session-summary.
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assembleEntryParts, applyInputOperations, inputLengthAfterOperations } from '@cxv/core/log-v2/entry-codec';
import { activeTimelinePath, scanSessionTimelineSync } from './shards.js';
import { projectArchiveDirectoryName, sessionArchiveDirectoryName, threadStoreToken } from './identity.js';
import { validateProjectManifest, validateSessionManifest, validateTimelineRecord } from './schema.js';
import { readContentObjectSync, readJsonReferenceSync } from './storage.js';

const THREAD_TOKEN_PATTERN = /^t_[a-f0-9]{64}$/;

export function readArchiveJson(filePath) {
  const stat = lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`unsafe V2 JSON file: ${filePath}`);
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

const PROJECT_DIR_PATTERN = /^[a-z0-9._~-]+$/;
const SESSION_DIR_PATTERN = /^\d{8}_[a-z0-9._~-]+\.cxvsession$/;

function contained(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep));
}

export function readValidatedProject(projectDir) {
  const project = readArchiveJson(join(projectDir, 'project.json'));
  const validation = validateProjectManifest(project);
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  const expected = projectArchiveDirectoryName(project.projectId);
  if (!PROJECT_DIR_PATTERN.test(basename(projectDir)) || basename(projectDir) !== expected) {
    throw new Error('project directory name does not match manifest identity');
  }
  return project;
}

export function readValidatedSession(project, sessionDir) {
  const manifest = readArchiveJson(join(sessionDir, 'manifest.json'));
  const validation = validateSessionManifest(manifest);
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  if (manifest.projectId !== project.projectId) throw new Error('session project identity mismatch');
  const expected = sessionArchiveDirectoryName({
    sessionId: manifest.sessionId,
    createdAt: manifest.createdAt,
  });
  if (!SESSION_DIR_PATTERN.test(basename(sessionDir)) || basename(sessionDir) !== expected) {
    throw new Error('session directory name does not match manifest identity');
  }
  return manifest;
}

/** Resolves a user-facing V2 timeline locator to its validated session archive. */
export function resolveV2SessionFile(logDir, file) {
  const parts = typeof file === 'string' ? file.split('/') : [];
  if (parts.length !== 3 || parts[2] !== 'timeline.jsonl'
      || !PROJECT_DIR_PATTERN.test(parts[0]) || !SESSION_DIR_PATTERN.test(parts[1])) {
    throw new TypeError('invalid V2 session file');
  }
  const root = resolve(logDir);
  const requestedTimelinePath = resolve(logDir, file);
  const requestedSessionDir = dirname(requestedTimelinePath);
  const requestedProjectDir = dirname(requestedSessionDir);
  if (!contained(root, requestedTimelinePath)
      || dirname(requestedProjectDir) !== root
      || !SESSION_DIR_PATTERN.test(basename(requestedSessionDir))) {
    const error = new Error('Access denied');
    error.code = 'ACCESS_DENIED';
    throw error;
  }
  if (!existsSync(requestedTimelinePath)
      || !existsSync(join(requestedSessionDir, 'manifest.json'))
      || !existsSync(join(requestedProjectDir, 'project.json'))) {
    const error = new Error('V2 session not found');
    error.code = 'NOT_FOUND';
    throw error;
  }
  if (lstatSync(requestedProjectDir).isSymbolicLink()
      || lstatSync(requestedSessionDir).isSymbolicLink()
      || lstatSync(requestedTimelinePath).isSymbolicLink()) {
    const error = new Error('Access denied');
    error.code = 'ACCESS_DENIED';
    throw error;
  }
  const realRoot = realpathSync(root);
  const timelinePath = realpathSync(requestedTimelinePath);
  const sessionDir = realpathSync(requestedSessionDir);
  const projectDir = realpathSync(requestedProjectDir);
  if (!contained(realRoot, timelinePath) || !contained(realRoot, sessionDir)
      || !contained(realRoot, projectDir) || dirname(projectDir) !== realRoot
      || dirname(sessionDir) !== projectDir || dirname(timelinePath) !== sessionDir
      || !SESSION_DIR_PATTERN.test(basename(sessionDir))) {
    const error = new Error('Access denied');
    error.code = 'ACCESS_DENIED';
    throw error;
  }
  const project = readValidatedProject(projectDir);
  const manifest = readValidatedSession(project, sessionDir);
  return { sessionDir, timelinePath: activeTimelinePath(sessionDir, manifest), project, manifest };
}

export function isV2SessionFile(file) {
  if (typeof file !== 'string') return false;
  const parts = file.split('/');
  return parts.length === 3 && parts[2] === 'timeline.jsonl'
    && PROJECT_DIR_PATTERN.test(parts[0]) && SESSION_DIR_PATTERN.test(parts[1]);
}

function threadRecordPath(sessionDir, ref, fileName) {
  if (!THREAD_TOKEN_PATTERN.test(ref?.thread || '')) throw new TypeError('invalid V2 thread reference');
  return join(sessionDir, 'threads', ref.thread, fileName);
}

function readThreadRecord(sessionDir, ref, fileName, checkpoint) {
  return readJsonReferenceSync(threadRecordPath(sessionDir, ref, fileName), ref, {
    rootDir: sessionDir, onVerified: checkpoint?.observe,
  });
}

function applyPartRevision(previous, record, sessionDir, { projectPart, checkpoint }) {
  const next = new Map(previous);
  for (const part of record.delete || []) next.delete(part);
  for (const [part, ref] of Object.entries(record.set || {})) {
    // Even superseded revisions must pass the canonical object checks.
    // Retain only refs or a small projection, never all decoded responses.
    const value = readContentObjectSync(sessionDir, ref);
    checkpoint?.objects.add(ref.hash);
    next.set(part, projectPart ? projectPart(part, value) : ref);
  }
  return next;
}

function readEntryParts(sessionDir, refs) {
  return new Map([...refs].map(([part, ref]) => [part, readContentObjectSync(sessionDir, ref)]));
}

function materializeTimelineRecord(sessionDir, timelineRecord, states, { assemble = true } = {}) {
  const validation = validateTimelineRecord(timelineRecord);
  if (!validation.ok) throw new Error(validation.errors.join('; '));
  if (timelineRecord.seq !== states.nextSeq) throw new Error(`timeline sequence gap at ${states.nextSeq}`);
  const expectedThreadToken = threadStoreToken(timelineRecord.threadId);
  if (timelineRecord.entryRef.thread !== expectedThreadToken) {
    throw new Error(`entry thread reference mismatch at timeline sequence ${timelineRecord.seq}`);
  }

  const entryRecord = readThreadRecord(sessionDir, timelineRecord.entryRef, 'entries.jsonl', states.checkpoint);
  if (entryRecord.kind !== 'cx-viewer.entry-revision'
      || entryRecord.version !== 1
      || entryRecord.txnId !== timelineRecord.txnId
      || entryRecord.entryKey !== timelineRecord.entryKey
      || entryRecord.revision !== timelineRecord.entryRevision) {
    throw new Error(`entry revision mismatch at timeline sequence ${timelineRecord.seq}`);
  }
  const entryStateKey = `${expectedThreadToken}\u0000${entryRecord.entryKey}`;
  const previousEntry = states.entries.get(entryStateKey) || { revision: 0, parts: new Map() };
  if (entryRecord.baseRevision !== previousEntry.revision || entryRecord.revision !== previousEntry.revision + 1) {
    throw new Error(`entry revision chain mismatch at timeline sequence ${timelineRecord.seq}`);
  }
  const nextEntry = {
    revision: entryRecord.revision,
    parts: applyPartRevision(previousEntry.parts, entryRecord, sessionDir, states),
  };

  const previousThread = states.threads.get(expectedThreadToken) || {
    inputRevision: 0,
    inputRefs: [],
    inputPath: null,
  };
  let nextThread = previousThread;
  const binding = entryRecord.inputBinding;
  if (binding?.ref) {
    if (binding.ref.thread !== expectedThreadToken) {
      throw new Error(`input thread reference mismatch at timeline sequence ${timelineRecord.seq}`);
    }
    const inputRecord = readThreadRecord(sessionDir, binding.ref, 'input.jsonl', states.checkpoint);
    if (inputRecord.kind !== 'cx-viewer.input-revision'
        || inputRecord.version !== 1
        || inputRecord.txnId !== timelineRecord.txnId
        || inputRecord.baseRevision !== previousThread.inputRevision
        || inputRecord.revision !== previousThread.inputRevision + 1
        || binding.revision !== inputRecord.revision
        || binding.path !== inputRecord.path) {
      throw new Error(`input revision mismatch at timeline sequence ${timelineRecord.seq}`);
    }
    // A projection only needs the previous length to validate retain/remove.
    nextThread = {
      inputRevision: inputRecord.revision,
      inputPath: inputRecord.path,
      ...(states.projectPart
        ? { inputLength: inputLengthAfterOperations(previousThread.inputLength ?? 0, inputRecord) }
        : { inputRefs: applyInputOperations(previousThread.inputRefs, inputRecord) }),
    };
    for (const ref of inputRecord.append) {
      readContentObjectSync(sessionDir, ref);
      states.checkpoint?.objects.add(ref.hash);
    }
  } else if (binding && (binding.revision !== previousThread.inputRevision || binding.path !== previousThread.inputPath)) {
    throw new Error(`input binding mismatch at timeline sequence ${timelineRecord.seq}`);
  }
  if ((binding?.revision ?? 0) !== timelineRecord.inputRevision) {
    throw new Error(`timeline input revision mismatch at sequence ${timelineRecord.seq}`);
  }

  let entry = null;
  if (assemble) {
    const input = binding
      ? {
          path: binding.path,
          // Part-only readers still validate input revisions, appended objects
          // and the binding path, but never expand cumulative prompt history.
          items: states.projectPart ? [] : nextThread.inputRefs.map((ref) => readContentObjectSync(sessionDir, ref)),
        }
      : null;
    entry = states.projectPart
      ? assembleEntryParts(nextEntry.parts, input, { cloneValues: false })
      : assembleEntryParts(readEntryParts(sessionDir, nextEntry.parts), input);
  }
  states.entries.set(entryStateKey, nextEntry);
  if (binding) states.threads.set(expectedThreadToken, nextThread);
  states.nextSeq++;
  return entry;
}

/**
 * Materializes a committed archive one entry at a time. State is limited to
 * current thread/entry revisions, allowing migration verification without
 * retaining an entire multi-gigabyte history in memory.
 * With projectPart, entries expose only the projected parts (read-only)
 * and an empty input array at the original binding path.
 * A checkpoint is private to a projected scan. Its caller must verify all
 * previously observed bytes and object hashes before resuming.
 */
export function scanMaterializedSessionArchive(sessionDir, onEntry, {
  strict = true,
  includeRecord = null,
  projectPart = null,
  checkpoint = null,
} = {}) {
  if (typeof onEntry !== 'function') throw new TypeError('onEntry callback is required');
  const resolvedSessionDir = resolve(sessionDir);
  const manifest = readArchiveJson(join(resolvedSessionDir, 'manifest.json'));
  const manifestValidation = validateSessionManifest(manifest);
  if (!manifestValidation.ok) throw new Error(`invalid V2 session manifest: ${manifestValidation.errors.join('; ')}`);
  let committedEvents = 0;
  if (checkpoint && !projectPart) throw new TypeError('checkpoint requires a projection');
  const states = { nextSeq: 1, entries: new Map(), threads: new Map(), ...checkpoint?.state, projectPart, checkpoint };
  const timeline = scanSessionTimelineSync(resolvedSessionDir, ({ value, raw, offset }, path) => {
    const included = includeRecord ? !!includeRecord(value, raw) : true;
    const entry = materializeTimelineRecord(resolvedSessionDir, value, states, { assemble: included });
    checkpoint?.observe(path, offset, raw);
    if (included) onEntry(entry, value);
    committedEvents++;
  }, checkpoint?.startOffset);
  const incompleteTail = timeline.error?.cause?.message === 'incomplete JSONL tail';
  if (timeline.error && !incompleteTail && strict) {
    const error = new Error(`invalid V2 timeline at byte ${timeline.error.offset}: ${timeline.error.cause.message}`);
    error.code = 'CXV_LOG_V2_CORRUPT';
    error.offset = timeline.error.offset;
    throw error;
  }
  if (checkpoint) {
    const { nextSeq, entries, threads } = states;
    checkpoint.state = { nextSeq, entries, threads };
  }
  return Object.freeze({
    manifest: Object.freeze(manifest),
    committedEvents,
    validTimelineBytes: timeline.validBytes,
    timelineBytes: timeline.fileSize,
    ignoredTailBytes: timeline.fileSize - timeline.validBytes,
    error: timeline.error ? timeline.error.cause.message : null,
  });
}

