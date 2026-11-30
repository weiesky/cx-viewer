// Actual Codex/SDK + loopback Responses. Copies model metadata only, no auth or global config.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
const codexPath = process.argv[2] || '/Users/sky/.npm-global/bin/codex';
const cache = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json');
const root = mkdtempSync(join(tmpdir(), 'cxv-sdk-fast-native-'));
mkdirSync(join(root, 'codex'));
if (existsSync(cache)) copyFileSync(cache, join(root, 'codex/models_cache.json'));
for (const key of Object.keys(process.env)) if (/^(CXV_|CODEX_|OTEL_)/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: root, CODEX_HOME: join(root, 'codex'), CXV_LOG_DIR: join(root, 'logs'),
  CXV_PROXY_PROFILE_PATH: join(root, 'profiles.json'), CXV_TEST: '1', OPENAI_API_KEY: 'fixture-only',
  HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1' });
delete process.env.OPENAI_BASE_URL;
const { prepareChatCompletionsRequest, adaptChatCompletionsResponse } = await import('../../packages/app/lib/codex-chat-adapter.js');
const { decodeProxyJsonBody } = await import('../../packages/app/lib/proxy-profile.js');
const sdk = await import('../../packages/app/lib/sdk-manager.js');
const requests = [];
const server = createServer(async (req, res) => {
 try {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = decodeProxyJsonBody(Buffer.concat(chunks), req.headers); requests.push(body);
  const context = prepareChatCompletionsRequest('http://fixture.invalid/v1/responses', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: body.model, stream: true, input: 'fixture' }) },
  { id: 'fixture', name: 'fixture', baseURL: 'http://fixture.invalid', apiKey: 'fixture', activeModel: body.model, wireApi: 'chat-completions' }).context;
  const source = 'data: ' + JSON.stringify({ id: 'fast-fixture', model: body.model,
    choices: [{ index: 0, delta: { content: 'FAST CONFIG VERIFIED' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n';
  const adapted = await adaptChatCompletionsResponse(new Response(source, { headers: { 'content-type': 'text/event-stream' } }), context);
  res.writeHead(200, { 'content-type': 'text/event-stream' }); for await (const c of adapted.body) res.write(c); res.end();
 } catch (error) { res.writeHead(500); res.end(error.message); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const args = ['--model', 'gpt-6.1-sol', '--sandbox', 'read-only', '--skip-git-repo-check',
  '-c', 'model_provider="fixture"', '-c', 'model_providers.fixture.name="Local fixture"',
  '-c', `model_providers.fixture.base_url=${JSON.stringify('http://127.0.0.1:' + server.address().port + '/v1')}`,
  '-c', 'model_providers.fixture.wire_api="responses"', '-c', 'model_providers.fixture.requires_openai_auth=false',
  '-c', 'model_providers.fixture.request_max_retries=0', '-c', 'model_providers.fixture.stream_max_retries=0',
  '-c', 'features.shell_tool=false', '-c', 'features.unified_exec=false', '-c', 'features.multi_agent=false', '-c', 'web_search="disabled"'];
const results = [];
try {
 for (const transport of ['appserver', 'exec']) {
  const cwd = join(root, transport); mkdirSync(cwd); const entries = [];
  const view = sdk.initSdkSession(cwd, transport, { codexPath, transport, codexArgs: args, onEntry: e => entries.push(e) });
  try {
   let catalog = await sdk.listSdkModels(view);
   const model = catalog.models.find(m => m.model === 'gpt-6.1-sol');
   const fast = model?.serviceTiers.find(t => t.name === 'Fast');
   assert.ok(fast, 'the actual native catalog advertises Fast');
   await sdk.setSdkModel({ model: model.model, serviceTier: fast.id, revision: catalog.revision }, view);
   let count = requests.length;
   await sdk.sendUserMessage('Fast local fixture', view);
   assert.equal(requests.length, count + 1);
   assert.equal(requests.at(-1).service_tier, fast.id);
   assert.ok(entries.at(-1).response?.status === 200, JSON.stringify(entries.at(-1)?.response));
   const thread = sdk.getSessionId(view); assert.ok(thread);
   catalog = await sdk.listSdkModels(view);
   await sdk.setSdkModel({ model: model.model, serviceTier: null, revision: catalog.revision }, view);
   count = requests.length;
   await sdk.sendUserMessage('Standard local fixture', view);
   assert.equal(requests.length, count + 1);
   assert.ok([undefined, null, 'default'].includes(requests.at(-1).service_tier), 'standard mode does not inherit Fast: ' + JSON.stringify(requests.at(-1).service_tier));
   assert.equal(sdk.getSessionId(view), thread);
   assert.ok(JSON.stringify(entries.at(-1).body.input).includes('Fast local fixture'));
   results.push({ transport, model: model.model, tier: fast, wireFast: fast.id,
     wireOff: requests.at(-1).service_tier ?? null, sameThread: true, preservedHistory: true, requests: 2 });
  } finally { await sdk.stopSession(); }
 }
} finally {
 server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
 const interceptor = await import('../../packages/app/interceptor.js'); interceptor._stopProxyProfileWatchForTests(); await interceptor.closeLogV2Writes();
}
const result = { root, version: execFileSync(codexPath, ['--version'], { encoding: 'utf8' }).trim(),
  actualNativeCodex: true, externalModel: false, copiedAuth: false, globalConfigChanged: false, results };
writeFileSync(new URL('../SDK-fast-native-2026-11-24.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
