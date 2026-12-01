// Owned native-memory filesystem + existing HTTP API, no model or user data.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
const appRoot = process.env.CXV_B14_APP_ROOT ? pathToFileURL(process.env.CXV_B14_APP_ROOT + '/') : new URL('../../packages/app/', import.meta.url);
const installed = !!process.env.CXV_B14_APP_ROOT;
const root = mkdtempSync(join(tmpdir(), 'cxv-b14-memory-'));
const cwd = join(root, 'project'), codex = join(root, 'codex'), memories = join(codex, 'memories');
mkdirSync(cwd); mkdirSync(join(memories, 'rollout_summaries'), { recursive: true });
const native = join(root, 'codex.mjs'); writeFileSync(native, "console.log('memories stable true');\n");
writeFileSync(join(memories, 'MEMORY.md'), '# Owned memory\n');
writeFileSync(join(memories, 'raw_memories.md'), 'never expose this internal source');
writeFileSync(join(memories, 'rollout_summaries', 'sample.md'), '# Owned summary\n');
for (const key of Object.keys(process.env)) if (/^(CXV_|CODEX_|OTEL_)/.test(key)) delete process.env[key];
const socket = createServer(); await new Promise(r => socket.listen(0, '127.0.0.1', r));
const port = socket.address().port; await new Promise(r => socket.close(r));
Object.assign(process.env, { HOME: root, CODEX_HOME: codex, CXV_PROJECT_DIR: cwd, CXV_CODEX_BIN: native,
  CXV_LOG_DIR: join(root, 'logs'), CXV_PROXY_PROFILE_PATH: join(root, 'profiles.json'),
  CXV_TEST: '1', CXV_CAPTURE_ONLY: '1', CXV_CLI_MODE: '1', CXV_START_PORT: String(port), CXV_MAX_PORT: String(port) });
const server = await import(new URL('server.js', appRoot));
const memory = await import(new URL('lib/codex-memory.js', appRoot));
const interceptor = await import(new URL('interceptor.js', appRoot)); interceptor.initForWorkspace(cwd);
await server.startViewer();
try {
  const base = `http://127.0.0.1:${port}`, get = async query => { const r = await fetch(base + '/api/codex-memories' + query); return { status: r.status, body: await r.json() }; };
  const overview = await get(''); assert.equal(overview.status, 200); assert.equal(overview.body.content, '# Owned memory\n');
  const nested = await get('?file=rollout_summaries%2Fsample.md'); assert.equal(nested.status, 200); assert.equal(nested.body.content, '# Owned summary\n');
  assert.equal((await get('?file=raw_memories.md')).status, 400);
  assert.equal((await fetch(base + '/api/codex-memories', { headers: { Origin: 'https://hostile.invalid' } })).status, 403);
  assert.deepEqual(memory.listCodexMemoryDirectory().entries.map(e => e.name), ['rollout_summaries', 'MEMORY.md']);
  assert.equal(readFileSync(join(memories, 'raw_memories.md'), 'utf8'), 'never expose this internal source');
  const result = { root, port, appRoot: appRoot.pathname, existingNativeOverviewAndDetail: true, filteredDirectoryMetadata: true,
    rawMemoryRejected: true, hostileOriginRejected: true, filesUnchanged: true, externalModelRequests: 0, browserEntryEnabled: false };
  writeFileSync(`/tmp/cxv-b14-e1-native${installed ? '-installed' : ''}.json`, JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result));
} finally { await server.stopViewer(); interceptor._stopProxyProfileWatchForTests(); await interceptor.closeLogV2Writes(); }
process.exit(0);
