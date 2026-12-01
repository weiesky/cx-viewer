import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingTasks, taskPreview, serverClockOffset } from '../src/utils/scheduleNav.js';

test('pending navigation excludes paused/running/unknown deadlines and does not mutate the server list', () => {
  const tasks = [{ id: 'later', nextRunAt: 50 }, { id: 'paused', enabled: false, nextRunAt: 1 },
    { id: 'running', running: true, nextRunAt: 2 }, { id: 'soon', enabled: true, nextRunAt: 10 },
    null, {}, { nextRunAt: Infinity }, { nextRunAt: NaN }, { nextRunAt: '3' }];
  const before = tasks.slice();
  assert.deepEqual(pendingTasks(tasks).map(t => t.id), ['soon', 'later']); assert.deepEqual(tasks, before);
  assert.deepEqual(pendingTasks(null), []);
});

test('task previews use summary/full response shapes and keep the baseline one-line limit', () => {
  assert.equal(taskPreview({ promptSummary: 'Summary\nextra', prompt: 'full' }), 'Summary');
  assert.equal(taskPreview({ prompt: 'x'.repeat(90) }), 'x'.repeat(60));
  assert.equal(taskPreview({ promptSummary: '', prompt: 'fallback' }), 'fallback');
  assert.equal(taskPreview(null), '—');
});

test('native server-clock skew is directional and unavailable clock data is neutral', () => {
  assert.equal(serverClockOffset(6000, 1000), 5000); assert.equal(serverClockOffset(1000, 6000), -5000);
  for (const missing of [undefined, null, NaN, Infinity, '6000']) assert.equal(serverClockOffset(missing, 1000), 0);
});
