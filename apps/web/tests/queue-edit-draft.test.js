import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLocalUltraplan } from '@cxv/core/ultraplanTemplates';
import { buildEditedQueueText, parseQueuedPromptForEdit, summarizeQueuedPromptForDisplay } from '../src/utils/queueEditDraft.js';

test('queued prompt editor round-trips quotes, paths and slash command placement', () => {
  const path = '/tmp/cx-viewer-uploads/a report.pdf';
  for (const text of [`> quote\n\n"${path}" task`, `/review "${path}"`, 'A literal "/tmp/report.pdf" in prose']) {
    assert.equal(buildEditedQueueText(parseQueuedPromptForEdit(text)), text);
  }
  const { body, attachments, isUltraplan } = summarizeQueuedPromptForDisplay(`"${path}" task`);
  assert.equal(body, 'task');
  assert.deepEqual(attachments, [{ path, name: 'a report.pdf', isImage: false }]);
  assert.equal(isUltraplan, false);
});

test('queue editing recognizes the native UltraPlan wrapper without exposing its instructions in the bubble', () => {
  const image = '/tmp/cx-viewer-uploads/task.png';
  const text = buildLocalUltraplan(`"${image}" inspect the image`, 'codeExpert');
  const draft = parseQueuedPromptForEdit(text);
  assert.equal(draft.mode, 'ultraplan');
  assert.equal(buildEditedQueueText(draft), text);
  assert.deepEqual(summarizeQueuedPromptForDisplay(text), {
    isUltraplan: true, body: 'inspect the image', attachments: [{ path: image, name: 'task.png', isImage: true }],
  });
});
