import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse } from 'smol-toml';
import { getCodexConfigPath, updateTopLevelTomlValues } from './codex-config.js';
import { atomicWriteFile } from './logger-install.js';
import { withFileLockSync } from './log-v2/storage.js';
import { canonicalPath } from './canonical-path.js';

const KEY = 'model_auto_compact_token_limit';
const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
function stat(path) {
  try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
function location(cwd) {
  const root = realpathSync(cwd), dir = join(root, '.codex'), file = join(dir, 'config.toml');
  const globalFile = canonicalPath(getCodexConfigPath());
  if (file === globalFile) throw fail('GLOBAL_COMPACTION_CONFIG_FORBIDDEN', 403);
  const parent = stat(dir), entry = stat(file);
  if (parent && (!parent.isDirectory() || parent.isSymbolicLink())
      || entry && (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1 || entry.size > 1024 * 1024)) {
    throw fail('UNSAFE_COMPACTION_CONFIG');
  }
  return { dir, file };
}
function read(cwd) {
  const { dir, file } = location(cwd);
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; raw = ''; }
  let config;
  try { config = parse(raw, { integersAsBigInt: 'asNeeded', unsafeKeyBehaviour: 'throw' }); }
  catch { throw fail('INVALID_COMPACTION_CONFIG'); }
  const value = config[KEY];
  if (value !== undefined && !Number.isSafeInteger(value)) throw fail('UNSUPPORTED_COMPACTION_CONFIG');
  return { dir, file, raw, config, tokenLimit: value ?? null,
    revision: createHash('sha256').update(raw).digest('hex') };
}
export function readProjectCompactionConfig(cwd) {
  const { file, tokenLimit, revision } = read(cwd);
  return { file, tokenLimit, revision };
}

// Edit one native project key only. A missing key inherits Codex's configuration
// chain and model defaults; no viewer scheduler, model-name guess or global write.
export function saveProjectCompactionConfig(cwd, { tokenLimit, revision } = {}) {
  if (tokenLimit !== null && (!Number.isSafeInteger(tokenLimit) || tokenLimit < 1)
      || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) throw fail('INVALID_COMPACTION_SETTING', 400);
  const initial = read(cwd);
  if (initial.revision !== revision) throw fail('COMPACTION_CONFIG_CHANGED');
  if (initial.tokenLimit === tokenLimit) return readProjectCompactionConfig(cwd);
  mkdirSync(initial.dir, { recursive: true, mode: 0o700 });
  return withFileLockSync(`${initial.file}.cxv-compact.lock`, () => {
    const current = read(cwd);
    if (current.file !== initial.file || current.revision !== revision) throw fail('COMPACTION_CONFIG_CHANGED');
    const next = updateTopLevelTomlValues(current.raw, { [KEY]: tokenLimit });
    const expected = current.config;
    if (tokenLimit === null) delete expected[KEY]; else expected[KEY] = tokenLimit;
    // Quoted keys or multiline strings may defeat the existing line editor.
    // Reject such files rather than risk changing any other TOML value.
    let parsed;
    try { parsed = parse(next, { integersAsBigInt: 'asNeeded', unsafeKeyBehaviour: 'throw' }); }
    catch { throw fail('UNSUPPORTED_COMPACTION_CONFIG'); }
    if (!isDeepStrictEqual(parsed, expected)) throw fail('UNSUPPORTED_COMPACTION_CONFIG');
    atomicWriteFile(current.file, next);
    return readProjectCompactionConfig(cwd);
  });
}
