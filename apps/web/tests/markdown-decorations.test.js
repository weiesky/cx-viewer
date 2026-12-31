import test from 'node:test';
import assert from 'node:assert/strict';
import { Marked } from 'marked';
import { renderMdLink, renderMdImage } from '../src/utils/markdownLinkRenderer.js';
import { readChatImageBlob, showPromptUploads, syncChatImages } from '../src/utils/chatImage.js';
import { renderMdCodespan } from '../src/utils/markdownCodeSpanRenderer.js';
const marked = new Marked({renderer:{link:renderMdLink,image:renderMdImage,codespan:renderMdCodespan}});
test('actual renderers preserve link text, safe attributes, external navigation and inert path candidates',()=>{
  const html=marked.parse('[**External**](https://example.test) [Local](docs/a.md#L2) [File](file:///tmp/my%20file.md) `src/a.js:12-14` `npm run build`');
  assert.match(html, /target="_blank" rel="noopener noreferrer"><strong>External/);
  assert.match(html,/data-md-file="docs\/a.md"/); assert.match(html,/<a role="link" tabindex="0" data-md-file="\/tmp\/my file.md">File<\/a>/);
  assert.match(html,/<code data-md-path-candidate="src\/a.js" data-md-file-line="12">src\/a.js:12-14<\/code>/);
  assert.match(html,/<code>npm run build<\/code>/); assert.ok(!html.includes('data-md-file-verified'));
});

test('assistant Markdown defers absolute local images to the scoped preview endpoint', () => {
  const text = '![修复前](/private/tmp/demo/before.png)\n\n![修复后](file:///tmp/after%20(2).png "result")';
  const html = marked.parse(text, { chatImages: true });
  assert.match(html, /data-md-image="\/private\/tmp\/demo\/before.png" alt="修复前"/);
  assert.match(html, /data-md-image="\/tmp\/after \(2\).png" alt="修复后" title="result"/);
  assert.doesNotMatch(html, /\ssrc=|file-raw|token=/);
  assert.match(marked.parse(text), /src="\/private\/tmp\/demo\/before.png"/);
  const other = '![a](https://site.test/a.png) ![b](//site.test/b.png) ![c](docs/c.png) ![d](/tmp/d.svg) `![e](/tmp/e.jpg)`';
  assert.equal(marked.parse(other, { chatImages: true }), marked.parse(other));
  const escaped = marked.parse('![preview](/tmp/%22%20onload=%22x.png)', { chatImages: true });
  assert.doesNotMatch(escaped, /" onload="/);
  assert.match(escaped, /&quot;/);
});

test('prompt uploads preserve code and links while resolving prose images in the current workspace', t => {
  const path = '/tmp/cx-viewer-uploads/demo.png';
  const inserted = [];
  const text = (tag, data) => ({
    data, parentElement: { closest: selector => selector.split(', ').includes(tag) },
    before: (...parts) => inserted.push(...parts),
    deleteData(start, length) { this.data = this.data.slice(length); },
  });
  const prose = text('p', `前 "${path}" 中 [Image: source: ${path}] 后`);
  const nodes = [text('code', path), text('pre', path), text('a', path), prose];
  globalThis.window = { location: new URL('http://localhost/?instance=a') };
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.document = {
    createTreeWalker: () => ({ nextNode: () => nodes.shift() }),
    createElement: () => ({ setAttribute(name, value) { this[name] = value; }, replaceWith(value) { this.fallback = value; } }),
  };
  t.after(() => { delete globalThis.document; delete globalThis.NodeFilter; delete globalThis.window; });
  showPromptUploads({ textContent: prose.data }, 'thumb');
  assert.deepEqual([inserted.length, inserted[0], inserted[2], prose.data], [4, '前 ', ' 中 ', ' 后']);
  const img = inserted[1];
  const url = new URL(img.src, window.location.href);
  assert.equal(url.pathname, '/api/file-raw');
  assert.deepEqual(Object.fromEntries(url.searchParams), { path, instance: 'a' });
  assert.equal(img.tabIndex, 0);
  assert.equal(img.role, 'button');
  img.onerror();
  assert.equal(img.fallback, `"${path}"`);
});

test('chat previews reject SPA fallback HTML and failed responses', async () => {
  await assert.rejects(readChatImageBlob(new Response('<html>', { headers: { 'Content-Type': 'text/html' } })));
  await assert.rejects(readChatImageBlob(new Response('', { status: 404 })));
  const image = await readChatImageBlob(new Response('png', { headers: { 'Content-Type': 'image/png' } }));
  assert.equal(image.type, 'image/png');
});

test('inline image proxy reuses a streaming request only within its workspace and releases it on removal', async t => {
  const path = '/private/tmp/截图 (2).png';
  const requests = new Map(), revoked = [];
  const image = () => ({ dataset: { mdImage: path }, isConnected: true, alt: '截图', replaceWith(text) { this.fallback = text; } });
  const first = image(), next = image(), other = image();
  const render = img => syncChatImages(requests, { querySelectorAll: () => [img] });
  const get = t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url, window.location.href).searchParams;
    if (params.get('instance') !== 'a') return new Response('', { status: 404 });
    return new Response('png', { headers: { 'Content-Type': 'image/png' } });
  });
  t.mock.method(URL, 'createObjectURL', () => 'blob:preview');
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  globalThis.window = { location: new URL('http://localhost/?instance=a'), __CXV_BASE_PATH__: '/viewer/' };
  t.after(() => { delete globalThis.window; });
  render(first);
  first.isConnected = false;
  render(next);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get.mock.calls.length, 1);
  const [url, options] = get.mock.calls[0].arguments;
  const parsed = new URL(url, window.location.href);
  assert.equal(parsed.pathname, '/viewer/api/file-raw');
  assert.deepEqual(Object.fromEntries(parsed.searchParams), { path, chatImage: '1', instance: 'a' });
  assert.equal(options.cache, 'no-store');
  assert.equal(first.src, undefined);
  assert.equal(next.src, 'blob:preview');
  window.location.search = '?instance=b';
  render(other);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(other.src, undefined);
  assert.equal(other.fallback, '截图');
  assert.deepEqual(revoked, ['blob:preview']);
  syncChatImages(requests, null);
  assert.equal(requests.size, 0);
});
