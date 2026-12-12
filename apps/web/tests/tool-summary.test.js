import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getToolSummary } from '../src/utils/toolSummary.js';

test('summarizes native Codex tools using their recorded inputs', () => {
  assert.equal(getToolSummary('shell_command', { command: 'ls -l\nprintf done' }), 'ls -l');
  assert.equal(getToolSummary('exec_command', '{"cmd":"git status"}'), 'git status');
  assert.equal(getToolSummary('view_image', { path: '/a/b/c/d.png' }), '…/b/c/d.png');
  assert.equal(getToolSummary('web_search', { query: 'local  fixtures' }), 'local fixtures');
});

test('leaves partial payloads and unknown arguments out of collapsed pills', () => {
  assert.equal(getToolSummary('shell_command', '{"command":'), null);
  assert.equal(getToolSummary('fixture.tool', { opaque: 'fixture value' }), null);
  assert.equal(getToolSummary('WebSearch', { query: 'bounded\u202e value' }), 'bounded value');
});
