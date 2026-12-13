import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { Writable } from 'node:stream';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
const isolatedConfig = await mkdtemp(join(tmpdir(), 'cxv-update-config-'));
process.env.CODEX_HOME = isolatedConfig;
after(() => rm(isolatedConfig, { recursive: true, force: true }));
const { UpdateJob, buildNpmInstallCommand, downloadRelease, resolveNpmInstallRoot, verifyDigest, runInstallProcess, installStagedUpdate, UPDATE_STATE_FILE, RESTART_READY_FILE } = await import('../lib/update-job.js');
const { getCurrentVersion } = await import('../lib/updater.js');

const VERSION = getCurrentVersion().split('.').map(Number).map((part, i) => i === 2 ? part + 1 : part).join('.');
const TARBALL_URL = `https://registry.npmjs.org/cx-viewer/-/cx-viewer-${VERSION}.tgz`;
function release(content) {
  return { version: VERSION, dist: { tarball: TARBALL_URL, integrity: `sha512-${createHash('sha512').update(content).digest('base64')}` } };
}
function response(content, total = true) {
  return { ok: true, status: 200, headers: { get: () => total ? String(content.length) : null }, body: (async function* () { yield content.subarray(0, 2); yield content.subarray(2); })() };
}
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ccv-update-job-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return await realpath(dir);
}
async function fakeRoot(t) {
  const root = await temp(t);
  await mkdir(join(root, 'cx-viewer'));
  await writeFile(join(root, 'cx-viewer', 'package.json'), JSON.stringify({ version: VERSION }));
  await writeFile(join(root, 'cx-viewer', 'cli.js'), '#!/usr/bin/env node\n');
  return root;
}

describe('update-job release verification', () => {
  it('verifies supported registry digests and rejects a mismatch', () => {
    const content = Buffer.from('package');
    assert.equal(verifyDigest(content, release(content).dist), true);
    assert.equal(verifyDigest(content, release(Buffer.from('other')).dist), false);
    assert.equal(verifyDigest(content, {}), false);
    assert.equal(verifyDigest(content, { integrity: 'sha1-abc' }), false);
  });
  it('streams real byte progress, supports unknown lengths, and verifies the file', async (t) => {
    const content = Buffer.from('package-content');
    const progress = [];
    const dir = await temp(t);
    const file = await downloadRelease({ release: release(content), directory: dir, fetchImpl: async () => response(content), onProgress: (p) => progress.push(p) });
    assert.equal(await readFile(file, 'utf8'), content.toString());
    assert.deepEqual(progress.at(-1), { downloaded: content.length, total: content.length });
    await assert.rejects(() => downloadRelease({ release: release(Buffer.from('bad')), directory: dir, fetchImpl: async () => response(content) }), { code: 'integrity_mismatch' });
    assert.deepEqual((await readdir(dir)).filter(name => name.endsWith('.tgz')), [file.split('/').at(-1)]);
    const noLength = await downloadRelease({ release: release(content), directory: dir, fetchImpl: async () => response(content, false) });
    assert.equal(await readFile(noLength, 'utf8'), content.toString());
  });
  it('downloads through real redirects while retaining integrity, timeout and cleanup checks', async (t) => {
    const content = Buffer.from('package-via-registry-cdn');
    const server = createServer((req, res) => {
      if (req.url === '/registry') { res.writeHead(302, { Location: '/cdn' }); res.end(); }
      else if (req.url === '/cdn') { res.writeHead(307, { Location: '/package.tgz' }); res.end(); }
      else if (req.url === '/loop') { res.writeHead(302, { Location: '/loop' }); res.end(); }
      else if (req.url === '/slow') { /* The download's AbortSignal must end this request. */ }
      else { res.writeHead(200, { 'Content-Length': content.length }); res.end(content); }
    });
    t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const dir = await temp(t);
    // Keep production metadata validation intact; only substitute the network
    // destination so redirects are exercised without contacting a registry.
    const localFetch = path => (url, options) => {
      assert.equal(url, TARBALL_URL);
      return fetch(base + path, options);
    };
    const file = await downloadRelease({ release: release(content), directory: dir, fetchImpl: localFetch('/registry') });
    assert.deepEqual(await readFile(file), content);
    await rm(file);
    await assert.rejects(() => downloadRelease({ release: release(Buffer.from('wrong digest')), directory: dir,
      fetchImpl: localFetch('/registry') }), { code: 'integrity_mismatch' });
    await assert.rejects(() => downloadRelease({ release: release(content), directory: dir,
      fetchImpl: localFetch('/loop') }), /fetch failed/);
    await assert.rejects(() => downloadRelease({ release: release(content), directory: dir,
      fetchImpl: localFetch('/slow'), timeoutMs: 500 }), { name: 'AbortError' });
    assert.deepEqual(await readdir(dir), [], 'failed downloads must not leave partial packages');
  });
  it('returns a bounded error when the package file cannot be opened', async (t) => {
    const dir = await temp(t);
    const name = 'file-open-failed';
    await mkdir(join(dir, `cx-viewer-${name}.tgz`));
    const content = Buffer.from('package');
    const result = await Promise.race([
      downloadRelease({ release: release(content), directory: dir, fetchImpl: async () => response(content), uuid: () => name }).then(() => null, err => err),
      new Promise(resolve => setTimeout(() => resolve('timeout'), 2000)),
    ]);
    assert.equal(result?.code, 'EEXIST', 'the failed download must reject instead of hanging');
    assert.deepEqual(await readdir(dir), [`cx-viewer-${name}.tgz`]);
  });
  it('rejects a disk-write failure without an unhandled rejection', async (t) => {
    const dir = await temp(t);
    const content = Buffer.from('package');
    const error = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    const unhandled = [];
    const listener = err => unhandled.push(err);
    process.on('unhandledRejection', listener);
    t.after(() => process.off('unhandledRejection', listener));
    await assert.rejects(() => downloadRelease({
      release: release(content), directory: dir, fetchImpl: async () => response(content),
      openImpl: async () => ({ createWriteStream: () => new Writable({ write(chunk, encoding, callback) { callback(error); } }), close: async () => {} }),
    }), { code: 'ENOSPC' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(unhandled, []);
    assert.deepEqual(await readdir(dir), []);
  });
  it('rejects non-registry URLs before opening a file', async () => {
    await assert.rejects(() => downloadRelease({ release: { dist: { tarball: 'https://example.com/a.tgz' } }, directory: join(tmpdir(), randomUUID()) }), { code: 'invalid_release' });
  });
  it('uses fixed argv on POSIX and a literal command string on Windows', () => {
    const posix = buildNpmInstallCommand('/tmp/pkg.tgz', { platform: 'darwin' });
    assert.equal(posix.cmd, 'npm');
    assert.ok(posix.args.includes('/tmp/pkg.tgz'));
    assert.equal(posix.options.shell, undefined);
    const win = buildNpmInstallCommand('C:\\tmp\\a b\\pkg.tgz', { platform: 'win32', env: {} });
    assert.equal(win.cmd, 'cmd.exe');
    assert.equal(win.args[3].startsWith('""npm" "install"'), true);
    assert.equal(win.args[3].endsWith('"'), true);
    assert.equal(win.options.windowsVerbatimArguments, true);
  });
  it('only permits a package rooted in the active npm global directory', async (t) => {
    const root = await fakeRoot(t);
    assert.equal(await resolveNpmInstallRoot({ rootImpl: () => root, packageRoot: join(root, 'cx-viewer') }), await realpath(root));
    await assert.rejects(() => resolveNpmInstallRoot({ rootImpl: () => root, packageRoot: tmpdir() }), { code: 'unsupported_layout' });
  });
});

describe('UpdateJob state machine', () => {
  it('orders update snapshots even when several transitions share a millisecond', (t) => {
    t.mock.method(Date, 'now', () => 1000);
    const job = new UpdateJob({ disableRestore: true });
    job.setState({ status: 'downloading' });
    const early = job.getState();
    job.setState({ status: 'error' });
    assert.ok(job.getState().updatedAt > early.updatedAt);
  });
  it('checks, reports byte progress and stages a verified download without mutating the live package', async (t) => {
    const content = Buffer.from('package');
    const root = await fakeRoot(t);
    const progress = [];
    const job = new UpdateJob({ disableRestore: true,
      checkImpl: async () => ({ status: 'available', currentVersion: getCurrentVersion(), remoteVersion: VERSION, release: release(content) }),
      hasOtherInstanceImpl: async () => false,
      resolveRootImpl: async () => root,
      downloadImpl: async ({ directory, onProgress }) => { await mkdir(directory, { recursive: true }); onProgress({ downloaded: 3, total: 7 }); await new Promise(resolve => setTimeout(resolve, 20)); onProgress({ downloaded: 7, total: 7 }); return join(directory, 'pkg.tgz'); },
    });
    job.subscribe(s => progress.push(s.status));
    assert.equal((await job.check()).status, 'available');
    const concurrent = job.start();
    while (job.getState().status !== 'downloading') await new Promise(resolve => setTimeout(resolve, 1));
    assert.equal((await job.start()).status, 'downloading');
    assert.equal((await concurrent).status, 'restart_required');
    assert.ok(!progress.includes('installing'));
    assert.ok(UPDATE_STATE_FILE.startsWith(isolatedConfig), 'test config is isolated');
    t.after(() => rm(UPDATE_STATE_FILE, { force: true }));
    const staged = JSON.parse(await readFile(UPDATE_STATE_FILE, 'utf8'));
    assert.equal(staged.version, VERSION);
    assert.equal(staged.root, await realpath(root));
    assert.equal(job.getState().version, VERSION);
  });
  it('requires explicit force around a running peer and keeps verifying the download', async (t) => {
    const root = await fakeRoot(t);
    const bytes = Buffer.from('verified package');
    let probes = 0;
    let downloads = 0;
    const job = new UpdateJob({ disableRestore: true, resolveRootImpl: () => root,
      hasOtherInstanceImpl: async () => { probes++; return true; },
      fetchImpl: async () => { downloads++; return response(bytes); },
    });
    job.setState({ status: 'available', version: VERSION, release: release(bytes) });
    assert.equal((await job.start({ force: 'true' })).errorCode, 'another_instance');
    assert.equal(downloads, 0);
    assert.equal((await job.start({ force: true })).status, 'restart_required');
    assert.equal(job.getState().errorCode, null);
    assert.equal(probes, 1);
    assert.equal(downloads, 1);
    const pending = JSON.parse(await readFile(UPDATE_STATE_FILE, 'utf8'));
    assert.deepEqual(await readFile(pending.tarballPath), bytes);
    t.after(() => Promise.all([rm(UPDATE_STATE_FILE, { force: true }), rm(pending.tarballPath, { force: true })]));
  });
  it('locks before asynchronous preparation and rejects duplicate starts', async (t) => {
    let resolveRoot;
    const pendingRoot = new Promise(resolve => { resolveRoot = resolve; });
    const job = new UpdateJob({ disableRestore: true, hasOtherInstanceImpl: async () => false, resolveRootImpl: () => pendingRoot, downloadImpl: async () => { const file = join(dirname(UPDATE_STATE_FILE), 'pending.tgz'); await mkdir(dirname(file), { recursive: true }); await writeFile(file, 'package'); return file; } });
    job.setState({ status: 'available', version: VERSION, release: release(Buffer.from('x')) });
    const first = job.start();
    assert.equal((await job.start()).status, 'downloading');
    assert.equal(job.getState().status, 'downloading');
    const root = await fakeRoot(t);
    job.options.verifyRoot = join(root, 'cx-viewer');
    resolveRoot(root);
    assert.equal((await first).status, 'restart_required');
  });
  it('does not accept an npm exit alone as a successful update', async (t) => {
    const root = await fakeRoot(t);
    const file = join(dirname(UPDATE_STATE_FILE), 'test.tgz');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'package');
    await writeFile(join(root, 'cx-viewer', 'package.json'), JSON.stringify({ version: getCurrentVersion() }));
    await assert.rejects(() => installStagedUpdate({ version: VERSION, tarballPath: file, root, dist: { shasum: createHash('sha1').update('package').digest('hex') } }, { installImpl: async () => {}, resolveRootImpl: async () => root, cliPath: join(root, 'cx-viewer', 'cli.js') }), /Installed version could not be verified/);
  });
  it('revalidates the active root, CLI location, ownership and version before installing', async (t) => {
    const root = await fakeRoot(t);
    const file = join(dirname(UPDATE_STATE_FILE), 'guards.tgz');
    const dist = { shasum: createHash('sha1').update('package').digest('hex') };
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'package');
    t.after(() => rm(file, { force: true }));
    const config = { version: VERSION, tarballPath: file, root, dist, pid: process.pid };
    let called = 0;
    const options = { installImpl: async () => { called++; }, resolveRootImpl: async () => root, cliPath: join(root, 'cx-viewer', 'cli.js') };
    await assert.rejects(() => installStagedUpdate(config, { ...options, resolveRootImpl: async () => dirname(root) }), { code: 'unsupported_layout' });
    const otherCli = join(root, 'other-cli.js');
    await writeFile(otherCli, '#!/usr/bin/env node\n');
    await assert.rejects(() => installStagedUpdate(config, { ...options, cliPath: otherCli }), { code: 'unsupported_layout' });
    await assert.rejects(() => installStagedUpdate({ ...config, pid: process.pid }, { ...options, ownerPid: 99999999 }), { code: 'another_instance' });
    await assert.rejects(() => installStagedUpdate({ ...config, version: getCurrentVersion() }, options), { code: 'not_newer' });
    assert.equal(called, 0);
  });
  it('restores a pending update but does not resurrect a completed one', async (t) => {
    t.after(() => rm(UPDATE_STATE_FILE, { force: true }));
    const file = join(dirname(UPDATE_STATE_FILE), 'restore.tgz');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'package');
    await writeFile(UPDATE_STATE_FILE, JSON.stringify({ version: VERSION, tarballPath: file, root: dirname(file) }));
    assert.equal(new UpdateJob().getState().status, 'restart_required');
    await writeFile(UPDATE_STATE_FILE, JSON.stringify({ status: 'completed', version: VERSION }));
    assert.equal(new UpdateJob().getState().status, 'idle');
  });
  it('runs a real child and captures exit status, output, and timeouts', async () => {
    let log = '';
    await assert.rejects(() => runInstallProcess({ cmd: process.execPath, args: ['-e', 'process.stderr.write("diagnostic"); process.exit(9)'], options: {} }, { onLog: (text) => { log += text; } }), /npm install failed \(9\)/);
    assert.ok(log.includes('diagnostic'));
    let killed = false;
    await assert.rejects(() => runInstallProcess({ cmd: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], options: {} }, { timeoutMs: 20, killTreeImpl: (child) => { killed = true; child.kill('SIGKILL'); } }), /Installation timed out/);
    assert.equal(killed, true);
  });
  it('clears stale release metadata when a recheck finds no update', async () => {
    let result = { status: 'available', remoteVersion: VERSION, release: release(Buffer.from('x')) };
    const job = new UpdateJob({ disableRestore: true, checkImpl: async () => result });
    await job.check();
    result = { status: 'latest', remoteVersion: VERSION };
    await job.check();
    assert.equal(job.getState().status, 'latest');
    assert.equal(job.getState().version, null);
    assert.equal((await job.start()).status, 'latest');
  });
  it('exposes failures as retryable state and supports retry', async (t) => {
    const root = await fakeRoot(t);
    let attempts = 0;
    const job = new UpdateJob({ disableRestore: true, hasOtherInstanceImpl: async () => false, checkImpl: async () => ({ status: 'available', remoteVersion: VERSION, release: release(Buffer.from('x')) }), resolveRootImpl: async () => root, downloadImpl: async () => { attempts++; throw new Error('offline'); } });
    await job.check();
    assert.equal((await job.start()).status, 'error');
    job.options.downloadImpl = async () => '/tmp/pkg.tgz';
    job.options.runProcessImpl = async () => {};
    assert.equal((await job.start()).status, 'restart_required');
    assert.equal(attempts, 1);
  });
});

 it('preserves an existing file if exclusive creation fails', async (t) => {
   const dir = await temp(t); const file = join(dir, 'cx-viewer-existing.tgz');
   await writeFile(file, 'existing data');
   await assert.rejects(() => downloadRelease({ release: release(Buffer.from('new')), directory: dir, uuid: () => 'existing' }), { code: 'EEXIST' });
   assert.equal(await readFile(file, 'utf8'), 'existing data');
 });
 it('does not claim staging owned by another live process', async (t) => {
   const { spawn } = await import('node:child_process');
   const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
   t.after(() => { child.kill(); });
   await mkdir(dirname(UPDATE_STATE_FILE), { recursive: true });
   await writeFile(UPDATE_STATE_FILE, JSON.stringify({ version: VERSION, tarballPath: '/unused', root: '/unused', pid: child.pid }));
   const root = await fakeRoot(t);
   const job = new UpdateJob({ resolveRootImpl: () => root,
     downloadImpl: async () => assert.fail('a staged update already has a live owner') });
   assert.equal(job.getState().errorCode, 'update_owned');
   job.setState({ status: 'available', version: VERSION, release: release(Buffer.from('package')) });
   assert.equal((await job.start({ force: true })).errorCode, 'update_owned');
   assert.equal(JSON.parse(await readFile(UPDATE_STATE_FILE)).pid, child.pid);

   const formerOwner = 99999999;
   await writeFile(UPDATE_STATE_FILE, JSON.stringify({ version: VERSION, tarballPath: '/unused', root, pid: formerOwner }));
   await writeFile(RESTART_READY_FILE, JSON.stringify({ ownerPid: formerOwner, version: VERSION, pid: child.pid }));
   t.after(() => Promise.all([rm(UPDATE_STATE_FILE, { force: true }), rm(RESTART_READY_FILE, { force: true })]));
   assert.equal((await job.start({ force: true })).errorCode, 'update_owned');
   assert.equal(JSON.parse(await readFile(UPDATE_STATE_FILE)).pid, formerOwner);
 });
 it('installs and verifies a synthetic package using real offline npm in an owned prefix', async (t) => {
   const { execFileSync } = await import('node:child_process');
   const prefix = await temp(t); const root = join(prefix, 'lib', 'node_modules');
   const source = join(prefix, 'source', 'package'); await mkdir(source, { recursive: true });
   await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'cx-viewer', version: VERSION, bin: { cxv: 'cli.js' } }));
   await writeFile(join(source, 'cli.js'), '#!/usr/bin/env node\nconsole.log("owned update fixture");\n');
   await mkdir(join(root, 'cx-viewer'), { recursive: true });
   await writeFile(join(root, 'cx-viewer', 'cli.js'), '#!/usr/bin/env node\n');
   await writeFile(join(root, 'cx-viewer', 'package.json'), JSON.stringify({ name: 'cx-viewer', version: getCurrentVersion() }));
   const archive = join(prefix, 'synthetic.tgz');
   execFileSync('tar', ['-czf', archive, '-C', dirname(source), 'package']);
   const bytes = await readFile(archive); const directory = dirname(UPDATE_STATE_FILE);
   const tarballPath = await downloadRelease({ release: release(bytes), directory, fetchImpl: async () => response(bytes) });
   await installStagedUpdate({ version: VERSION, tarballPath, root, dist: release(bytes).dist }, {
     resolveRootImpl: async () => root, cliPath: join(root, 'cx-viewer', 'cli.js'), log: () => {},
     installImpl: command => runInstallProcess({ ...command, args: [...command.args, '--offline', '--ignore-scripts', '--cache=' + join(prefix, 'cache')] }),
   });
   assert.equal(JSON.parse(await readFile(join(root, 'cx-viewer', 'package.json'))).version, VERSION);
   assert.equal(execFileSync(process.execPath, [join(prefix, 'bin', 'cxv')], { encoding: 'utf8' }).trim(), 'owned update fixture');
   await rm(tarballPath);
 });
