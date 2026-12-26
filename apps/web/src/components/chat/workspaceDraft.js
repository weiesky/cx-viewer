import { isSafeAttachmentPath } from '../../utils/fileDragDrop.js';
import { sdkWorkspaceScope } from '../../utils/sdkWorkspaceNavigation.js';
import { truncateQuote } from './selectionQuote.js';

// WorkspaceRoot remounts the whole app on navigation. Never look up the URL
// during teardown: it already belongs to the destination workspace.
const fallback = new Map();
const uploads = new Map();

export function draftKey({ resumeInstanceKey, isLocalLog }) {
  if (isLocalLog || !resumeInstanceKey) return null;
  // The first render can precede the asynchronous archive lookup.
  const [instance, picker, logfile, link] = JSON.parse(sdkWorkspaceScope(window.location.href, window.history?.state));
  return instance === resumeInstanceKey && !picker && !logfile && !link ? 'cxv.chatDraft.v1:' + instance : null;
}

export function snapshotInput(ta) {
  return { value: ta.value, start: ta.selectionStart, end: ta.selectionEnd, direction: ta.selectionDirection };
}

export function loadDraft(key) {
  if (!key) return;
  if (fallback.has(key)) return fallback.get(key);
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (!saved || typeof saved.input?.value !== 'string') return;
    const { value, start, end, direction } = saved.input;
    const position = index => Number.isInteger(index) ? Math.max(0, Math.min(value.length, index)) : value.length;
    const pendingImages = [];
    for (const item of Array.isArray(saved.pendingImages) ? saved.pendingImages : []) {
      if (pendingImages.length === 20) break;
      if (!isSafeAttachmentPath(item?.path) || pendingImages.some(img => img.path === item.path)) continue;
      pendingImages.push({ path: item.path, source: typeof item.source === 'string' ? item.source : 'chat', isDir: item.isDir === true });
    }
    const quotes = Array.isArray(saved.pendingQuotes) ? saved.pendingQuotes : [];
    return {
      input: { value, start: position(start), end: position(end), direction: direction === 'backward' ? 'backward' : 'forward' },
      pendingImages,
      pendingQuotes: quotes.filter(q => typeof q?.text === 'string' && q.text.trim()).slice(0, 20).map(q => ({ text: truncateQuote(q.text) })),
      thread: saved.thread,
    };
  } catch { return; }
}

export function saveDraft(key, { input = { value: '' }, pendingImages = [], pendingQuotes = [], thread }) {
  if (!key) return;
  const draft = input.value || pendingImages.length || pendingQuotes.length
    ? { input, pendingImages, pendingQuotes, thread } : null;
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
    fallback.delete(key);
  } catch {
    // Private browsing or exhausted quota: still survive in-page tab switches.
    if (draft) fallback.set(key, draft);
    else fallback.delete(key);
  }
}

// Only in-flight uploads outlive a mounted composer. Never retain a File,
// preview URL, socket or a deferred send across the workspace boundary.
export function parkUploads(key, items) {
  if (!key) return;
  for (const [id, entry] of uploads) if (entry.key === key) uploads.delete(id);
  for (const { id, name } of items) uploads.set(id, { key, id, name });
}

export function resumeUploads(key, onFinish) {
  const items = [];
  for (const entry of uploads.values()) {
    if (entry.key !== key) continue;
    entry.onFinish = onFinish;
    items.push({ id: entry.id, name: entry.name });
  }
  return items;
}

export function finishParkedUpload(id, path, source) {
  const entry = uploads.get(id);
  if (!entry) return;
  uploads.delete(id);
  if (entry.onFinish) return entry.onFinish(id, path, source);
  if (!isSafeAttachmentPath(path)) return;
  const draft = loadDraft(entry.key) || {};
  const images = draft.pendingImages || [];
  if (images.length < 20 && !images.some(item => item.path === path)) {
    saveDraft(entry.key, { ...draft, pendingImages: [...images, { path, source, isDir: false }] });
  }
}
