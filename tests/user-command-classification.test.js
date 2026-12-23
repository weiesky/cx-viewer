import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyUserContent } from '../packages/app/src/utils/contentFilter.js';

test('command metadata is classified without throwing or hiding the accompanying user text', () => {
  const user = { type: 'text', text: 'Please inspect the changed files.' };
  const result = classifyUserContent([
    { type: 'text', text: '<command-message>review</command-message>\n<command-name>review</command-name>' },
    user,
  ]);
  assert.deepEqual(result.commands, ['/review']);
  assert.deepEqual(result.textBlocks, [user]);
});

test('slash arguments keep markup and newlines without borrowing from sibling blocks', () => {
  const { commands, textBlocks } = classifyUserContent([
    { type: 'text', text: '<command-message>clear</command-message><command-name>/clear</command-name><command-args> </command-args>' },
    { type: 'text', text: '<command-message>review</command-message><command-name>review</command-name><command-args>  a < b\n  Array<T>  </command-args>' },
    { type: 'text', text: '<command-args>orphan</command-args>' },
  ]);
  assert.deepEqual(commands, ['/clear', '/review a < b\n  Array<T>']);
  assert.deepEqual(textBlocks, []);
});
