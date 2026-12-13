// Actual Codex/SDK + loopback Responses. Copies model metadata only, no auth or global config.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
const automatic = process.argv.includes('--automatic');
const codexPath = process.argv.slice(2).find(arg => arg !== '--automatic') || '/Users/sky/.npm-global/bin/codex';
const cache = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json');
const root = mkdtempSync(join(tmpdir(), 'cxv-sdk-compact-native-'));
mkdirSync(join(root, 'codex'));
if (existsSync(cache)) copyFileSync(cache, join(root, 'codex/models_cache.json'));
for (const key of Object.keys(process.env)) if (/^(CXV_|CODEX_|OTEL_)/.test(key)) delete process.env[key];
Object.assign(process.env, { CODEX_HOME: join(root, 'codex'), CXV_LOG_DIR: join(root, 'logs'),
  CXV_PROXY_PROFILE_PATH: join(root, 'profiles.json'), CXV_TEST: '1', OPENAI_API_KEY: 'fixture-only',
  HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1' });
delete process.env.OPENAI_BASE_URL;
const { prepareChatCompletionsRequest, adaptChatCompletionsResponse } = await import('../../packages/app/lib/codex-chat-adapter.js');
const { decodeProxyJsonBody } = await import('../../packages/app/lib/proxy-profile.js');
const sdk = await import('../../packages/app/lib/sdk-manager.js');
const { createCodexAppServerClient } = await import('../../packages/app/lib/codex-appserver-client.js');
const requests = [];
let holdNext = false, holdStarted, scenarioStart = 0;
const server = createServer(async (req, res) => {
 try {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = decodeProxyJsonBody(Buffer.concat(chunks), req.headers); requests.push(body);
  if (holdNext) { holdNext = false; holdStarted(); await new Promise(resolve => res.once('close', resolve)); return; }
  const context = prepareChatCompletionsRequest('http://fixture.invalid/v1/responses', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: body.model, stream: true, input: 'fixture' }) },
  { id: 'fixture', name: 'fixture', baseURL: 'http://fixture.invalid', apiKey: 'fixture', activeModel: body.model, wireApi: 'chat-completions' }).context;
  const promptTokens = requests.length === scenarioStart + 1 ? 25000 : 1000;
  const source = 'data: ' + JSON.stringify({ id: 'fast-fixture', model: body.model,
    ...(automatic ? { usage: { prompt_tokens: promptTokens, completion_tokens: 12, total_tokens: promptTokens + 12 } } : {}),
    choices: [{ index: 0, delta: { content: 'LOCAL COMPACTION SUMMARY ' + requests.length }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n';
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
const transports = ['appserver', 'exec'];
const scenarios = transports.flatMap(transport => (automatic ? [20000, 50000] : [50000])
  .map(tokenLimit => ({ transport, tokenLimit })));
try {
 for (const { transport, tokenLimit } of scenarios) {
  scenarioStart = requests.length;
  const cwd = join(root, transport + '-' + tokenLimit); mkdirSync(cwd); const entries = [], frames = [];
  const threshold = ['-c', 'model_auto_compact_token_limit=' + tokenLimit, '-c', 'model_auto_compact_token_limit_scope="total"'];
  const view = sdk.initSdkSession(cwd, transport, { codexPath, transport,
    codexArgs: [...args, ...threshold],
    onEntry: e => entries.push(e), broadcastWs: f => frames.push(f) });
  try {
   const controlArgs = args.flatMap((value, index) => value === '-c' ? ['-c', args[index + 1]] : []);
   const control = createCodexAppServerClient({ codexPath, cwd,
     args: [...controlArgs, ...threshold] });
   let nativeConfig;
   try {
     await control.request('initialize', { clientInfo: { name: 'cxv_compact_validation', version: '1.0.0' }, capabilities: { experimentalApi: true } });
     control.notify('initialized'); nativeConfig = (await control.request('config/read', { cwd, includeLayers: false })).config;
     assert.equal(nativeConfig.model_auto_compact_token_limit, tokenLimit);
     assert.equal(nativeConfig.model_auto_compact_token_limit_scope, 'total');
   } finally { await control.stop(); }
   let count = requests.length;
   await sdk.sendUserMessage('Remember compact fixture marker ALPHA-42 for the next question.', view);
   assert.equal(entries.at(-1).response.status, 200, JSON.stringify(entries.at(-1).response));
   const thread = sdk.getSessionId(view); assert.ok(thread);
   if (automatic) {
     // Both scenarios report the same initial usage. Only the lower threshold
     // should add a native compaction request before the second reply.
     const expectCompaction = 25012 >= tokenLimit;
     await sdk.sendUserMessage('What was the fixture marker?', view);
     assert.equal(sdk.getSessionId(view), thread);
     assert.equal(entries.at(-1).response.status, 200);
     const notice = frames.filter(f => f.type === 'sdk-compact');
     assert.ok(notice.every(frame => frame.sessionId === thread));
     assert.equal(requests.length - count, expectCompaction ? 3 : 2);
     if (transport === 'appserver') assert.equal(notice.length, expectCompaction ? 1 : 0);
     const finalInputHasSummary = expectCompaction
       && JSON.stringify(requests.at(-1)).includes('LOCAL COMPACTION SUMMARY ' + (count + 2));
     assert.equal(finalInputHasSummary, expectCompaction);
     results.push({ transport, tokenLimit, requests: requests.length - count, noticeCount: notice.length,
       sameThread: true, finalInputHasSummary });
     continue;
   }
   assert.equal(requests.length, count + 1);
   count = requests.length;
   await sdk.sendUserMessage('/compact', view);
   assert.equal(sdk.getSessionId(view), thread);
   const notice = frames.filter(f => f.type === 'sdk-compact');
   assert.equal(notice.length, 1, JSON.stringify({ frames, lastEntry: entries.at(-1) }));
   assert.equal(notice[0].sessionId, thread);
   assert.equal(entries.at(-1).response.status, 200, JSON.stringify(entries.at(-1).response));
   assert.equal(requests.length, count + 1);
   const compactRequest = requests.at(-1);
   assert.ok(JSON.stringify(compactRequest).includes('ALPHA-42'));
   count = requests.length;
   await sdk.sendUserMessage('Continue after the native compaction.', view);
   assert.equal(sdk.getSessionId(view), thread);
   assert.equal(requests.length, count + 1);
   assert.equal(entries.at(-1).response.status, 200);
   assert.ok(JSON.stringify(requests.at(-1)).includes('LOCAL COMPACTION SUMMARY'));
   assert.ok(JSON.stringify(entries.at(-1).body.input).includes('ALPHA-42'));
   assert.equal(JSON.stringify(entries).includes('"content":"/compact"'), false);
   holdNext = true; const reached = new Promise(resolve => { holdStarted = resolve; });
   const stopping = sdk.sendUserMessage('/compact', view);
   let waitTimer;
   await Promise.race([reached, new Promise((_, reject) => { waitTimer = setTimeout(() => reject(new Error('native compact did not reach held model')), 15000); })]).finally(() => clearTimeout(waitTimer));
   sdk.interruptTurn(view); await stopping;
   assert.equal(sdk.getSdkSessionInfo(view).busy, false); assert.equal(sdk.getSessionId(view), thread);
   assert.equal(frames.filter(f => f.type === 'sdk-compact').length, 1, 'interrupted compact never reports success');
   assert.equal(frames.filter(f => f.type === 'sdk-error').length, 0, 'intentional native Stop is not a failure alert');
   await sdk.sendUserMessage('Continue after interrupted compaction.', view);
   assert.equal(sdk.getSessionId(view), thread); assert.equal(entries.at(-1).response.status, 200);
   results.push({ transport, sameThread: true, nativeControlCompacted: true, historyPreserved: true,
     subsequentInputContainsNativeSummary: true, requests: 5, noticeCount: 1, nativeStopVerified: true, continuationAfterStop: true,
     nativeConfig: { tokenLimit: nativeConfig.model_auto_compact_token_limit, scope: nativeConfig.model_auto_compact_token_limit_scope },
     contextAfter: sdk.getSdkContextUsageSnapshot(view) });
  } finally { await sdk.stopSession(); }
 }
} finally {
 server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
 const interceptor = await import('../../packages/app/interceptor.js'); interceptor._stopProxyProfileWatchForTests(); await interceptor.closeLogV2Writes();
}
const result = { root, version: execFileSync(codexPath, ['--version'], { encoding: 'utf8' }).trim(),
  actualNativeCodex: true, externalModel: false, copiedAuth: false, globalConfigChanged: false, results };
if (!automatic) writeFileSync(new URL('../native-compact-execution-2026-11-30.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
