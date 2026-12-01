// Requires the task-owned b7-pty-task-fixture.mjs server; never activates a shortcut.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { chromium, webkit } = await import(process.env.CXV_PLAYWRIGHT_MODULE || 'playwright');
const fixture = JSON.parse(readFileSync('/tmp/cxv-b7-pty-task-fixture.json', 'utf8'));
assert.ok(fixture.root.includes('cxv-b7-pty-tasks-') && fixture.nativeProtocolControlled);
const out = new URL('../evidence/B13-terminal-shortcuts-2026-11-30/', import.meta.url);
mkdirSync(out, { recursive: true });
const results = [];
for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await type.launch({ headless: true, ...(engine === 'chromium' ? { channel: 'chrome' } : {}) });
  try {
    for (const mode of ['desktop', 'pad', 'phone']) for (const themeColor of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: mode === 'phone' ? { width: 430, height: 932 } : mode === 'pad' ? { width: 1024, height: 768 } : { width: 1440, height: 1000 } });
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.request.post(`${fixture.url}api/preferences`, { data: { lang: 'en', themeColor, presetShortcuts: [{ id: 'b13', teamName: 'B13 shortcut', description: 'Never send this fixture text' }] } });
      await page.goto(`${fixture.url}?instance=${fixture.owners[0].instanceKey}${mode === 'phone' ? '&mobile=1' : mode === 'pad' ? '&ipad=1' : ''}`);
      try {
        await page.locator('.xterm').first().waitFor();
        let container;
        if (mode === 'phone') {
          container = page.locator('[class*="virtualKeybar_"]').filter({ visible: true }).first();
        } else {
          await page.locator('button[class*="quickSettingsBtn_"]').filter({ visible: true }).click();
          container = page.locator('[class*="presetMenu_"]').filter({ visible: true }).first();
        }
        await container.waitFor();
        await container.locator('svg polygon[points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"]').first().waitFor();
        await page.waitForTimeout(350);
        assert.equal(await container.locator('svg circle[cx="9"][cy="7"]').count(), 0);
        await container.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}-menu.png`) });
        await page.screenshot({ path: join(out.pathname, `${engine}-${mode}-${themeColor}.png`), animations: 'disabled' });
        assert.deepEqual(errors, []);
        results.push({ engine, version: browser.version(), mode, themeColor, pageErrors: errors, passed: true });
        console.log(JSON.stringify(results.at(-1)));
      } catch (error) {
        await page.screenshot({ path: join(out.pathname, 'failure.png') });
        console.error((await page.locator('body').innerText()).slice(-1500));
        throw error;
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
}
writeFileSync(join(out.pathname, 'result.json'), JSON.stringify({ results, fixtureRoot: fixture.root, shortcutActivated: false, themeSyncMayWriteNativeThemeCommand: true, externalModelRequests: 0 }, null, 2) + '\n');
