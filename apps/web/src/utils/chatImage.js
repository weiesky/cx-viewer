import { apiUrl } from './apiUrl.js';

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
