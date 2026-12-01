// Isolated production server/SDK/built UI. Controlled native protocol, no external model requests.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, networkInterfaces } from 'node:os';
import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const { chromium, webkit } = await import(process.env.CXV_PLAYWRIGHT_MODULE || 'playwright');
const phase = process.argv[2] || 'composer';
const compactTransport = process.env.CXV_COMPACT_TRANSPORT || 'exec';
const compactModes = process.env.CXV_COMPACT_MODES?.split(',') || ['desktop', 'phone'];
const appRoot = process.env.CXV_B13_APP_ROOT ? pathToFileURL(process.env.CXV_B13_APP_ROOT + '/') : new URL('../../packages/app/', import.meta.url);
const evidenceSuffix = process.env.CXV_B13_EVIDENCE_SUFFIX || '';
const gitModes = process.env.CXV_B13_GIT_MODES?.split(',') || ['desktop', 'narrow'];
const agentModes = process.env.CXV_B17_MODES?.split(',') || ['desktop', 'pad', 'phone'];
const agentEngines = process.env.CXV_B17_ENGINES?.split(',') || ['chromium', 'webkit'];
const agentBefore = process.env.CXV_B17_BEFORE === '1';
const agentTrace = process.env.CXV_B17_TRACE === '1';
const agentRefreshes = Number(process.env.CXV_B17_REFRESH_STRESS || 0);
// WebKit reports a caught deferred fetch as a pageerror while the old document
// is leaving. Keep this narrow: active pages, other origins and other APIs fail.
function isLeavingWebKitRead(error, engine, origin, lifecycle) {
  if (engine !== 'webkit' || lifecycle?.event !== 'beforeunload') return false;
  const match = error.stack?.match(/^Fetch API cannot load (\S+) due to access control checks\./);
  if (!match) return false;
  try {
    const url = new URL(match[1]);
    return url.origin === origin && new URL(lifecycle.href).origin === origin
      && /^\/api\/(?:log-v2\/(?:snapshot|objects|page)|scheduled-tasks)$/.test(url.pathname);
  } catch { return false; }
}
if (phase === 'agents') {
  const origin = 'http://127.0.0.1:12345';
  const error = { stack: `Fetch API cannot load ${origin}/api/log-v2/objects due to access control checks.` };
  const leaving = { event: 'beforeunload', href: origin };
  assert.equal(isLeavingWebKitRead(error, 'webkit', origin, leaving), true);
  assert.equal(isLeavingWebKitRead(error, 'webkit', origin, { ...leaving, event: 'pageshow' }), false);
  assert.equal(isLeavingWebKitRead(error, 'chromium', origin, leaving), false);
  assert.equal(isLeavingWebKitRead(error, 'webkit', 'http://other.invalid', leaving), false);
  assert.equal(isLeavingWebKitRead({ stack: error.stack.replace('/objects', '/delete-file') }, 'webkit', origin, leaving), false);
}
const scheduleModes = process.env.CXV_B15_MODES?.split(',') || ['desktop', 'pad', 'phone'];
const root = mkdtempSync(join(tmpdir(), 'cxv-b13-ui-'));
const socket = createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
for (const key of Object.keys(process.env)) if (/^(CXV_|CODEX_|OTEL_)/.test(key)) delete process.env[key];
Object.assign(process.env, { HOME: root, CODEX_HOME: join(root, 'codex'), CXV_LOG_DIR: join(root, 'logs'),
  CXV_PROXY_PROFILE_PATH: join(root, 'profiles.json'), CXV_PROJECT_DIR: join(root, 'initial'), CXV_TEST: '1',
  CXV_CAPTURE_ONLY: '1', CXV_WORKSPACE_MODE: '1', CXV_CLI_MODE: '1', CXV_SDK_MODE: '1', CXV_NO_OPEN: '1',
  CXV_START_PORT: String(port), CXV_MAX_PORT: String(port) });
mkdirSync(process.env.CXV_PROJECT_DIR); mkdirSync(process.env.CODEX_HOME);
const executable = join(root, 'codex.mjs');
writeFileSync(executable, `import {createInterface} from 'node:readline';
const send=f=>console.log(JSON.stringify(f));
if(process.argv.includes('app-server')){
 createInterface({input:process.stdin}).on('line',line=>{const f=JSON.parse(line);if(!f.method||f.id==null)return;
 const result=f.method==='model/list'?{data:[{model:'gpt-6.1-sol',displayName:'GPT-6.1 Sol',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'medium'}],defaultReasoningEffort:'medium'}],nextCursor:null}:f.method==='config/read'?{config:{model:'gpt-6.1-sol'}}:{};
 send({id:f.id,result});});
}else{
 for await(const chunk of process.stdin){}
 for(const f of [{type:'thread.started',thread_id:'b13-'+process.pid},{type:'turn.started'},
 {type:'item.completed',item:{id:'answer',type:'agent_message',text:'B13 fixture answer'}},
 {type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}])send(f);
}
`);
if (phase === 'compact') writeFileSync(executable, readFileSync(new URL('./compact-codex-fixture.mjs', import.meta.url)));
if (phase === 'agents') writeFileSync(executable, readFileSync(new URL('./b17-agent-appserver-fixture.mjs', import.meta.url)));
const server = await import(new URL('server.js', appRoot));
const sdk = await import(new URL('lib/sdk-manager.js', appRoot));
const interceptor = await import(new URL('interceptor.js', appRoot));
interceptor.initForWorkspace(process.env.CXV_PROJECT_DIR);
const { updatePreferences } = await import(new URL('lib/preferences.js', appRoot));
updatePreferences(p => ({ ...p, lang: 'en' }));
const options = { codexPath: executable, ...(phase === 'agents' ? { transport: 'appserver' } : phase === 'compact' ? { transport: compactTransport } : {}), onEntry: server.pushSdkEntry, onStreamingStatus: server.setSdkStreamingState,
  onStreamProgress: server.sendSdkStreamProgress, broadcastWs: server.broadcastWsMessage };
sdk.setSdkLaunchConfig(options); sdk.initSdkSession(process.env.CXV_PROJECT_DIR, 'initial', options);
server.setWorkspaceLaunched(true); await server.startViewer();
const suite = phase === 'compact' ? 'Native-compact' : phase === 'git' ? 'B18-branches' : phase === 'schedule' ? 'B15-navigation' : phase === 'agents' ? 'B17-agent-refresh' : phase === 'filemenus' ? 'B19-copy-path' : phase === 'launch' ? 'B19-picker-launch' : phase === 'browserlaunch' ? 'B19-browser-launch' : phase === 'folderlaunch' ? 'B19-folder-launch' : `B13-${phase}`;
const out = new URL(`../evidence/${suite}${evidenceSuffix}-2026-11-30/`, import.meta.url); mkdirSync(out, { recursive: true });
const results = []; let browser;
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=CXV Fixture', '-c', 'user.email=fixture@invalid', ...args], {
  cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});
const makeRepo = (cwd, branch) => { git(cwd, 'init', '--initial-branch=' + branch); writeFileSync(join(cwd, 'fixture.txt'), 'fixture\n'); git(cwd, 'add', 'fixture.txt'); git(cwd, 'commit', '-m', 'Controlled fixture'); };
const lanAddress = Object.values(networkInterfaces()).flat().find(address => address.family === 'IPv4' && !address.internal)?.address;
try {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) {
    if (phase === 'agents' && !agentEngines.includes(engine)) continue;
    browser = await type.launch({ headless: true, ...(engine === 'chromium' ? { channel: 'chrome' } : {}) });
    for (const mode of (phase === 'compact' ? compactModes : phase === 'git' ? gitModes : phase === 'schedule' ? scheduleModes : phase === 'agents' ? agentModes : phase === 'copy' ? ['desktop', 'pad', 'phone', 'lan'] : phase.startsWith('dropdown') || phase === 'wording' ? ['desktop'] : ['desktop', 'pad', 'phone'])) for (const themeColor of ['light', 'dark']) {
      updatePreferences(p => ({ ...p, themeColor }));
      const cwd = join(root, `${engine}-${mode}-${themeColor}`); mkdirSync(cwd);
      if (phase === 'git') makeRepo(cwd, 'b18-main');
      if (phase === 'filemenus') { makeRepo(cwd, 'b19-main'); mkdirSync(join(cwd, 'b19 folder')); writeFileSync(join(cwd, 'fixture.txt'), 'B19 changed fixture\n'); }
      let targetCwd, missingCwd;
      if (phase === 'launch') {
        targetCwd = cwd + '-target'; missingCwd = cwd + '-missing'; mkdirSync(targetCwd);
        const registry = await import(new URL('workspace-registry.js', appRoot));
        registry.registerWorkspace(targetCwd); registry.registerWorkspace(missingCwd);
      }
      if (phase === 'compact') {
        const skill = join(cwd, '.agents/skills/compact'); mkdirSync(skill, { recursive: true });
        writeFileSync(join(skill, 'SKILL.md'), '---\nname: compact\ndescription: Controlled same-name skill collision\n---\nFixture only.\n');
      }
      if (phase === 'folderlaunch' || phase === 'browserlaunch') {
        targetCwd = join(cwd, 'b19-child'); mkdirSync(targetCwd); writeFileSync(join(cwd, 'fixture.txt'), 'owned folder fixture\n');
      }
      const view = sdk.launchSdkSession(cwd, `${engine}-${mode}-${themeColor}`);
      await sdk.sendUserMessage(phase === 'agents' ? 'B17 start agents' : 'B13 navigation prompt', view);
      if (phase === 'agents') {
        const deadline = Date.now() + 5000;
        while (!sdk.getSdkAgentState(view)?.agents.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(sdk.getSdkAgentState(view).agents.length, 1);
      }
      const page = await browser.newPage({ viewport: mode === 'narrow' ? { width: 900, height: 932 } : mode === 'phone' ? { width: 430, height: 932 } : mode === 'pad' ? { width: 1024, height: 768 } : { width: 1440, height: 1000 }, locale: 'en-US' });
      if (mode === 'narrow') await page.addInitScript(() => localStorage.setItem('cxv_viewMode', 'pc'));
      const pendingSnapshots = new Set();
      page.on('framenavigated', frame => { if (frame === page.mainFrame()) pendingSnapshots.clear(); });
      page.on('request', request => { if (/\/api\/log-v2\/(snapshot|objects|page)(?:\?|$)/.test(request.url())) pendingSnapshots.add(request); });
      for (const event of ['requestfinished', 'requestfailed']) page.on(event, request => pendingSnapshots.delete(request));
      const settleSnapshots = async () => {
        const deadline = Date.now() + 10000;
        while (pendingSnapshots.size && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(pendingSnapshots.size, 0, 'finish current snapshot before replacing its document: ' + [...pendingSnapshots].map(r => r.url()).join(', '));
      };
      const errors = [], navigationPolicyErrors = [], unhandledRejections = [];
      let probeStep = 'initial', lifecycle = null;
      if (phase === 'agents') {
        page.on('console', message => {
          if (message.text().startsWith('B17LIFECYCLE ')) lifecycle = JSON.parse(message.text().slice(13));
          if (message.text().startsWith('B17UNHANDLED ')) unhandledRejections.push(message.text());
        });
        await page.addInitScript(() => {
          if (window !== window.top) return;
          for (const event of ['beforeunload', 'pageshow']) addEventListener(event, () => console.debug('B17LIFECYCLE ' + JSON.stringify({ event, href: location.href, documentId: performance.timeOrigin })));
          addEventListener('unhandledrejection', event => console.debug('B17UNHANDLED ' + String(event.reason?.stack || event.reason)));
        });
      }
      page.on('pageerror', error => {
        const expected = phase === 'agents' && isLeavingWebKitRead(error, engine, origin, lifecycle);
        if (expected) navigationPolicyErrors.push({ message: error.message, stack: error.stack, lifecycle, probeStep });
        else errors.push(error.message);
        if (phase === 'agents') console.error(JSON.stringify({ expectedDuringUnload: expected, probeStep, url: page.url(), error: error.message, stack: error.stack, lifecycle }));
      });
      if (phase === 'agents' && agentTrace) {
        page.on('console', message => { if (message.text().startsWith('B17TRACE ')) console.log(message.text()); });
        page.on('requestfailed', request => console.log('B17NETWORK ' + JSON.stringify({ step: probeStep, url: request.url(), failure: request.failure() })));
        await page.addInitScript(() => {
          const trace = (kind, extra = {}) => console.debug('B17TRACE ' + JSON.stringify({ kind, href: location.href,
            at: Date.now(), visibility: document.visibilityState, ...extra }));
          for (const name of ['pagehide', 'pageshow', 'beforeunload']) addEventListener(name, event => trace(name, { persisted: event.persisted }));
          addEventListener('unhandledrejection', event => trace('unhandledrejection', { message: event.reason?.message, stack: event.reason?.stack }));
          const original = window.fetch;
          window.fetch = (...args) => {
            const url = String(args[0]);
            if (!/\/api\/log-v2\/(snapshot|objects|page)(?:\?|$)/.test(url)) return original(...args);
            trace('fetch', { url, aborted: args[1]?.signal?.aborted });
            return original(...args);
          };
        });
      }
      const caseChecks = {};
      if (phase === 'agents') await page.addInitScript(() => {
        window.__b17AgentFrames = [];
        const Original = window.WebSocket;
        window.WebSocket = class extends Original { constructor(...args) { super(...args); this.addEventListener('message', ev => {
          try { const frame = JSON.parse(ev.data); if (frame.type === 'sdk-agent-snapshot') window.__b17AgentFrames.push(frame); } catch {}
        }); } };
      });
      if (phase === 'copy' || phase === 'filemenus' || phase === 'folderlaunch' || phase === 'browserlaunch') await page.addInitScript(() => {
        window.__copies = []; window.__copyFails = false;
        if (window.isSecureContext) Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async text => { if (window.__copyFails) throw new Error('fixture denied'); window.__copies.push({ text, method: 'clipboard' }); },
        } });
        document.execCommand = command => {
          if (command !== 'copy' || window.__copyFails) return false;
          window.__copies.push({ text: document.activeElement.value, method: 'execCommand' }); return true;
        };
      });
      await page.route(/https:\/\/(ipinfo\.io|ipwho\.is|ipapi\.co)/, route => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { country: 'SG', country_code: 'SG' } }));
      if (mode === 'lan') assert.ok(lanAddress, 'real LAN interface is required');
      const origin = `http://${mode === 'lan' ? lanAddress : '127.0.0.1'}:${port}`;
      await page.goto(`${origin}/?instance=${view.instanceKey}${mode === 'phone' ? '&mobile=1' : mode === 'pad' ? '&ipad=1' : ''}${mode === 'lan' ? '&token=' + server.getAccessToken() : ''}`);
      const bar = page.locator('[class*="chatInputBar_"]').filter({ visible: true }).first(); await bar.waitFor();
      await page.getByText('B13 fixture answer', { exact: true }).waitFor();
      if (phase === 'compact') {
        const input = bar.locator('textarea').filter({ visible: true }).first();
        let collisionObserved = false;
        const send = async text => {
          await input.fill(text);
          if (text === '/compact' && !collisionObserved) {
            await page.getByRole('option').filter({ hasText: '/compact' }).first().waitFor(); collisionObserved = true;
          }
          await input.press('Enter');
        };
        const waitFor = async fn => { const deadline = Date.now() + 15000; while (!fn()) { assert.ok(Date.now() < deadline, 'compact lifecycle deadline'); await new Promise(r => setTimeout(r, 15)); } };
        const compactCount = () => readFileSync(join(cwd, 'compact-calls.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter(f => f.method === 'thread/compact/start').length;
        const originalThread = sdk.getSessionId(view);
        await send('/compact'); await waitFor(() => sdk.getSdkStreamingState(view)?.active && compactCount() === 1);
        await page.getByText('Compacting context…', { exact: true }).waitFor();
        await page.waitForFunction(() => !document.body.innerText.split('\n').some(line => line.trim() === '/compact'));
        await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-compacting.png`), animations: 'disabled' });
        await send('/compact'); await input.waitFor(); await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(t => t.value === '/compact'));
        assert.equal(compactCount(), 1); await input.fill('');
        const delayedMode = '**/api/cli-mode*';
        await page.route(delayedMode, async route => { const response = await route.fetch(); await new Promise(resolve => setTimeout(resolve, 800)); await route.fulfill({ response }); });
        await settleSnapshots(); await page.reload(); await input.waitFor();
        await page.unroute(delayedMode);
        await page.getByText('Compacting context…', { exact: true }).waitFor();
        await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-reconnected.png`), animations: 'disabled' });
        writeFileSync(join(cwd, 'compact-release'), '1'); await waitFor(() => !sdk.getSdkStreamingState(view)?.active);
        await page.getByText('Context compacted', { exact: false }).first().waitFor();
        assert.equal(sdk.getSessionId(view), originalThread);
        await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-completed.png`), animations: 'disabled' });
        writeFileSync(join(cwd, 'compact-mode'), 'hold'); await send('/compact');
        await waitFor(() => sdk.getSdkStreamingState(view)?.active && compactCount() === 2);
        await page.getByText('Compacting context…', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Stop', exact: true }).click(); await waitFor(() => !sdk.getSdkStreamingState(view)?.active);
        writeFileSync(join(cwd, 'compact-mode'), 'fail'); await send('/compact');
        await waitFor(() => compactCount() === 3 && !sdk.getSdkStreamingState(view)?.active);
        await page.getByText(/Controlled compaction failure/).first().waitFor();
        await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-failed.png`), animations: 'disabled' });
        writeFileSync(join(cwd, 'compact-mode'), 'success'); await send('/compact');
        await waitFor(() => compactCount() === 4 && !sdk.getSdkStreamingState(view)?.active);
        await send('continue after compact'); await waitFor(() => !sdk.getSdkStreamingState(view)?.active
          && readFileSync(join(cwd, 'compact-calls.jsonl'), 'utf8').includes('\"text\":\"continue after compact\"'));
        await page.waitForFunction(() => document.body.innerText.includes('continue after compact'));
        assert.equal(sdk.getSessionId(view), originalThread);
        const records = readFileSync(join(cwd, 'compact-calls.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
        const prompts = records.filter(r => r.method === (compactTransport === 'exec' ? 'turn/start' : 'input')).map(r => r.text);
        assert.deepEqual(prompts, ['B13 navigation prompt', 'continue after compact']);
        Object.assign(caseChecks, { transport: compactTransport, sameThread: true, manualCompaction: true, busyRejected: true,
          reconnectRestoresProgress: true, delayedModeHydration: true, stopInterrupts: true, failureAndRetry: true, noCommandModelInput: true, sameNameSkillCollision: collisionObserved, nativeConfigUnchanged: true });
      }
      else if (phase === 'browserlaunch') {

        if (mode === 'phone') {
          assert.equal(await page.getByTitle('File Explorer', { exact: true }).isVisible(), false);
          assert.equal(await page.getByRole('menuitem', { name: 'New Workspace (Session)', exact: true }).count(), 0);
          Object.assign(caseChecks, { phoneEntryUnchanged: true, browserLaunched: false });
        } else {
          const explorer = page.locator('[data-file-explorer]').filter({ visible: true });
          const dialog = page.getByRole('dialog').filter({ has: page.locator('[class*="grid_"]') });
          const menu = page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu').filter({ visible: true }).last();
          const entryName = 'New Workspace (Session)';
          const openBrowser = async () => {
            if (!await explorer.isVisible()) await page.getByTitle('File Explorer', { exact: true }).click();
            await explorer.getByTitle('Browse project files', { exact: true }).click();
            await dialog.waitFor(); await dialog.locator('[class*="cell_"]').filter({ hasText: 'b19-child' }).waitFor();
          };
          const openMenu = async node => {
            await node.click({ button: 'right' });
            await menu.getByRole('menuitem', { name: entryName, exact: true }).waitFor();
          };
          const stableMenu = async label => {
            await menu.getByRole('menuitem', { name: label, exact: true }).waitFor();
            await menu.evaluate(async el => {
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              await Promise.all(el.closest('.ant-dropdown').getAnimations({ subtree: true }).map(a => a.finished.catch(() => {})));
            });
            await page.waitForFunction(() => [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden)')].every(el => getComputedStyle(el).opacity === '1' && !el.getAnimations({ subtree: true }).some(a => a.playState === 'running')));
          };
          const parent = async () => {
            await page.evaluate(key => { const url = new URL(location.href); url.searchParams.set('instance', key); history.pushState(null, '', url); dispatchEvent(new PopStateEvent('popstate')); }, view.instanceKey);
            await page.getByText('B13 fixture answer', { exact: true }).waitFor();
          };
          await openBrowser();
          // File and current-root blank menus retain their original actions.
          for (const [node, label] of [[dialog.locator('[class*="cell_"]').filter({ hasText: 'fixture.txt' }), 'Copy File Path'], [dialog.locator('[class*="grid_"]'), 'Copy Folder Path']]) {
            await node.click({ button: 'right', position: { x: 6, y: 6 } });
            await stableMenu(label);
            assert.equal(await menu.getByRole('menuitem', { name: entryName, exact: true }).count(), 0);
            const copy = menu.getByRole('menuitem', { name: /Copy (File|Folder) Path/, exact: true });
            await copy.click(); await page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').waitFor({ state: 'hidden' });
          }
          if (mode === 'desktop' && themeColor === 'light') {
            let release, seen, handled;
            const gate = new Promise(resolve => { release = resolve; }), got = new Promise(resolve => { seen = resolve; }), done = new Promise(resolve => { handled = resolve; });
            const pattern = '**/api/resolve-path*'; let launchPosts = 0;
            const countPost = request => { if (request.method() === 'POST' && request.url().includes('/api/workspaces/launch')) launchPosts++; };
            page.on('request', countPost);
            await page.route(pattern, async route => { const response = await route.fetch(); seen(); await gate; await route.fulfill({ response }); handled(); });
            await openMenu(dialog.locator('[class*="cell_"]').filter({ hasText: 'b19-child' }));
            await menu.getByRole('menuitem', { name: entryName, exact: true }).click(); await got;
            await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
            await openBrowser(); release(); await done; await page.unroute(pattern);
            await page.locator('.ant-message-loading').waitFor({ state: 'hidden' });
            assert.equal(launchPosts, 0); page.off('request', countPost); caseChecks.closeReopenPreflightRetired = true;
          }
          const before = sdk.listSdkSessions().length;
          let target;
          for (const surface of ['tree', 'grid', 'container']) {
            if (surface !== 'tree') { await parent(); await openBrowser(); }
            let node;
            if (surface === 'tree') node = dialog.getByRole('treeitem').filter({ hasText: 'b19-child' }).first();
            else if (surface === 'grid') node = dialog.locator('[class*="cell_"]').filter({ hasText: 'b19-child' });
            else {
              const folder = dialog.locator('[class*="cell_"]').filter({ hasText: 'b19-child' });
              if (mode === 'pad') await folder.click(); else await folder.dblclick();
              await dialog.getByText('This folder is empty', { exact: true }).waitFor();
              node = dialog.locator('[class*="grid_"]');
            }
            await openMenu(node); await stableMenu(entryName);
            await menu.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-${surface}-menu.png`), animations: 'allow' });
            const [response] = await Promise.all([
              page.waitForResponse(r => r.url().includes('/api/workspaces/launch') && r.request().method() === 'POST'),
              menu.getByRole('menuitem', { name: entryName, exact: true }).click(),
            ]);
            assert.equal(response.status(), 200); const result = await response.json();
            assert.equal(result.sdkMode, true); assert.equal(result.reused, surface !== 'tree');
            assert.deepEqual(response.request().postDataJSON(), { path: targetCwd, extraArgs: surface === 'tree' ? [] : ['resume', '--last'] });
            if (!target) {
              target = result;
              await sdk.sendUserMessage('B19 browser child history', target);
              await interceptor.flushLogV2Writes();
            } else assert.equal(result.instanceKey, target.instanceKey);
            await page.waitForFunction(key => new URLSearchParams(location.search).get('instance') === key, target.instanceKey);
            await dialog.waitFor({ state: 'hidden' });
            assert.equal(sdk.listSdkSessions().length, before + 1);
          }
          Object.assign(caseChecks, { browserLaunched: true, treeGridContainer: true, nativeInstanceNavigation: true,
            closeOnSuccess: true, sameCwdReused: true, codexHistoryArgs: true, rootAndFileEntryAbsent: true,
            parentSessionPreserved: sdk.listSdkSessions().some(s => s.instanceKey === view.instanceKey), forceNewEnabled: false });
        }
      }
      else if (phase === 'folderlaunch') {
        if (mode === 'phone') {
          assert.equal(await page.getByTitle('File Explorer', { exact: true }).isVisible(), false);
          assert.equal(await page.getByRole('menuitem', { name: 'New Workspace (Session)', exact: true }).count(), 0);
          Object.assign(caseChecks, { phoneEntryUnchanged: true, folderLaunched: false });
        } else {
          const explorer = page.locator('[data-file-explorer]').filter({ visible: true });
          const menu = page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu').filter({ visible: true }).last();
          const entryName = 'New Workspace (Session)';
          const openExplorer = async () => {
            if (!await explorer.isVisible()) await page.getByTitle('File Explorer', { exact: true }).click();
            await explorer.waitFor(); await explorer.locator('[class*="treeItem_"]').filter({ hasText: 'b19-child' }).first().waitFor();
          };
          const openFolder = async () => {
            await openExplorer();
            await explorer.locator('[class*="treeItem_"]').filter({ hasText: 'b19-child' }).first().click({ button: 'right' });
            await menu.getByRole('menuitem', { name: entryName, exact: true }).waitFor();
          };
          const navigate = async key => {
            await page.evaluate(expected => { const url = new URL(location.href); url.searchParams.set('instance', expected); history.pushState(null, '', url); dispatchEvent(new PopStateEvent('popstate')); }, key);
            await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, key);
            if (key === view.instanceKey) await page.getByText('B13 fixture answer', { exact: true }).waitFor();
          };
          const posts = [];
          page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/workspaces/launch')) posts.push(request.postDataJSON()); });
          await openExplorer();
          await explorer.locator('[class*="treeItem_"]').filter({ hasText: 'fixture.txt' }).first().click({ button: 'right' });
          await menu.getByRole('menuitem', { name: 'Copy File Path', exact: true }).waitFor();
          assert.equal(await menu.getByRole('menuitem', { name: entryName, exact: true }).count(), 0);
          await menu.getByRole('menuitem', { name: 'Copy File Path', exact: true }).click();
          await page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').waitFor({ state: 'hidden' });
          await explorer.locator('[class*="headerTitle_"]').click({ button: 'right' });
          await menu.getByRole('menuitem', { name: 'Copy Folder Path', exact: true }).waitFor();
          assert.equal(await menu.getByRole('menuitem', { name: entryName, exact: true }).count(), 0);
          await menu.getByRole('menuitem', { name: 'Copy Folder Path', exact: true }).click();
          await page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').waitFor({ state: 'hidden' });
          // The rendered TreeNode must retire, including A -> B -> A generations.
          if (mode === 'desktop' && themeColor === 'light') {
            const siblingCwd = cwd + '-sibling'; mkdirSync(siblingCwd);
            const sibling = sdk.launchSdkSession(siblingCwd, `${engine}-same`);
            let release, seen, handled;
            const gate = new Promise(resolve => { release = resolve; }), got = new Promise(resolve => { seen = resolve; }), done = new Promise(resolve => { handled = resolve; });
            const pattern = '**/api/resolve-path*';
            await page.route(pattern, async route => {
              const response = await route.fetch(); seen(); await gate; await route.fulfill({ response }); handled();
            });
            await openFolder(); await menu.getByRole('menuitem', { name: entryName, exact: true }).click(); await got;
            await page.locator('.ant-message-loading').waitFor();
            await navigate(sibling.instanceKey); await navigate(view.instanceKey);
            release(); await done; await page.unroute(pattern);
            await page.locator('.ant-message-loading').waitFor({ state: 'hidden' });
            assert.equal(posts.length, 0); caseChecks.retiredPreflightCancelled = true;
          }
          const before = sdk.listSdkSessions().length;
          await openFolder();
          // rc-menu first renders a measurement pass; do not read its labels
          // or capture a popup while a prior menu is still leaving.
          await page.waitForFunction(entry => {
            const menus = [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu')]
              .filter(el => el.getBoundingClientRect().width > 100);
            if (menus.length !== 1) return false;
            const labels = [...menus[0].querySelectorAll('[role="menuitem"]')].map(el => el.textContent.trim());
            return labels.includes('New Folder') && labels.includes(entry) && labels.includes('Copy Folder Path');
          }, entryName);
          await menu.evaluate(async el => { await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); await Promise.all(el.closest('.ant-dropdown').getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))); });
          await page.waitForFunction(() => [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden)')].every(el => getComputedStyle(el).opacity === '1' && !el.getAnimations({ subtree: true }).some(a => a.playState === 'running')));
          const labels = (await menu.getByRole('menuitem').allTextContents()).map(s => s.trim());
          assert.ok(labels.indexOf('New Folder') < labels.indexOf(entryName), JSON.stringify(labels));
          assert.ok(labels.indexOf(entryName) < labels.indexOf('Copy Folder Path'), JSON.stringify(labels));
          const rect = await menu.boundingBox(); assert.ok(rect?.width > 100 && rect.height > 50);
          await menu.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-folder-menu.png`), animations: 'allow' });
          const [response] = await Promise.all([
            page.waitForResponse(r => r.url().includes('/api/workspaces/launch') && r.request().method() === 'POST'),
            menu.getByRole('menuitem', { name: entryName, exact: true }).click(),
          ]);
          assert.equal(response.status(), 200); const target = await response.json();
          assert.equal(target.sdkMode, true); assert.equal(target.reused, false);
          assert.deepEqual(response.request().postDataJSON(), { path: targetCwd, extraArgs: [] });
          await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, target.instanceKey);
          assert.equal(sdk.listSdkSessions().length, before + 1);
          assert.ok(sdk.listSdkSessions().some(row => row.instanceKey === view.instanceKey));
          await sdk.sendUserMessage('B19 child history', target); await interceptor.flushLogV2Writes();
          await page.getByText('B13 fixture answer', { exact: true }).waitFor();
          await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-child.png`), animations: 'disabled' });
          await navigate(view.instanceKey); await openFolder();
          const [reuseResponse] = await Promise.all([
            page.waitForResponse(r => r.url().includes('/api/workspaces/launch') && r.request().method() === 'POST'),
            menu.getByRole('menuitem', { name: entryName, exact: true }).click(),
          ]);
          const reused = await reuseResponse.json(); assert.equal(reused.reused, true); assert.equal(reused.instanceKey, target.instanceKey);
          assert.deepEqual(reuseResponse.request().postDataJSON(), { path: targetCwd, extraArgs: ['resume', '--last'] });
          await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, target.instanceKey);
          await page.getByText('B13 fixture answer', { exact: true }).waitFor();
          assert.equal(sdk.listSdkSessions().length, before + 1);
          Object.assign(caseChecks, { folderLaunched: true, nativeInstanceNavigation: true, rootAndFileEntryAbsent: true,
            sameCwdReused: true, codexHistoryArgs: true, parentSessionPreserved: true, forceNewEnabled: false });
        }
      }
 else if (phase === 'launch') {
        const openPicker = async () => {
          if (mode !== 'desktop') await page.locator('button[class*="mobileMenuBtn_"]').click();
          await page.getByRole('button', { name: 'New workspace', exact: true }).click();
          const modal = page.getByRole('dialog').filter({ has: page.locator('table') });
          await modal.waitFor(); return modal;
        };
        const findRow = (modal, path) => modal.locator('tr').filter({ has: page.getByText(path, { exact: true }) });
        const countBefore = sdk.listSdkSessions().length;
        let modal = await openPicker();
        await modal.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-picker.png`), animations: 'disabled' });
        const [failed] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/workspaces/launch') && r.request().method() === 'POST'),
          findRow(modal, missingCwd).getByRole('button', { name: 'Launch', exact: true }).click(),
        ]);
        assert.equal(failed.status(), 400); assert.equal((await failed.json()).error, 'Invalid directory path');
        await page.getByText('Invalid directory path', { exact: true }).waitFor();
        assert.equal(await modal.isVisible(), true); assert.equal(sdk.listSdkSessions().length, countBefore);
        await modal.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-rejected.png`), animations: 'disabled' });
        const [launched] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/workspaces/launch') && r.request().method() === 'POST'),
          findRow(modal, targetCwd).getByRole('button', { name: 'Launch', exact: true }).click(),
        ]);
        assert.equal(launched.status(), 200); const target = await launched.json();
        assert.equal(target.sdkMode, true); assert.equal(target.reused, false);
        assert.deepEqual(launched.request().postDataJSON(), { path: targetCwd, extraArgs: [] });
        await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, target.instanceKey);
        await modal.waitFor({ state: 'hidden' }); await bar.waitFor();
        assert.equal(sdk.listSdkSessions().length, countBefore + 1);
        assert.ok(sdk.listSdkSessions().some(row => row.instanceKey === view.instanceKey));
        await sdk.sendUserMessage('B19 target history', target);
        await interceptor.flushLogV2Writes(); await page.getByText('B13 fixture answer', { exact: true }).waitFor();
        await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-launched.png`), animations: 'disabled' });
        if (mode === 'desktop') await page.locator(`[data-sdk-workspace="${view.instanceKey}"]`).click();
        else await page.evaluate(key => { const url = new URL(location.href); url.searchParams.set('instance', key); history.pushState(null, '', url); dispatchEvent(new PopStateEvent('popstate')); }, view.instanceKey);
        await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, view.instanceKey);
        await page.getByText('B13 fixture answer', { exact: true }).waitFor();
        modal = await openPicker();
        const [reused] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/workspaces/launch') && r.request().method() === 'POST'),
          findRow(modal, targetCwd).getByRole('button', { name: 'Launch', exact: true }).click(),
        ]);
        assert.equal(reused.status(), 200); const existing = await reused.json();
        assert.equal(existing.reused, true); assert.equal(existing.instanceKey, target.instanceKey);
        assert.deepEqual(reused.request().postDataJSON(), { path: targetCwd, extraArgs: ['resume', '--last'] });
        await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, target.instanceKey);
        await modal.waitFor({ state: 'hidden' }); await page.getByText('B13 fixture answer', { exact: true }).waitFor();
        assert.equal(sdk.listSdkSessions().length, countBefore + 1);
        Object.assign(caseChecks, { realHttpLaunch: true, nativeInstanceNavigation: true, failedLaunchKeptPicker: true,
          codexHistoryArgs: true, sameCwdReused: true, otherSessionPreserved: true, electronGui: false });
      }
 else if (phase === 'filemenus') {
        const menu = page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu').filter({ visible: true }).last();
        const copyMenu = async (node, label, expected, state) => {
          const before = await page.evaluate(() => window.__copies.length);
          await node.click({ button: 'right' }); await menu.getByRole('menuitem', { name: label, exact: true }).waitFor();
          assert.equal(await menu.getByRole('menuitem', { name: 'Copy Relative Path', exact: true }).count(), 0);
          assert.equal(await menu.getByRole('menuitem', { name: label === 'Copy File Path' ? 'Copy Folder Path' : 'Copy File Path', exact: true }).count(), 0);
          await menu.evaluate(async el => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await Promise.all(el.closest('.ant-dropdown').getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})));
          });
          await page.waitForFunction(() => [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu')].some(el => el.getBoundingClientRect().width > 100));
          const rect = await menu.boundingBox(); assert.ok(rect?.width > 100 && rect.height > 50);
          await menu.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-${state}.png`), animations: 'allow' });
          await menu.getByRole('menuitem', { name: label, exact: true }).click();
          await page.waitForFunction(n => window.__copies.length === n + 1, before);
          assert.equal(await page.evaluate(() => window.__copies.at(-1).text), expected);
          await page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').waitFor({ state: 'hidden' });
        };
        if (mode === 'phone') {
          assert.equal(await page.getByTitle('Git Changes', { exact: true }).isVisible(), false);
          assert.equal(await page.getByRole('menuitem', { name: /Copy (File|Folder) Path/ }).count(), 0);
          Object.assign(caseChecks, { phoneEntryUnchanged: true, typedFileCopy: false, workspaceLaunchEnabled: false });
        } else {
        await page.getByTitle('Git Changes', { exact: true }).click();
        const gitPanel = page.locator('[class*="gitChanges_"]').filter({ visible: true }); await gitPanel.waitFor();
        await copyMenu(gitPanel.locator('[class*="changeItem_"]').filter({ hasText: 'fixture.txt' }).first(), 'Copy File Path', join(cwd, 'fixture.txt'), 'git-file');
        if (mode === 'desktop') {
          await page.getByTitle('File Explorer', { exact: true }).click();
          const explorer = page.locator('[data-file-explorer]').filter({ visible: true }); await explorer.waitFor();
          await copyMenu(explorer.locator('[class*="treeItem_"]').filter({ hasText: 'fixture.txt' }).first(), 'Copy File Path', join(cwd, 'fixture.txt'), 'tree-file');
          await copyMenu(explorer.locator('[class*="treeItem_"]').filter({ hasText: 'b19 folder' }).first(), 'Copy Folder Path', join(cwd, 'b19 folder'), 'tree-folder');
          await copyMenu(explorer.locator('[class*="headerTitle_"]'), 'Copy Folder Path', cwd, 'tree-root');
          await explorer.getByTitle('Browse project files', { exact: true }).click();
          const dialog = page.getByRole('dialog').filter({ has: page.locator('[class*="grid_"]') }); await dialog.waitFor();
          await copyMenu(dialog.locator('[class*="cell_"]').filter({ hasText: 'fixture.txt' }).first(), 'Copy File Path', join(cwd, 'fixture.txt'), 'modal-file');
          await copyMenu(dialog.locator('[class*="cell_"]').filter({ hasText: 'b19 folder' }).first(), 'Copy Folder Path', join(cwd, 'b19 folder'), 'modal-folder');
          await dialog.getByRole('button', { name: 'Close', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
        }
        Object.assign(caseChecks, { typedFileCopy: true, noRelativeCopyMenu: true, exactNativePath: true,
          directoryAndContainerCopy: mode === 'desktop', originalModalCopy: mode === 'desktop', clipboardWriteControlled: true, workspaceLaunchEnabled: false });
        }
      }
 else if (phase === 'agents') {
        const native = sdk.getSdkAgentState(view).agents[0];
        assert.equal(native.name, 'B17 Native Child'); assert.equal(native.lastToolName, 'shell_command');
        assert.equal(sdk.getSdkStreamingState(view).active, false, 'root idle does not settle child');
        const card = page.getByRole('region', { name: 'Active sub-agents / teammates', exact: true });
        const header = card.getByRole('button').first();
        let answerSequence = 1;
        const send = async text => {
          await sdk.sendUserMessage(text, view); answerSequence++;
          await page.getByText('B17 answer ' + answerSequence + ': ' + text, { exact: true }).waitFor();
          await settleSnapshots();
        };
        const check = async () => {
          await card.waitFor(); await card.getByText('B17 Native Child', { exact: true }).waitFor();
          await page.getByText('B13 fixture answer', { exact: true }).first().waitFor();
          await card.getByText('shell_command', { exact: true }).waitFor();
          assert.equal(await card.locator('[class*="chevron_"]').evaluate(el => getComputedStyle(el).fontSize),
            mode === 'phone' ? (agentBefore ? '14px' : '18px') : (agentBefore ? '11px' : '14px'));
          const frames = await page.evaluate(() => window.__b17AgentFrames);
          assert.ok(frames.some(frame => frame.instanceKey === view.instanceKey && frame.agents.length === 1));
        };
        await check();
        const duration = card.locator('[class*="dur_"]'); const initialDuration = await duration.innerText();
        await page.waitForFunction(initial => [...document.querySelectorAll('[class*="dur_"]')].some(el => el.textContent !== initial), initialDuration);
        await card.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-initial.png`), animations: 'disabled' });
        await header.click(); assert.equal(await header.getAttribute('aria-expanded'), 'false');
        assert.equal(await card.getByText('B17 Native Child', { exact: true }).count(), 0);
        await header.focus(); await header.press('Enter'); await check();
        await card.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-expanded.png`), animations: 'disabled' });
        for (let n = 0; n < agentRefreshes; n++) {
          probeStep = `fast-refresh-${n}`;
          await page.reload();
          await page.waitForFunction(() => window.__b17AgentFrames.some(frame => frame.agents.length === 1));
        }
        if (agentRefreshes) await check();
        // Deliberately hold cli-mode hydration until the live native WS snapshot is already cached.
        let releaseMode, modeSeen, modeHandled;
        const modeDone = new Promise(resolve => { modeHandled = resolve; });
        const modeWait = new Promise(resolve => { modeSeen = resolve; });
        const modeGate = new Promise(resolve => { releaseMode = resolve; });
        await page.route('**/api/cli-mode**', async route => { const response = await route.fetch(); modeSeen(); await modeGate; await route.fulfill({ response }); modeHandled(); });
        probeStep = 'snapshot-before-mode';
        await settleSnapshots(); await page.reload(); await modeWait;
        await page.waitForFunction(() => window.__b17AgentFrames.some(f => f.agents.length === 1));
        releaseMode(); await modeDone; await page.unroute('**/api/cli-mode**'); await check();
        probeStep = 'second-refresh'; await settleSnapshots(); await page.reload(); await check(); // second refresh must not erase recovery
        await card.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-double-refresh.png`), animations: 'disabled' });
        // A same-name sibling cannot borrow this root's active child.
        const siblingCwd = join(root, `${engine}-${mode}-${themeColor}-sibling`); mkdirSync(siblingCwd);
        const sibling = sdk.launchSdkSession(siblingCwd, `${engine}-${mode}-${themeColor}`);
        const switchTab = async key => {
          await settleSnapshots();
          if (mode === 'desktop') await page.locator('[data-sdk-workspace="' + key + '"]').click();
          else await page.evaluate(expected => {
            const url = new URL(location.href); url.searchParams.set('instance', expected);
            history.pushState(null, '', url); dispatchEvent(new PopStateEvent('popstate'));
          }, key);
          await page.waitForFunction(expected => new URLSearchParams(location.search).get('instance') === expected, key);
          await page.waitForFunction(expected => window.__b17AgentFrames.some(f => f.instanceKey === expected), key);
        };
        probeStep = 'sibling-tab'; await switchTab(sibling.instanceKey);
        await bar.waitFor(); await card.waitFor({ state: 'hidden' });
        probeStep = 'return-tab'; await switchTab(view.instanceKey); await check();
        await send('B17 next root turn'); await check();
        assert.equal(native.createdAt, sdk.getSdkAgentState(view).agents[0].createdAt);
        // Authoritative completion clears the card even with a deliberately stale Claude checkpoint.
        await page.evaluate(sid => localStorage.setItem('ccv_activeAgents:' + sid, JSON.stringify({ sessionId: sid, ts: Date.now(), tasks: [{ taskId: 'stale', taskType: 'local_agent', promptSnippet: 'stale fixture', status: 'in_progress' }] })), sdk.getSessionId(view));
        probeStep = 'finish'; await send('B17 finish agents'); await card.waitFor({ state: 'hidden' });
        await settleSnapshots(); await page.reload(); await bar.waitFor(); assert.equal(await card.count(), 0);
        await send('B17 start agents'); await check();
        await send('B17 close agents'); await card.waitFor({ state: 'hidden' });
        await send('B17 start agents'); await check();
        probeStep = 'unavailable'; await send('B17 unavailable'); await card.waitFor({ state: 'hidden' });
        await page.reload(); await bar.waitFor(); assert.equal(await card.count(), 0);
        Object.assign(caseChecks, { controlledAppServerProtocol: true, nativeBinaryRun: false, rootIdlePreserved: true,
          doubleRefresh: true, snapshotBeforeHydration: true, sameNameIsolation: true, completedCleared: true,
          closedCleared: true, disconnectedCleared: true, originalCreatedAtPreserved: true, chevronPx: mode === 'phone' ? (agentBefore ? 14 : 18) : (agentBefore ? 11 : 14) });
        assert.deepEqual(unhandledRejections, []);
        Object.assign(caseChecks, { fastRefreshes: agentRefreshes, navigationPolicyErrors, unhandledRejections,
          reportedPageErrors: errors.length + navigationPolicyErrors.length, activePageErrors: errors.length });
      }
 else if (phase === 'composer') {
        const avatar = bar.locator('img[class*="plusBtnAvatar_"]');
        const clear = bar.getByTitle('Clear Context', { exact: true });
        if (mode === 'desktop') {
          await avatar.waitFor();
          assert.deepEqual(await avatar.evaluate(el => [getComputedStyle(el).width, getComputedStyle(el).height]), ['22px', '22px']);
          assert.ok(await avatar.evaluate(el => !!(el.parentElement.compareDocumentPosition([...el.closest('[class*="chatInputBottomLeft_"]').querySelectorAll('button')].find(b => b.title === 'Clear Context')) & Node.DOCUMENT_POSITION_FOLLOWING)));
          await avatar.locator('..').click();
          const list = page.locator('[class*="userPromptNavList_"]').filter({ visible: true }); await list.waitFor();
          await list.getByText('B13 navigation prompt', { exact: true }).click(); await list.waitFor({ state: 'hidden' });
          await clear.click();
          const confirm = page.locator('.ant-popconfirm').filter({ visible: true }); await confirm.waitFor();
          await confirm.getByRole('button', { name: 'Cancel', exact: true }).click(); await confirm.waitFor({ state: 'hidden' });
          await page.getByText('B13 fixture answer', { exact: true }).waitFor();
        } else { assert.equal(await avatar.count(), 0); assert.equal(await clear.count(), 0); }
      } else if (phase === 'copy') {
        if (mode === 'lan') assert.equal(await page.evaluate(() => window.isSecureContext || !!navigator.clipboard), false);
        const mobile = mode === 'pad' || mode === 'phone';
        const docName = mobile ? 'Tool-shell_command' : 'UltraPlan';
        if (mobile) {
          await page.locator('[class*="mobileCtxTag_"]').click();
          await page.locator('[class*="mobileCachePanelOverlayVisible_"]').getByText('shell_command', { exact: true }).click();
        } else {
          await bar.getByTitle('UltraPlan', { exact: true }).click();
          await page.locator('[class*="ultraplanHeaderTitle_"] [class*="helpBtn_"]').filter({ visible: true }).click();
        }
        const copy = page.getByRole('button', { name: 'Copy Markdown', exact: true }); await copy.waitFor();
        const doc = page.getByRole('dialog').filter({ has: copy });
        const raw = await (await page.request.get(`${origin}/api/concept?lang=en&doc=${docName}&instance=${view.instanceKey}${mode === 'lan' ? '&token=' + server.getAccessToken() : ''}`)).text();
        assert.ok(raw.startsWith('#'));
        await copy.click();
        await page.waitForFunction(() => window.__copies.length === 1);
        assert.equal(await page.evaluate(() => window.__copies[0].text), raw);
        assert.equal(await page.evaluate(() => window.__copies[0].method), mode === 'lan' ? 'execCommand' : 'clipboard');
        if (mode === 'lan') assert.equal(await copy.evaluate(el => document.activeElement === el), true);
        await copy.click(); assert.equal(await page.evaluate(() => window.__copies.length), 1, 'feedback cooldown');
        assert.deepEqual(await copy.evaluate(el => [getComputedStyle(el).width, getComputedStyle(el).height]), ['24px', '24px']);
        if (mode === 'desktop') {
          await page.waitForTimeout(1250); await copy.focus(); await copy.press('Enter');
          await page.waitForFunction(() => window.__copies.length === 2);
          await page.waitForTimeout(1250); await copy.focus(); await copy.press('Space');
          await page.waitForFunction(() => window.__copies.length === 3);
        }
        await doc.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-concept.png`), animations: 'disabled' });
        await doc.getByRole('button', { name: 'Close', exact: true }).click(); await doc.waitFor({ state: 'hidden' });
        if (mode === 'desktop') {
          await bar.getByTitle('UltraPlan', { exact: true }).click();
          await page.locator('[class*="logoWrap_"]').first().hover();
          await page.getByRole('menuitem').filter({ hasText: 'Edit System Prompt' }).click();
          const main = page.getByRole('dialog').filter({ has: page.locator('[class*="paramDocBtn_"]') }); await main.waitFor();
          await main.getByRole('button', { name: 'Dynamic Parameter Documentation', exact: true }).click();
          const paramCopy = page.getByRole('button', { name: 'Copy', exact: true }).filter({ visible: true }); await paramCopy.waitFor();
          const paramDoc = page.getByRole('dialog').filter({ has: paramCopy });
          const expected = (await (await page.request.get(`${origin}/api/expert/system-prompt-presets?lang=en&instance=${view.instanceKey}`)).json()).variablesDoc;
          await page.evaluate(() => { window.__copies = []; }); await paramCopy.click();
          await page.waitForFunction(() => window.__copies.length === 1);
          assert.equal(await page.evaluate(() => window.__copies[0].text), expected);
          await paramDoc.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-parameters.png`), animations: 'disabled' });
          await paramDoc.getByRole('button', { name: 'Close', exact: true }).click();
          await main.getByRole('button', { name: 'Close', exact: true }).click();
        }
      } else if (phase === 'schedule') {
        const endpoint = `${origin}/api/scheduled-tasks?instance=${view.instanceKey}`;
        const nav = page.locator('button[class*="stNavBtn_"]');
        assert.equal(await nav.count(), 0);
        const created = [];
        for (let n = 0; n < 13; n++) {
          const response = await page.request.post(endpoint, { data: { instance: view.instanceKey,
            prompt: `B15 task ${String(n).padStart(2, '0')}\nowned future task`, mode: 'inject', enabled: n !== 12,
            schedule: { kind: 'once', at: Date.now() + 86400000 + n * 60000 } } });
          assert.equal(response.status(), 200, await response.text()); created.push((await response.json()).task);
        }
        const listed = (await (await page.request.get(endpoint)).json()).tasks;
        const target = listed.filter(task => task.enabled !== false).at(-1);
        assert.ok(listed.findIndex(task => task.id === target.id) > 0);
        let selected = target;
        if (mode === 'phone') {
          await nav.waitFor({ state: 'attached' }); assert.equal(await nav.isVisible(), false);
          await bar.getByTitle('More', { exact: true }).click();
          await bar.locator('[class*="plusMenu_"]').getByRole('button', { name: 'Scheduled tasks', exact: true }).click();
          selected = listed[0]; caseChecks.targetedNavigation = false; caseChecks.existingPhoneEntry = true;
        } else {
          await nav.waitFor(); await nav.hover();
          const popover = page.locator('[class*="stPopover_"]').filter({ visible: true }); await popover.waitFor();
          assert.equal(await popover.locator('button[class*="stPopoverItem_"]').count(), 12);
          assert.equal(await popover.getByText('B15 task 12', { exact: true }).count(), 0);
          const clock = popover.locator('[class*="stCountdown_"]').first(); const before = await clock.innerText();
          await page.waitForFunction(previous => document.querySelector('[class*="stCountdown_"]')?.textContent !== previous, before);
          await popover.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-list.png`) });
          await popover.getByText(target.prompt.split('\n')[0], { exact: true }).click();
          caseChecks.targetedNavigation = true; caseChecks.liveCountdown = true;
        }
        const modal = page.getByRole('dialog').filter({ has: page.locator('[class*="detailPane_"]') }); await modal.waitFor();
        const prompt = modal.locator('textarea[class*="ultraplanTextarea_"]');
        await page.waitForFunction(text => document.querySelector('[role="dialog"] textarea[class*="ultraplanTextarea_"]')?.value === text, selected.prompt);
        if (mode !== 'phone') await page.waitForFunction(() => document.querySelector('[class*="listRowActive_"]')?.parentElement.scrollTop > 0);
        await modal.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-located.png`) });
        await prompt.fill('B15 unsaved native draft');
        const update = await page.request.post(`${origin}/api/scheduled-tasks/update?instance=${view.instanceKey}`, { data: {
          id: selected.id, prompt: 'B15 external refresh', schedule: selected.schedule, enabled: true, mode: 'inject',
        } }); assert.equal(update.status(), 200, await update.text());
        await modal.getByText('B15 external refresh', { exact: true }).waitFor();
        assert.equal(await prompt.inputValue(), 'B15 unsaved native draft');
        await page.locator('[class*="stPopover_"]').waitFor({ state: 'hidden' });
        await modal.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-dirty.png`) });
        await modal.getByRole('button', { name: 'Close', exact: true }).click();
        let confirm = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'OK', exact: true }) }); await confirm.waitFor();
        await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.equal(await prompt.inputValue(), 'B15 unsaved native draft');
        await modal.getByRole('button', { name: 'Close', exact: true }).click();
        confirm = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'OK', exact: true }) }); await confirm.waitFor();
        await confirm.getByRole('button', { name: 'OK', exact: true }).click(); await modal.waitFor({ state: 'hidden' });
        for (const task of created) {
          const response = await page.request.post(`${origin}/api/scheduled-tasks/delete?instance=${view.instanceKey}`, { data: { id: task.id } });
          assert.equal(response.status(), 200, await response.text());
        }
        await nav.waitFor({ state: 'detached' });
        caseChecks.sseDraftPreserved = true; caseChecks.closedAndCleaned = true; caseChecks.noTaskExecuted = true;
      } else if (phase === 'git') {
        let degraded = 'live';
        await page.route('**/api/git-log-unpushed*', async route => {
          if (degraded === 'live') return route.continue();
          if (degraded === 'failure') return route.fulfill({ status: 502, json: { commits: [], error: 'fixture unavailable' } });
          const response = await route.fetch(), data = await response.json(); delete data.branch;
          return route.fulfill({ response, json: data });
        });
        await page.getByTitle('Git Changes', { exact: true }).click();
        const panel = page.locator('[class*="gitChanges_"]').filter({ visible: true }); await panel.waitFor();
        const chips = panel.locator('[class*="branchChip_"]');
        const snapshot = async state => { await panel.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-${state}.png`) }); };
        const refresh = async () => {
          await Promise.all([page.waitForResponse(r => r.url().includes('/api/git-log-unpushed')), panel.getByRole('button', { name: 'Refresh', exact: true }).click()]);
          await page.waitForTimeout(150);
        };
        const branchApi = `${origin}/api/git-log-unpushed?instance=${view.instanceKey}`;
        await chips.getByText('b18-main', { exact: true }).waitFor();
        assert.equal((await (await page.request.get(branchApi)).json()).branch, 'b18-main');
        await snapshot('normal');
        git(cwd, 'checkout', '--detach'); await refresh();
        await chips.getByText('detached HEAD', { exact: true }).waitFor();
        assert.equal((await (await page.request.get(branchApi)).json()).branch, null);
        await snapshot('detached');
        const long = 'feature/' + 'long-branch-'.repeat(10);
        git(cwd, 'checkout', '-b', long); await refresh();
        await chips.getByText(long, { exact: true }).waitFor();
        assert.equal(await chips.getAttribute('title'), 'Current branch: ' + long);
        assert.equal(await chips.evaluate(el => getComputedStyle(el).textOverflow), 'ellipsis');
        await snapshot('long');
        git(cwd, 'remote', 'add', 'origin', join(root, 'never-contacted-origin.git'));
        git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
        git(cwd, 'config', 'branch.' + long + '.remote', 'origin'); git(cwd, 'config', 'branch.' + long + '.merge', 'refs/heads/main');
        await refresh(); await panel.locator('[class*="empty_"]').waitFor();
        assert.equal(await panel.locator('[class*="unpushedSeparator_"]').count(), 0);
        const clean = await (await page.request.get(branchApi)).json(); assert.equal(clean.hasUpstream, true); assert.deepEqual(clean.commits, []);
        await snapshot('clean');
        const sub = join(cwd, 'second-repository-with-long-name'); mkdirSync(sub); makeRepo(sub, long + '-second'); await refresh();
        await page.waitForFunction(() => document.querySelectorAll('[class*="repoHeader_"] [class*="branchChip_"]').length === 2);
        assert.equal(await panel.locator('[class*="branchRow_"]').count(), 0);
        for (const name of await panel.locator('[class*="repoName_"]').all()) assert.ok((await name.boundingBox()).width >= 56);
        await snapshot('multi');
        const unborn = join(cwd, 'unborn'); mkdirSync(unborn); git(unborn, 'init', '--initial-branch=unborn'); await refresh();
        await chips.getByText('detached HEAD', { exact: true }).waitFor();
        assert.equal((await (await page.request.get(branchApi + '&repo=unborn')).json()).branch, null);
        await snapshot('unborn');
        degraded = 'legacy'; await refresh(); await page.waitForFunction(() => document.querySelectorAll('[class*="branchChip_"]').length === 0);
        await snapshot('legacy');
        degraded = 'failure'; await refresh(); assert.equal(await chips.count(), 0);
        await snapshot('failure');
        console.log(JSON.stringify({ engine, mode, themeColor, gitStates: ['normal', 'detached', 'long', 'clean', 'multi', 'unborn', 'legacy', 'failure'], realRepositories: true, gitNetworkRequests: 0 }));
      } else if (phase === 'wording') {
        await bar.getByTitle('Quick settings', { exact: true }).click();
        const menu = bar.locator('[class*="plusMenu_"]').filter({ visible: true });
        const ask = menu.locator('[class*="quickMenuGroup_"]').filter({ has: page.getByText('Question hosting', { exact: true }) });
        assert.match(await ask.innerText(), /\[Off\]/);
        await ask.getByRole('button').first().click();
        await ask.getByRole('button', { name: '0 min (instant)', exact: true }).waitFor();
        assert.equal(await menu.getByText('Model decides', { exact: true }).count(), 0);
        await menu.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-menu.png`) });
      } else if (phase === 'embedded') {
        const writes = []; page.on('request', request => { if (request.url().includes('/api/scheduled-tasks') && !request.url().includes('/api/scheduled-tasks/preview') && request.method() !== 'GET') writes.push(request.url()); });
        if (mode === 'desktop') {
          await bar.getByTitle('UltraPlan', { exact: true }).click();
          const normal = page.locator('[class*="ultraplanPanel_"]:not([class*="embedded_"]) [class*="ultraplanInputBox_"]').filter({ visible: true });
          await normal.waitFor();
          assert.deepEqual(await normal.evaluate(el => [getComputedStyle(el).marginLeft, getComputedStyle(el).marginRight]), ['14px', '14px']);
          await bar.getByTitle('UltraPlan', { exact: true }).click();
        }
        await bar.getByTitle(mode === 'desktop' ? 'Quick settings' : 'More', { exact: true }).click();
        await bar.locator('[class*="plusMenu_"]').filter({ visible: true }).getByRole('button', { name: 'Scheduled tasks', exact: true }).click();
        const modal = page.getByRole('dialog').filter({ has: page.locator('[class*="embedded_"]') }); await modal.waitFor();
        const box = modal.locator('[class*="ultraplanInputBox_"]');
        assert.deepEqual(await box.evaluate(el => [getComputedStyle(el).marginTop, getComputedStyle(el).marginRight, getComputedStyle(el).marginBottom, getComputedStyle(el).marginLeft]), ['0px', '0px', '0px', '0px']);
        assert.equal(await modal.locator('[class*="ultraplanResizeHandle_"]').count(), 0);
        await modal.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-schedule.png`) });
        await modal.getByRole('button', { name: 'Close', exact: true }).click(); await modal.waitFor({ state: 'hidden' });
        assert.deepEqual(writes, []);
      } else if (phase === 'editor') {
        const docs = []; page.on('request', request => { if (request.url().includes('doc=CustomUltraplanExpert')) docs.push(request.url()); });
        await bar.getByTitle('UltraPlan', { exact: true }).click();
        await page.getByRole('button', { name: 'Custom Expert', exact: true }).filter({ visible: true }).click();
        const editor = page.getByRole('dialog').filter({ has: page.locator('[class*="contentTextarea_"]') }); await editor.waitFor();
        const panel = editor.locator('[class*="docPanel_"]'), toggle = editor.locator('[class*="docToggle_"]');
        if (mode === 'desktop') {
          await panel.waitFor(); await panel.locator('h1').waitFor(); assert.equal(docs.length, 1);
          assert.equal(await panel.getAttribute('aria-hidden'), 'false');
          await toggle.click(); assert.equal(await panel.getAttribute('aria-hidden'), 'true');
          await toggle.click(); assert.equal(await panel.getAttribute('aria-hidden'), 'false');
        } else {
          assert.equal(await panel.count(), 0); assert.equal(await toggle.count(), 0); assert.equal(docs.length, 0);
          const sizes = await editor.locator('[class*="editPanel_"]').evaluate(el => [el.getBoundingClientRect().width, el.parentElement.getBoundingClientRect().width]);
          assert.ok(Math.abs(sizes[0] - sizes[1]) < 1);
        }
        await editor.locator('[class*="titleInput_"]').fill('B13 draft');
        await editor.locator('[class*="contentTextarea_"]').fill('B13 local draft, do not send');
        await editor.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-editor.png`) });
        await editor.getByRole('button', { name: 'Cancel', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
        if (mode !== 'desktop') await page.getByRole('button', { name: 'Custom Expert', exact: true }).filter({ visible: true }).waitFor();
      } else if (phase === 'chips') {
        const chip = bar.locator('[class*="sdkChip_"]');
        if (mode === 'phone') assert.equal(await chip.count(), 0);
        else {
          await chip.waitFor();
          const rest = await chip.evaluate(el => ({ bg: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderTopColor }));
          assert.deepEqual(rest, { bg: 'rgba(0, 0, 0, 0)', border: 'rgba(0, 0, 0, 0)' });
          await chip.focus(); await chip.press('Enter');
          const picker = page.locator('[class*="modelPicker_"][role="dialog"]'); await picker.waitFor();
          await picker.getByRole('combobox').waitFor();
          await picker.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-native.png`) });
          await chip.press('Escape'); await picker.waitFor({ state: 'hidden' });
          const api = `${origin}/api/proxy-profiles?instance=${view.instanceKey}`;
          const state = await (await page.request.get(api)).json();
          const response = await page.request.post(api, { data: { ...state, active: 'b13', profiles: [...state.profiles.filter(p => p.id !== 'b13'), {
            id: 'b13', name: 'B13 source', baseURL: 'https://fixture.invalid/v1', apiKey: 'fixture-only', activeModel: 'fixture-model', wireApi: 'responses',
          }] } });
          assert.equal(response.status(), 200, await response.text());
          await page.reload();
          const proxy = bar.locator('[class*="proxyChip_"]'); await proxy.waitFor();
          await page.mouse.move(0, 0); await page.waitForTimeout(250);
          assert.deepEqual(await proxy.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderTopColor]), ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
          await proxy.hover(); await page.waitForTimeout(250);
          assert.notEqual(await proxy.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
          await proxy.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-proxy-hover.png`) });
          await proxy.focus(); await proxy.press('Enter');
          const modal = mode === 'pad'
            ? page.locator('[class*="mobileDrawerOverlayVisible_"]').filter({ hasText: 'B13 source' })
            : page.getByRole('dialog').filter({ hasText: 'B13 source' });
          await modal.waitFor();
          await modal.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-proxy-dialog.png`) });
          await modal.getByRole('button', { name: 'Close', exact: true }).click();
        }
      } else if (phase === 'shortcuts') {
        await bar.getByTitle(mode === 'desktop' ? 'Quick settings' : 'More', { exact: true }).click();
        const menu = bar.locator('[class*="plusMenu_"]').filter({ visible: true }).first(); await menu.waitFor();
        const lightning = menu.locator('svg polygon[points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"]');
        assert.ok(await lightning.count() > 0);
        assert.equal(await menu.locator('svg circle[cx="9"][cy="7"]').count(), 0);
        await menu.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-menu.png`), animations: 'disabled' });
      } else if (phase.startsWith('dropdown')) {
        await page.locator('[class*="logoWrap_"]').first().hover();
        const menu = page.locator('.ant-dropdown-menu').filter({ visible: true }).first(); await menu.waitFor();
        const item = menu.locator('.ant-dropdown-menu-item').first();
        // Exercise the real Dropdown selected-state CSS; current product menus do not select rows.
        await item.evaluate(el => el.classList.add('ant-dropdown-menu-item-selected'));
        await page.waitForTimeout(250); // Antd transitions selected-state colors.
        const color = await item.evaluate(el => getComputedStyle(el).color);
        if (themeColor === 'dark' && phase === 'dropdown-before') assert.notEqual(color, 'rgb(255, 255, 255)');
        else assert.equal(color, themeColor === 'light' ? 'rgb(9, 105, 218)' : 'rgb(255, 255, 255)');
        console.log(JSON.stringify({ engine, themeColor, selectedStateInjected: true, selectedColor: color }));
        await menu.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-selected-state.png`), animations: 'disabled' });
      }
      await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}.png`), animations: 'disabled' });
      assert.deepEqual(errors, []);
      results.push({ engine, version: browser.version(), mode, themeColor, pageErrors: errors, phase, ...caseChecks });
      console.log(JSON.stringify({ engine, mode, themeColor, phase, passed: true }));
      await page.close();
    }
    await browser.close(); browser = null;
  }
  writeFileSync(join(out.pathname, 'result.json'), JSON.stringify({ root, port, appRoot: appRoot.pathname, results, externalModelRequests: 0 }, null, 2) + '\n');
  console.log(JSON.stringify({ root, port, cases: results.length, externalModelRequests: 0 }));
} catch (error) {
  if (browser) { const page = browser.contexts()[0]?.pages()[0]; if (page) { console.error((await page.locator('body').innerText()).slice(-1800)); await page.screenshot({ path: join(out.pathname, 'failure.png') }); } }
  throw error;
} finally {
  await browser?.close(); await sdk.stopSession(); await server.stopViewer();
  interceptor._stopProxyProfileWatchForTests(); await interceptor.closeLogV2Writes();
}
process.exit(0);
