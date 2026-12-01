// Controlled AppServer protocol for browser recovery checks, not a real Codex process.
import { createInterface } from 'node:readline';
const send = frame => process.stdout.write(JSON.stringify(frame) + '\n');
const threadId = 'b17-' + process.pid, child = threadId + '-child';
let sequence = 0, childTurn;
for await (const line of createInterface({ input: process.stdin })) {
  const f = JSON.parse(line), p = f.params || {};
  if (!f.method || f.id == null) continue;
  if (f.method === 'initialize') { send({ id: f.id, result: {} }); continue; }
  if (f.method === 'model/list') { send({ id: f.id, result: { data: [{ model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', isDefault: true,
    supportedReasoningEfforts: [{ reasoningEffort: 'medium' }], defaultReasoningEffort: 'medium' }], nextCursor: null } }); continue; }
  if (f.method === 'config/read') { send({ id: f.id, result: { config: { model: 'gpt-6.1-sol' } } }); continue; }
  if (f.method === 'thread/start') { send({ id: f.id, result: { thread: { id: threadId } } }); continue; }
  if (f.method === 'thread/read') { send({ id: f.id, result: { thread: { id: p.threadId, cwd: process.cwd(),
    source: p.threadId === child ? { subAgent: { thread_spawn: { parent_thread_id: threadId, agent_nickname: 'B17 Native Child' } } } : 'cli' } } }); continue; }
  if (f.method === 'turn/start') {
    const turnId = 'root-' + ++sequence, text = p.input?.[0]?.text || '';
    send({ id: f.id, result: { turn: { id: turnId } } });
    if (text === 'B17 start agents') {
      childTurn = 'child-' + sequence;
      send({ method: 'turn/started', params: { threadId: child, turn: { id: childTurn, startedAt: Math.floor(Date.now() / 1000) } } });
      send({ method: 'item/started', params: { threadId: child, turnId: childTurn, item: { id: 'fixture-tool', type: 'commandExecution', command: 'controlled metadata only' } } });
    } else if (text === 'B17 finish agents') {
      send({ method: 'turn/completed', params: { threadId: child, turn: { id: childTurn, status: 'completed' } } });
    } else if (text === 'B17 close agents') send({ method: 'thread/closed', params: { threadId: child } });
    send({ method: 'item/completed', params: { threadId, turnId, item: { id: 'answer-' + sequence, type: 'agentMessage', text: sequence === 1 ? 'B13 fixture answer' : 'B17 answer ' + sequence + ': ' + text } } });
    send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
    if (text === 'B17 unavailable') setTimeout(() => process.exit(0), 100);
    continue;
  }
  send({ id: f.id, result: {} });
}
