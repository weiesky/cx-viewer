import { apiUrl } from './apiUrl.js';
import { findUserImageRefs } from '@cxv/core/userImageRefs';

// Resolve legacy upload markers only in ordinary prose after Markdown has
// identified links, images and code. Never splice the Markdown source itself.
export function showPromptUploads(root, className) {
  if (!root || !findUserImageRefs(root.textContent).length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const next = walker.nextNode();
    if (!node.parentElement.closest('a, pre, code')) {
      const refs = findUserImageRefs(node.data);
      let offset = 0;
      for (const ref of refs) {
        const img = document.createElement('img');
        img.className = className;
        img.alt = ref.path.split('/').pop();
        img.loading = 'lazy';
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.onerror = () => img.replaceWith(ref.raw);
        img.src = apiUrl(`/api/file-raw?path=${encodeURIComponent(ref.path)}`);
        node.before(node.data.slice(offset, ref.index), img);
        offset = ref.index + ref.raw.length;
      }
      if (offset) node.deleteData(0, offset);
    }
    node = next;
  }
}

export function isChatImagePath(path) {
  return /^(?:\/(?![\\/])|[a-z]:[\\/])/i.test(path) && /\.(?:png|jpe?g|gif|webp)$/i.test(path);
}

// Only expose the bytes from the authorized GET, never a cached image or a
// credential-bearing API URL in the rendered Markdown.
export async function readChatImageBlob(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  if (!/^image\/(png|jpeg|gif|webp)$/i.test(blob.type)) throw new Error('Unexpected image type');
  return blob;
}

// A streaming update replaces the Markdown DOM, not the image it references.
// Keep one authorized request per URL within this mounted block only.
export function syncChatImages(requests, root) {
  const needed = new Set();
  for (const img of root?.querySelectorAll('img[data-md-image]') ?? []) {
    const path = img.dataset.mdImage;
    if (!isChatImagePath(path)) continue;
    const src = apiUrl(`/api/file-raw?path=${encodeURIComponent(path)}&chatImage=1`);
    needed.add(src);
    let request = requests.get(src);
    if (!request) {
      const controller = new AbortController();
      const { signal } = controller;
      request = { controller };
      request.ready = fetch(src, { cache: 'no-store', signal }).then(readChatImageBlob).then(blob => {
        if (!signal.aborted) request.url = URL.createObjectURL(blob);
      });
      requests.set(src, request);
    }
    const fallback = () => {
      if (!request.controller.signal.aborted && img.isConnected) img.replaceWith(img.alt || path);
    };
    img.onerror = fallback;
    request.ready.then(() => {
      if (request.url && !request.controller.signal.aborted && img.isConnected) img.src = request.url;
    }, fallback);
  }
  for (const [src, request] of requests) {
    if (needed.has(src)) continue;
    request.controller.abort();
    if (request.url) URL.revokeObjectURL(request.url);
    requests.delete(src);
  }
}
