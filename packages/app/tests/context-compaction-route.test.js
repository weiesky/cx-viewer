import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const root = mkdtempSync(join(tmpdir(), 'cxv-compaction-route-'));
const a = join(root, 'a'), b = join(root, 'b'), home = join(root, 'codex');
for (const path of [a, b, home]) mkdirSync(path);
writeFileSync(join(home, 'config.toml'), '# global remains unchanged\n');
Object.assign(process.env, { CODEX_HOME: home, CXV_LOG_DIR: join(root, 'logs'), CXV_PROJECT_DIR: a,
  CXV_SDK_MODE: '1', CXV_CLI_MODE: '1', CXV_START_PORT: '21940', CXV_MAX_PORT: '21949' });
let sdk, server, port, views;
before(async () => {
  sdk = await import('../lib/sdk-manager.js'); server = await import('../server.js');
  views = [a, b].map(cwd => sdk.initSdkSession(cwd, 'same', {}));
  await server.startViewer(); port = server.getPort();
});
after(async () => {
  await sdk?.stopSession(); await server?.stopViewer();
  const interceptor = await import('../interceptor.js'); interceptor._stopProxyProfileWatchForTests(); await interceptor.closeLogV2Writes();
  rmSync(root, { recursive: true, force: true });
});
async function call(view, patch, headers = {}) {
  const response = await fetch(`http://127.0.0.1:${port}/api/context-compaction?instance=${view.instanceKey}`, {
    ...(patch ? { method: 'POST', body: JSON.stringify(patch) } : {}), headers: { 'Content-Type': 'application/json', ...headers } });
  return { status: response.status, data: await response.json() };
}
test('HTTP read/save/reset is workspace-scoped; stale, invalid and foreign-scope writes preserve the file', async () => {
  const { data: initial, status } = await call(views[0]); assert.equal(status, 200); assert.equal(initial.tokenLimit, null);
  const saved = await call(views[0], { ...initial, tokenLimit: 123000 }); assert.equal(saved.status, 200);
  assert.equal(saved.data.tokenLimit, 123000); assert.equal((await call(views[1])).data.tokenLimit, null);
  const bytes = readFileSync(saved.data.file, 'utf8');
  assert.equal((await call(views[0], { ...initial, tokenLimit: 456000 })).status, 409);
  assert.equal((await call(views[1], { ...saved.data, tokenLimit: 456000 })).status, 409);
  assert.equal((await call(views[0], { ...saved.data, tokenLimit: '123000' })).status, 400);
  assert.equal((await call({ instanceKey: 'missing' })).status, 404);
  assert.equal(readFileSync(saved.data.file, 'utf8'), bytes); assert.equal(existsSync(join(b, '.codex')), false);
  assert.equal((await call(views[0], { ...saved.data, tokenLimit: null })).status, 200);
  assert.equal((await call(views[0])).data.tokenLimit, null);
  assert.equal(readFileSync(join(home, 'config.toml'), 'utf8'), '# global remains unchanged\n');
  assert.equal(sdk.getSessionId(views[0]), null); assert.equal(sdk.getSessionId(views[1]), null);
});
test('cross-origin browser writes are refused', async () => {
  const { data } = await call(views[0]);
  assert.equal((await call(views[0], { ...data, tokenLimit: 50000 }, { Origin: 'https://hostile.invalid' })).status, 403);
  assert.equal((await call(views[0])).data.tokenLimit, null);
});
