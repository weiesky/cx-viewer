import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentLoopModel, buildCompression } from '../src/utils/agentLoopModel.js';

const epoch = Date.parse('2026-12-13T00:00:00Z');
const timestamp = offset => new Date(epoch + offset).toISOString();
const tool = (id, name, input = {}, timeline = null) => ({
  type: 'tool_use', id, name, input, ...(timeline ? { _cxvTimeline: timeline } : {}),
});
const assistant = (...content) => ({ role: 'assistant', content });
const result = (id, content) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] });
const request = (start, input, response) => ({
  timestamp: timestamp(start), duration: 1000, mainAgent: true, url: 'codex://sdk/turn',
  body: { input }, response: { body: { content: response } },
});

test('Codex tools carried in the input transcript retain observed timing alongside the final response', () => {
  const command = tool('command', 'shell_command', { command: 'pwd' },
    { startMs: epoch + 100, endMs: epoch + 240 });
  const estimated = tool('estimated', 'apply_patch');
  const input = [assistant(command, estimated), result('command', '/workspace'), result('estimated', 'Done')];
  const rows = [
    request(0, input, [{ type: 'text', text: 'First response' }]),
    request(2000, input, [{ type: 'text', text: 'Second response' }]),
  ];
  const model = buildAgentLoopModel(rows, [{ messages: [{ role: 'user', _timestamp: timestamp(0), content: 'First prompt' }] }]);
  const spans = model.lanes.find(lane => lane.kind === 'tool').spans;
  assert.deepEqual(spans.map(span => span.toolUseId), ['command', 'estimated']);
  assert.deepEqual([spans[0].startMs, spans[0].endMs], [epoch + 100, epoch + 240]);
  assert.equal(spans[0].estimated, false);
  assert.equal(spans[1].estimated, true);
  assert.equal(model.turns[0].text, 'First prompt');
});

test('parallel child threads with the same display name keep independent lanes', () => {
  const child = (id, start, text) => ({
    ...request(start, [], [{ type: 'text', text }]),
    mainAgent: false,
    _v2Descriptor: { threadId: id, agentRole: 'subagent' },
    _classification: { type: 'SubAgent', subType: 'worker' },
  });
  const input = [assistant(tool('spawn-a', 'spawn_agent', { newThreadId: 'a', name: 'worker' }),
    tool('spawn-b', 'spawn_agent', { newThreadId: 'b', name: 'worker' }))];
  const model = buildAgentLoopModel([request(0, input, [{ type: 'thinking', thinking: 'Dispatch' }]),
    child('a', 2000, 'Child A response'), child('b', 3000, 'Child B response')]);
  const lanes = model.lanes.filter(lane => lane.kind === 'subagent');
  assert.deepEqual(lanes.map(lane => lane.label), ['worker', 'worker']);
  assert.deepEqual(lanes.map(lane => lane.spans.find(span => span.kind === 'text').text),
    ['Child A response', 'Child B response']);
  assert.ok(lanes[1].spans[0].endMs >= epoch + 3000);
});

test('idle gap compression preserves monotonic, invertible positions', () => {
  const scale = buildCompression([{ startMs: epoch + 2000, endMs: epoch + 90000 }], epoch, epoch + 100000);
  const positions = [0, 3000, 25000, 90000, 100000].map(value => epoch + value);
  for (let i = 0; i < positions.length; i++) {
    assert.ok(Math.abs(scale.toMs(scale.toUnits(positions[i])) - positions[i]) < 1);
    if (i > 0) assert.ok(scale.toUnits(positions[i]) > scale.toUnits(positions[i - 1]));
  }
});
