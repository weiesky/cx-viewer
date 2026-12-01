import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, linkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readProjectCompactionConfig as read, saveProjectCompactionConfig as save } from '../lib/project-compaction-config.js';
const root = mkdtempSync(join(tmpdir(), 'cxv-project-compact-test-'));
after(() => rmSync(root, { recursive: true, force: true }));
function fixture(name, raw) {
  const cwd = join(root, name); mkdirSync(cwd);
  if (raw !== undefined) { mkdirSync(join(cwd, '.codex')); writeFileSync(join(cwd, '.codex/config.toml'), raw); }
  return cwd;
}
const file = cwd => join(cwd, '.codex/config.toml');
test('default is read-only and does not create a project config; a positive token limit persists and resets', () => {
  const cwd = fixture('new');
  let state = read(cwd); assert.equal(state.tokenLimit, null); assert.equal(existsSync(file(cwd)), false);
  save(cwd, { ...state, tokenLimit: null }); assert.equal(existsSync(file(cwd)), false);
  state = save(cwd, { ...state, tokenLimit: 180000 }); assert.equal(state.tokenLimit, 180000);
  assert.match(readFileSync(file(cwd), 'utf8'), /^model_auto_compact_token_limit = 180000\n$/);
  state = save(cwd, { ...state, tokenLimit: null }); assert.equal(state.tokenLimit, null);
  assert.equal(readFileSync(file(cwd), 'utf8').includes('model_auto_compact_token_limit'), false);
});
test('preserves unrelated TOML values, sections, scope and comments, with no global write', () => {
  const cwd = fixture('preserve', '# header\nmodel = "fixture"\nmodel_auto_compact_token_limit = 10000 # keep this note\nmodel_auto_compact_token_limit_scope = "body_after_prefix"\n[profiles.test]\nmodel_auto_compact_token_limit = 30000\n');
  let state = save(cwd, { ...read(cwd), tokenLimit: 20000 });
  let raw = readFileSync(file(cwd), 'utf8');
  assert.match(raw, /20000 # keep this note/); assert.match(raw, /"body_after_prefix"/); assert.match(raw, /\[profiles.test\]\nmodel_auto_compact_token_limit = 30000/);
  assert.match(raw, /^# header\nmodel = "fixture"/);
  state = save(cwd, { ...state, tokenLimit: null }); raw = readFileSync(file(cwd), 'utf8');
  assert.match(raw, /# keep this note/); assert.equal(read(cwd).tokenLimit, null); assert.match(raw, /= 30000/);
});
test('rejects stale writes from another window or external editor without replacing any content', () => {
  const cwd = fixture('conflict', 'model = "a"\n'), old = read(cwd);
  const current = save(cwd, { ...old, tokenLimit: 50000 });
  assert.throws(() => save(cwd, { ...old, tokenLimit: 70000 }), { code: 'COMPACTION_CONFIG_CHANGED' });
  writeFileSync(file(cwd), 'model = "external"\n');
  assert.throws(() => save(cwd, { ...current, tokenLimit: 70000 }), { code: 'COMPACTION_CONFIG_CHANGED' });
  assert.equal(readFileSync(file(cwd), 'utf8'), 'model = "external"\n');
});
test('rejects malformed files and unsupported quoted-key edits without data loss', () => {
  const bad = fixture('malformed', '[invalid'); assert.throws(() => read(bad), { code: 'INVALID_COMPACTION_CONFIG' });
  assert.equal(readFileSync(file(bad), 'utf8'), '[invalid');
  const quoted = fixture('quoted', '"model_auto_compact_token_limit" = 42\n');
  assert.throws(() => save(quoted, { ...read(quoted), tokenLimit: 100 }), { code: 'UNSUPPORTED_COMPACTION_CONFIG' });
  assert.equal(readFileSync(file(quoted), 'utf8'), '"model_auto_compact_token_limit" = 42\n');
});
test('rejects invalid token counts and invalid revisions', () => {
  const cwd = fixture('invalid'), state = read(cwd);
  for (const tokenLimit of [undefined, 0, -1, 1.2, '50000', true, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => save(cwd, { ...state, tokenLimit }), { code: 'INVALID_COMPACTION_SETTING' });
  }
  assert.throws(() => save(cwd, { tokenLimit: 100, revision: 'old' }), { code: 'INVALID_COMPACTION_SETTING' });
  assert.equal(existsSync(file(cwd)), false);
});
test('rejects symlink and hard-link targets, including a linked .codex parent', () => {
  const target = fixture('target', 'model = "untouched"\n');
  const parent = fixture('parent'); symlinkSync(join(target, '.codex'), join(parent, '.codex'));
  assert.throws(() => read(parent), { code: 'UNSAFE_COMPACTION_CONFIG' });
  const linked = fixture('linked'); mkdirSync(join(linked, '.codex')); symlinkSync(file(target), file(linked));
  assert.throws(() => read(linked), { code: 'UNSAFE_COMPACTION_CONFIG' });
  const hard = fixture('hard'); mkdirSync(join(hard, '.codex')); linkSync(file(target), file(hard));
  assert.throws(() => read(hard), { code: 'UNSAFE_COMPACTION_CONFIG' });
  assert.equal(readFileSync(file(target), 'utf8'), 'model = "untouched"\n');
});
test('refuses a project target equal to the active global Codex config', () => {
  const cwd = fixture('global'), old = process.env.CODEX_HOME; process.env.CODEX_HOME = join(cwd, '.codex');
  try { assert.throws(() => read(cwd), { code: 'GLOBAL_COMPACTION_CONFIG_FORBIDDEN' }); }
  finally { if (old === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = old; }
});
