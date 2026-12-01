// No product scripts. Distinguish a direct unload fetch from a deferred UI task.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
const { webkit, chromium } = await import(process.env.CXV_PLAYWRIGHT_MODULE || 'playwright');
const server = createServer((req, res) => {
  if (req.url.startsWith('/read')) { res.end('ok'); return; }
  res.setHeader('content-type', 'text/html');
  const deferred = req.url.includes('deferred');
  res.end(`<script>
    addEventListener('unhandledrejection', () => console.log('UNHANDLED'));
    const read = () => fetch('/read').catch(() => console.log('CAUGHT'));
    const channel = new MessageChannel(); channel.port1.onmessage = read;
    addEventListener('beforeunload', ${deferred ? "() => channel.port2.postMessage('read')" : 'read'});
  </script>Plain lifecycle fixture`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const results = [];
try {
  for (const [engine, type] of [['webkit', webkit], ['chromium', chromium]]) {
    const browser = await type.launch({ headless: true, ...(engine === 'chromium' ? { channel: 'chrome' } : {}) });
    try {
      for (const kind of ['direct', 'deferred']) {
        const page = await browser.newPage(), errors = [], messages = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => messages.push(message.text()));
        await page.goto(`http://127.0.0.1:${server.address().port}/?${kind}`);
        for (let n = 0; n < 4; n++) await page.reload();
        assert.equal(messages.filter(value => value === 'UNHANDLED').length, 0);
        if (engine === 'webkit' && kind === 'deferred') {
          assert.equal(errors.length, 4);
          assert.equal(messages.filter(value => value === 'CAUGHT').length, 4);
          assert.ok(errors.every(error => error.endsWith('/read due to access control checks.')));
        } else assert.deepEqual(errors, []);
        results.push({ engine, version: browser.version(), kind, reloads: 4, errors, messages });
        await page.close();
      }
    } finally { await browser.close(); }
  }
} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
writeFileSync('/tmp/cxv-b17-unload-minimal.json', JSON.stringify({ noProductCode: true, externalRequests: 0, results }, null, 2) + '\n');
console.log(JSON.stringify(results));
