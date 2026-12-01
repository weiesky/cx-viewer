// Pack and install this working tree into a new prefix; never updates the global installation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const root = realpathSync(mkdtempSync(join(tmpdir(), 'cxv-b13-artifact-')));
const app = new URL('../../packages/app/', import.meta.url).pathname;
const env = { ...process.env, npm_config_cache: join(root, 'npm-cache') };
const [pack] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', root], { cwd: app, env, encoding: 'utf8' }));
const tarball = join(root, pack.filename), unpack = join(root, 'unpack'), prefix = join(root, 'install');
mkdirSync(unpack); mkdirSync(prefix);
execFileSync('tar', ['-xzf', tarball, '-C', unpack]);
execFileSync('npm', ['install', '--prefix', prefix, '--omit=dev', '--no-audit', '--no-fund', '--package-lock=false', tarball], { env, stdio: 'inherit' });
const installed = join(prefix, 'node_modules/cx-viewer');
for (const file of pack.files) {
  assert.deepEqual(readFileSync(join(installed, file.path)), readFileSync(join(unpack, 'package', file.path)), file.path);
  assert.deepEqual(readFileSync(join(app, file.path)), readFileSync(join(installed, file.path)), `source:${file.path}`);
}
const home = join(root, 'home'); mkdirSync(home);
const cliEnv = { ...env, HOME: home, CODEX_HOME: join(home, 'codex'), CXV_LOG_DIR: join(root, 'logs') };
const version = execFileSync(join(prefix, 'node_modules/.bin/cxv'), ['--version'], { env: cliEnv, encoding: 'utf8' }).trim();
assert.match(version, /1\.2\.0/);
assert.ok(createRequire(join(installed, 'package.json')).resolve('@cxv/core/ultraplanTemplates').startsWith(installed));
const result = { root, installed, version, filesByteIdentical: pack.files.length, packageVersion: JSON.parse(readFileSync(join(installed, 'package.json'))).version,
  sha256: createHash('sha256').update(readFileSync(tarball)).digest('hex'), globalInstallationChanged: false };
writeFileSync('/tmp/cxv-b13-installed-artifact.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
