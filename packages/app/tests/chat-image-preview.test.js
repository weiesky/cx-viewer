import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'cxv-chat-image-'));
const a = join(root, 'a', 'same'), b = join(root, 'b', 'same');
for (const dir of [a, b]) mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: root, CODEX_HOME: join(root, 'codex'), CXV_LOG_DIR: join(root, 'logs'),
  CXV_PROJECT_DIR: a, CXV_TEST: '1', CXV_SDK_MODE: '1', CXV_WORKSPACE_MODE: '1', CXV_CLI_MODE: '1',
  CXV_START_PORT: '23560', CXV_MAX_PORT: '23569' });
const sdk = await import('../lib/sdk-manager.js'), server = await import('../server.js');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5kAAAAASUVORK5CYII=', 'base64');
const first = sdk.initSdkSession(a, 'same'), second = sdk.initSdkSession(b, 'same');
const assistant = text => ({ role: 'assistant', content: [{ type: 'text', text }] });
const resume = messages => sdk.resumeSdkSession(first, () => ({ threadId: 'preview', messages }));
const image = (name, bytes = png) => {
  const file = join(root, name);
  writeFileSync(file, bytes);
  return file;
};
const request = (path, { instance = first.instanceKey, method = 'GET', params = {}, endpoint = 'file-raw', headers } = {}) =>
  fetch(`http://127.0.0.1:${server.getPort()}/api/${endpoint}?` +
    new URLSearchParams({ path, instance, chatImage: '1', ...params }), { method, headers });

test.before(() => server.startViewer());
test.after(async () => {
  await sdk.stopSession();
  await server.stopViewer();
  rmSync(root, { recursive: true, force: true });
});

test('only the current conversation can preview its exact temporary Markdown image', async () => {
  const file = realpathSync(image('截图 one.png'));
  const link = '![preview](' + encodeURI(file) + ')';
  await resume([assistant(link)]);
  const head = await request(file, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'image/png');
  assert.equal(Number(head.headers.get('content-length')), png.length);
  assert.equal(await head.text(), '');
  const get = await request(file);
  assert.equal(get.status, 200);
  assert.match(get.headers.get('cache-control'), /no-store/);
  assert.equal(get.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await get.arrayBuffer()), png);
  assert.equal((await request(file, { instance: second.instanceKey })).ok, false);
  assert.equal((await request(file, { headers: { 'sec-fetch-site': 'cross-site' } })).ok, false);
  for (const endpoint of ['download-file', 'file-content', 'archive-raw']) {
    assert.equal((await request(file, { endpoint })).ok, false);
  }
  assert.equal((await request(file, { params: { chatImage: '0' } })).status, 400);
  await resume([{ role: 'user', content: link }, { role: 'user', content: [{ type: 'tool_result', content: link }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: link }] }, assistant(link.replace('.png', '.png.bak'))]);
  assert.equal((await request(file)).ok, false, 'changing sessions also revokes the previous link');
  assert.equal((await request(file, { method: 'HEAD' })).ok, false);
});

test('image preview rejects unlinked siblings, disguised content, excessive size and path aliases', async () => {
  const visible = image('visible.png'), sibling = image('other.png');
  const large = image('large.png');
  truncateSync(large, 10 * 1024 * 1024 + 1);
  const denied = [image(join('b', 'same', 'private.png')), image('text.png', '<html>'), image('script.svg', '<svg/>'), image('data.txt'),
    image('mismatch.jpg'), large, join(root, 'missing.png'), root + sep + 'a' + sep + '..' + sep + 'other.png'];
  if (process.platform !== 'win32') {
    const alias = join(root, 'alias.png'), hard = join(root, 'hard.png'), folder = join(root, 'alias');
    symlinkSync(sibling, alias);
    linkSync(image('linked.png'), hard);
    symlinkSync(root, folder);
    denied.push(alias, hard, join(folder, 'other.png'));
  }
  await resume([assistant([visible, ...denied].map(file => '[view](' + file + ')').join(' '))]);
  for (const path of [sibling, ...denied]) {
    for (const method of ['HEAD', 'GET']) assert.equal((await request(path, { method })).ok, false, path);
  }
  assert.equal((await request(visible)).status, 200);
  assert.equal((await request(image(join('a', 'same', 'project.png')))).status, 200);
});

test('temporary links handle local file URIs, spaces and parentheses without matching a different file', async () => {
  const file = image('check (2).png'), other = image('check.png');
  await resume([assistant('[capture](' + encodeURI(file) + ')')]);
  assert.equal((await request(file)).status, 200);
  await resume([assistant('[capture](<file://' + file + '> "result")')]);
  assert.equal((await request(file)).status, 200);
  assert.equal((await request(other)).ok, false);
  rmSync(file);
  assert.equal((await request(file)).status, 404, 'a previous successful preview is never reused');
});
