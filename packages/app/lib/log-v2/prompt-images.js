import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { assertPublicFilePath } from '../credential-file-policy.js';
import { workspaceUploadPaths } from '../workspace-upload-paths.js';
import { projectUserPromptItem } from '@cxv/core/userPromptContent';
import { findUserImageRefs } from '@cxv/core/userImageRefs';
import { resolveV2SessionFile } from './materializer.js';
import { projectPromptItemForSummary, readSessionSummary, rebuildSessionSummary } from './session-summary.js';
import { readContentObjectSync } from './storage.js';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const RASTER_TYPES = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.apng': 'image/apng',
});
const INLINE_IMAGE = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp));base64,([a-z0-9+/]+={0,2})$/i;

// Match the overview's marker order, including unresolved literal markers.
function imageAt(projected, index) {
  const structured = new Map();
  let text = '';
  for (const segment of projected?.segments || []) {
    const part = segment.type === 'image' ? '[Image]' : segment.text?.trim();
    if (!part) continue;
    if (text) text += '\n';
    if (segment.type === 'image') structured.set(text.length, segment);
    text += part;
  }
  const refs = findUserImageRefs(text);
  const slots = refs.map(ref => ({ index: ref.index, image: { sourceType: 'file', source: ref.path } }));
  for (const match of text.matchAll(/\[Image\]/g)) {
    if (refs.some(ref => match.index >= ref.index && match.index < ref.index + ref.raw.length)) continue;
    slots.push({ index: match.index, image: structured.get(match.index) });
  }
  slots.sort((a, b) => a.index - b.index);
  return slots[index]?.image || null;
}

function readScopedUpload(path, { canonicalCwd }) {
  if (!isAbsolute(path)) return null;
  // Persistent paths use the workspace display basename. The hash component
  // distinguishes workspaces with the same display name.
  const scopes = workspaceUploadPaths(canonicalCwd, basename(canonicalCwd));
  const source = resolve(path);
  const type = RASTER_TYPES[extname(source).toLowerCase()];
  if (!type) return null;
  const directory = dirname(source);
  const tempBoundary = dirname(scopes.legacyTemporary);
  let temporaryDirectory = directory;
  try {
    const canonicalBoundary = realpathSync(tempBoundary);
    const suffix = relative(canonicalBoundary, directory);
    if (join(tempBoundary, suffix) === scopes.temporary || join(tempBoundary, suffix) === scopes.legacyTemporary) {
      temporaryDirectory = join(tempBoundary, suffix);
    }
  } catch { /* Retain the lexical path if the temporary directory is unavailable. */ }
  let candidates;
  if (directory === scopes.persistent) candidates = [scopes.persistent];
  else if (temporaryDirectory === scopes.temporary || temporaryDirectory === scopes.legacyTemporary) {
    // A legacy reference may point to a migrated file with the same name.
    // Never read directly from a legacy directory shared by workspaces.
    candidates = [scopes.temporary, scopes.persistent];
  } else return null;
  for (const root of candidates) {
    const boundary = root === scopes.temporary ? tempBoundary : homedir();
    let fd = null;
    try {
      const absolute = join(realpathSync(boundary), relative(boundary, root), basename(source));
      const before = lstatSync(absolute);
      if (!before.isFile() || before.size < 1 || before.size > MAX_IMAGE_BYTES || realpathSync(absolute) !== absolute) continue;
      fd = openSync(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
      const stat = fstatSync(fd);
      if (stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size || stat.nlink !== 1 || realpathSync(absolute) !== absolute) continue;
      assertPublicFilePath(absolute, stat);
      const bytes = Buffer.alloc(stat.size);
      if (readSync(fd, bytes, 0, bytes.length, 0) === bytes.length) return { type, bytes };
    } catch { /* Missing, inaccessible, or replaced attachments use the overview placeholder. */ }
    finally { if (fd !== null) closeSync(fd); }
  }
  return null;
}

export function readArchivedPromptImage(logDir, file, promptIndex, imageIndex) {
  if (!Number.isSafeInteger(promptIndex) || promptIndex < 0 || !Number.isSafeInteger(imageIndex) || imageIndex < 0) return null;
  const { sessionDir, timelinePath, manifest, project } = resolveV2SessionFile(logDir, file);
  let summary = null;
  try { summary = readSessionSummary(sessionDir, { manifest, timelineBytes: statSync(timelinePath).size }); }
  catch { /* Rebuild derived metadata from the validated archive. */ }
  let prompt = summary?.userPrompts[promptIndex];
  if (!summary || (prompt && !prompt.itemHash)) {
    summary = rebuildSessionSummary(sessionDir);
    prompt = summary.userPrompts[promptIndex];
  }
  const hash = prompt?.itemHash;
  if (!hash) return null;
  const item = readContentObjectSync(sessionDir, { algorithm: 'sha256', hash,
    path: `objects/${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash}.json` });
  if (projectPromptItemForSummary(item)?.fingerprint !== prompt.fingerprint) return null;
  const image = imageAt(projectUserPromptItem(item, { archivePreview: true }), imageIndex);
  if (image?.sourceType === 'file') return readScopedUpload(image.source, project);
  if (image?.sourceType !== 'data') return null;
  const match = INLINE_IMAGE.exec(image.source);
  if (!match) return null;
  const bytes = Buffer.from(match[2], 'base64');
  return bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES ? { type: match[1].toLowerCase(), bytes } : null;
}
