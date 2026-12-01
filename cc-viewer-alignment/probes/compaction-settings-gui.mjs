// Run against a task-owned b7-pty-task-fixture derivative, never a user instance.
// Screenshots and raw output stay outside the repository.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const { chromium } = await import(process.env.CXV_PLAYWRIGHT_MODULE || 'playwright');
const f = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const root = mkdtempSync(join(tmpdir(), 'cxv-compaction-settings-gui-'));
const browser = await chromium.launch({ headless: true,
  ...(process.env.CXV_CHROMIUM_PATH ? { executablePath: process.env.CXV_CHROMIUM_PATH } : {}) });
const cases = [], pageErrors = [], checks = {};
let currentPage;
const globalFile = join(f.root, 'codex/config.toml');
const originalGlobal = existsSync(globalFile) ? readFileSync(globalFile, 'utf8') : null;
async function settings(owner = f.owners[0]) {
  const res = await fetch(`${f.url}api/context-compaction?instance=${owner.instanceKey}`);
  assert.equal(res.status, 200); return res.json();
}
async function choose(page, dialog, text) {
  await dialog.locator('.ant-select-selector').click();
  await page.locator('.ant-select-dropdown:visible').getByText(text, { exact: true }).click();
  await page.locator('.ant-select-dropdown:visible').waitFor({ state: 'hidden' });
}
try {
  for (const mode of ['desktop', 'pad', 'phone']) for (const theme of ['light', 'dark']) {
    const preference = await fetch(f.url + 'api/preferences?instance=' + f.owners[0].instanceKey, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ themeColor: theme }) });
    assert.equal(preference.status, 200);
    const context = await browser.newContext({ viewport: mode === 'desktop' ? { width: 1440, height: 1000 } : mode === 'pad' ? { width: 834, height: 1112 } : { width: 390, height: 844 }, locale: 'en-US' });
    const page = await context.newPage(); currentPage = page; page.on('pageerror', e => pageErrors.push(e.message));
    await page.route(/https:\/\/(ipinfo\.io|ipwho\.is|ipapi\.co)/, r => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { country: 'SG', country_code: 'SG' } }));
    await page.goto(f.url + '?instance=' + f.owners[0].instanceKey + (mode === 'phone' ? '&mobile=1' : mode === 'pad' ? '&ipad=1' : ''));
    await page.locator('.xterm-helper-textarea').first().waitFor({ state: 'attached' });
    await page.waitForFunction(theme => document.documentElement.getAttribute('data-theme') === theme, theme);
    for (const host of mode === 'desktop' ? ['terminal', 'composer'] : ['composer']) {
      if (host === 'composer' && mode === 'desktop') await page.getByText('Terminal', { exact: true }).click();
      const open = async () => {
        await page.getByRole('button', { name: mode === 'desktop' ? 'Quick settings' : 'More', exact: true }).click();
        const loaded = page.waitForResponse(r => r.url().includes('/api/context-compaction') && r.request().method() === 'GET');
        await page.getByRole('button', { name: 'Context Compaction', exact: true }).click();
        await loaded;
        const dialog = page.getByRole('dialog', { name: 'Context Compaction Settings' });
        await dialog.getByRole('combobox', { name: 'Threshold mode' }).waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll('.ant-modal')].every(e => !/ant-zoom-(?:enter|appear)/.test(e.className)));
        return dialog;
      };
      let dialog = await open();
      await choose(page, dialog, 'Custom token count');
      await dialog.getByRole('spinbutton').fill('180000');
      const fieldId = await dialog.getByRole('spinbutton').getAttribute('id');
      assert.equal(await page.locator('[id]').evaluateAll((es, id) => es.filter(e => e.id === id).length, fieldId), 1);
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await dialog.getByText('Saved. Applies to newly started sessions.', { exact: true }).waitFor();
      assert.equal((await settings()).tokenLimit, 180000);
      assert.equal((await settings(f.owners[1])).tokenLimit, null);
      const box = await dialog.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= (await page.viewportSize()).width + 1);
      await page.screenshot({ path: join(root, `${mode}-${theme}-${host}.png`) });
      if (mode === 'desktop' && theme === 'light' && host === 'terminal') {
        await dialog.getByRole('spinbutton').fill('190000'); await page.keyboard.press('Escape');
        dialog = await open(); assert.equal(await dialog.getByRole('spinbutton').inputValue(), '180000'); checks.cancelPreservesSaved = true;
        let config = await settings(); writeFileSync(config.file, readFileSync(config.file, 'utf8') + '# external edit\n');
        await dialog.getByRole('spinbutton').fill('200000'); await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await dialog.getByText('Settings changed in another window or tool. Reload before editing.', { exact: true }).waitFor();
        assert.equal((await settings()).tokenLimit, 180000); checks.conflictPreventsOverwrite = true;
        const reloaded = page.waitForResponse(r => r.url().includes('/api/context-compaction') && r.request().method() === 'GET');
        await dialog.getByRole('button', { name: 'Reload', exact: true }).click(); await reloaded;
        await page.waitForFunction(() => document.querySelector('.ant-modal input[role=spinbutton]')?.value === '180000');
        const failure = async route => route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: 'fixture_failure' } }) : route.continue();
        await page.route('**/api/context-compaction*', failure);
        await dialog.getByRole('spinbutton').fill('200000'); await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await dialog.getByText('Save failed. Your draft is preserved; try again.', { exact: true }).waitFor();
        assert.equal(await dialog.getByRole('spinbutton').inputValue(), '200000'); checks.failedSavePreservesDraft = true;
        await page.unroute('**/api/context-compaction*', failure);
      }
      await choose(page, dialog, 'Follow Codex defaults'); await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await dialog.getByText('Saved. Applies to newly started sessions.', { exact: true }).waitFor();
      assert.equal((await settings()).tokenLimit, null); await page.keyboard.press('Escape');
      cases.push({ mode, theme, host, saveResetAndScopeIsolation: true, fitsViewport: true });
    }
    await context.close();
  }
  assert.deepEqual(pageErrors, []);
  assert.equal(existsSync(globalFile) ? readFileSync(globalFile, 'utf8') : null, originalGlobal);
  const result = { root, browser: browser.version(), cases, checks, pageErrors, globalConfigUnchanged: true, fixtureRoot: f.root, fixturePid: f.pid };
  writeFileSync(join(root, 'result.json'), JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result));
} catch (error) {
  if (currentPage && !currentPage.isClosed()) { await currentPage.screenshot({path:join(root,'failure.png')}); console.error(JSON.stringify({root,url:currentPage.url(),body:(await currentPage.locator('body').innerText()).slice(-6000),roles:await currentPage.locator('[role=dialog]').evaluateAll(es=>es.map(e=>({role:e.getAttribute('role'),label:e.getAttribute('aria-labelledby'),hidden:e.getAttribute('aria-hidden'),buttons:[...e.querySelectorAll('button')].map(b=>({text:b.innerText,label:b.getAttribute('aria-label'),role:b.getAttribute('role'),hidden:b.getAttribute('aria-hidden')}))}))),pageErrors})); }
  throw error;
} finally { await browser.close(); }
