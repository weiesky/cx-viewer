// Actual built UI/HTTP/SSE with a task-owned native catalog fixture, no model turns.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { chromium, webkit } from '/tmp/cxv-b4-browser.4dNjIw/node_modules/playwright/index.mjs';
const root = mkdtempSync(join(tmpdir(), 'cxv-sdk-fast-gui-'));
const socket = createServer(); await new Promise(r => socket.listen(0, '127.0.0.1', r));
const port = socket.address().port; await new Promise(r => socket.close(r));
for (const k of Object.keys(process.env)) if (/^(CXV_|CODEX_|OTEL_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: root, CODEX_HOME: join(root, 'codex'), CXV_LOG_DIR: join(root, 'logs'), CXV_TEST: '1',
  CXV_PROXY_PROFILE_PATH: join(root, 'profiles.json'), CXV_PROJECT_DIR: join(root, 'initial'),
  CXV_WORKSPACE_MODE: '1', CXV_CLI_MODE: '1', CXV_SDK_MODE: '1', CXV_CAPTURE_ONLY: '1', CXV_NO_OPEN: '1',
  CXV_START_PORT: String(port), CXV_MAX_PORT: String(port) });
mkdirSync(process.env.CXV_PROJECT_DIR); mkdirSync(process.env.CODEX_HOME);
const catalog = [{ model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', description: 'Native-style UI fixture', isDefault: true,
  supportedReasoningEfforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'].map(reasoningEffort => ({ reasoningEffort })),
  defaultReasoningEffort: 'medium', serviceTiers: [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }] },
{ model: 'standard-model', displayName: 'Standard model', description: 'No Fast tier', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }], defaultReasoningEffort: 'medium' }];
const callsFile = join(root, 'calls.jsonl'), executable = join(root, 'codex.mjs');
writeFileSync(executable, `import {createInterface} from 'node:readline';import {appendFileSync} from 'node:fs';
const send=f=>console.log(JSON.stringify(f)),catalog=${JSON.stringify(catalog)};
createInterface({input:process.stdin}).on('line',line=>{const f=JSON.parse(line);if(!f.method||f.id==null)return;
appendFileSync(${JSON.stringify(callsFile)},JSON.stringify({method:f.method,params:f.params})+'\\n');
const result=f.method==='model/list'?{data:catalog,nextCursor:null}:f.method==='config/read'?{config:{model:'gpt-6.1-sol',model_reasoning_effort:'medium'}}:{};
send({id:f.id,result});});
`);
const server = await import('../../packages/app/server.js'), sdk = await import('../../packages/app/lib/sdk-manager.js');
const interceptor = await import('../../packages/app/interceptor.js'); interceptor.initForWorkspace(process.env.CXV_PROJECT_DIR);
(await import('../../packages/app/lib/preferences.js')).updatePreferences(p => ({ ...p, lang: 'zh' }));
const options = { codexPath: executable, onEntry: server.pushSdkEntry, onStreamingStatus: server.setSdkStreamingState,
  onStreamProgress: server.sendSdkStreamProgress, broadcastWs: server.broadcastWsMessage };
sdk.setSdkLaunchConfig(options); const sibling = sdk.initSdkSession(process.env.CXV_PROJECT_DIR, 'initial', options);
server.setWorkspaceLaunched(true); await server.startViewer();
const out = new URL('../evidence/SDK-fast-2026-11-24/', import.meta.url); mkdirSync(out, { recursive: true });
const results = []; let browser;
try {
 for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) for (const mode of ['desktop', 'pad']) {
  const cwd = join(root, engine + '-' + mode); mkdirSync(cwd); const view = sdk.launchSdkSession(cwd, engine + '-' + mode);
  browser = await type.launch({ headless: true }); const page = await browser.newPage({ locale: 'zh-CN',
    viewport: mode === 'pad' ? { width: 1024, height: 768 } : { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route(/https:\/\/(ipinfo\.io|ipwho\.is|ipapi\.co)/, r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { country: 'SG', country_code: 'SG' } }));
  const url = `http://127.0.0.1:${port}/?instance=${view.instanceKey}${mode === 'pad' ? '&ipad=1' : ''}`;
  const chip = page.getByRole('button', { name: '选择模型', exact: true });
  const dialog = page.getByRole('dialog', { name: '选择模型' });
  const button = dialog.getByRole('button', { name: '快速模式', exact: true });
  const snapshot = async () => (await fetch(`http://127.0.0.1:${port}/api/sdk-models?instance=${view.instanceKey}`)).json();
  const shot = async name => { await page.mouse.move(10, 10); await page.waitForTimeout(250); await page.locator('[class*="modelPopover_"]').screenshot({ path: join(out.pathname, `${engine}-${mode}-${name}.png`), animations: 'disabled' }); };
  await page.goto(url); await chip.waitFor(); await chip.click(); await button.waitFor();
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  const offColor = await button.evaluate(el => getComputedStyle(el).color);
  await shot('standard');
  await button.click(); await page.waitForFunction(() => document.querySelector('[aria-label="快速模式"][aria-pressed="true"]'));
  await page.waitForFunction(() => !document.querySelector('button[aria-label="快速模式"]')?.disabled);
  await page.waitForTimeout(250);
  assert.equal((await snapshot()).serviceTier, 'priority');
  const onColor = await button.evaluate(el => getComputedStyle(el).color); assert.notEqual(onColor, offColor);
  await shot('fast');
  const bounds = await dialog.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width);
  const slider = dialog.getByRole('slider'); await slider.focus(); await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('[role="dialog"][aria-label="选择模型"] [role="slider"]')?.getAttribute('aria-valuenow') === '3');
  for (let n = 0; n < 100 && (await snapshot()).reasoningEffort !== 'high'; n++) await page.waitForTimeout(20);
  assert.equal((await snapshot()).reasoningEffort, 'high'); assert.equal((await snapshot()).serviceTier, 'priority');
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
  await page.reload(); await chip.waitFor(); await chip.click(); await button.waitFor();
  assert.equal(await button.getAttribute('aria-pressed'), 'true');
  await button.click(); await page.waitForFunction(() => document.querySelector('[aria-label="快速模式"][aria-pressed="false"]'));
  assert.equal((await snapshot()).serviceTier, 'default');
  await dialog.locator('.ant-select-selector').click(); await page.getByText('Standard model', { exact: true }).last().click();
  await button.waitFor({ state: 'hidden' }); assert.equal((await snapshot()).model, 'standard-model');
  await shot('unsupported');
  assert.notEqual((await sdk.listSdkModels(sibling)).serviceTier, 'priority');
  assert.deepEqual(errors, []);
  results.push({ engine, version: browser.version(), mode, emulated: mode === 'pad', nativeScreenshotLayout: true,
    fullPopoverRestyled: true, fastToggle: true, offColor, onColor, bounds, keyboardEffortKeepsFast: true,
    reloadKeepsSelection: true, unsupportedHidden: true, siblingIsolated: true, pageErrors: errors });
  await browser.close(); browser = null;
 }
 const calls = readFileSync(callsFile, 'utf8').trim().split('\n').map(JSON.parse);
 assert.ok(calls.every(c => !['thread/start', 'turn/start'].includes(c.method)));
 writeFileSync(join(out.pathname, 'result.json'), JSON.stringify({ root, port, modelTurns: 0, results }, null, 2) + '\n');
 console.log(JSON.stringify({ root, port, modelTurns: 0, results }));
} catch (error) {
 if (browser) { const page = browser.contexts()[0]?.pages()[0]; if (page) { console.error((await page.locator('body').innerText()).slice(-1600)); await page.screenshot({ path: join(out.pathname, 'failure.png') }); } }
 throw error;
} finally { await browser?.close(); await sdk.stopSession(); await server.stopViewer(); interceptor._stopProxyProfileWatchForTests(); await interceptor.closeLogV2Writes(); }
