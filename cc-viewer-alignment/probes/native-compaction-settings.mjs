// Real Codex config/read in an isolated CODEX_HOME; no thread or model requests.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCodexAppServerClient } from '../../packages/app/lib/codex-appserver-client.js';
import { readProjectCompactionConfig, saveProjectCompactionConfig } from '../../packages/app/lib/project-compaction-config.js';
const root = mkdtempSync(join(tmpdir(), 'cxv-native-compaction-settings-'));
const cwd = join(root, 'project'), home = join(root, 'codex');
mkdirSync(join(cwd, '.git'), { recursive: true }); mkdirSync(home);
const globalRaw = `model_auto_compact_token_limit = 100000\n[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`;
writeFileSync(join(home, 'config.toml'), globalRaw);
const codexPath = process.argv[2] || 'codex';
const env = { ...process.env, CODEX_HOME: home, HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9' };
async function native(args = []) {
  const client = createCodexAppServerClient({ codexPath, cwd, env, args });
  try {
    await client.request('initialize', { clientInfo: { name: 'cxv_compaction_settings', version: '1' }, capabilities: { experimentalApi: true } });
    client.notify('initialized');
    const result = await client.request('config/read', { cwd, includeLayers: true });
    return { tokenLimit: result.config.model_auto_compact_token_limit,
      origin: result.origins.model_auto_compact_token_limit?.name?.type,
      disabledProject: result.layers?.find(layer => layer.name.type === 'project')?.disabledReason || null };
  } finally { await client.stop(); }
}
const inherited = await native(); assert.equal(inherited.tokenLimit, 100000);
let settings = saveProjectCompactionConfig(cwd, { ...readProjectCompactionConfig(cwd), tokenLimit: 50000 });
const project = await native(); assert.equal(project.tokenLimit, 50000); assert.equal(project.origin, 'project');
const overridden = await native(['-c', 'model_auto_compact_token_limit=40000']); assert.equal(overridden.tokenLimit, 40000);
settings = saveProjectCompactionConfig(cwd, { ...settings, tokenLimit: null });
const reset = await native(); assert.equal(reset.tokenLimit, 100000); assert.equal(reset.origin, 'user');
assert.equal(readFileSync(join(home, 'config.toml'), 'utf8'), globalRaw);
const result = { root, version: execFileSync(codexPath, ['--version'], { encoding: 'utf8' }).trim(), inherited, project, overridden, reset,
  globalConfigUnchanged: true, externalModelRequests: 0, threadOrTurnStarted: false };
writeFileSync(join(root, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
