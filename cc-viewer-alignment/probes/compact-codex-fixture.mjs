// Controlled Codex exec/stdio protocol, for GUI lifecycle coverage only.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
process.chdir(process.env.CXV_PROJECT_DIR || process.cwd());
const send = f => process.stdout.write(JSON.stringify(f) + '\n');
const record = f => appendFileSync('compact-calls.jsonl', JSON.stringify(f) + '\n');
const saved = () => existsSync('thread.txt') ? readFileSync('thread.txt', 'utf8') : randomUUID();
const keep = id => { writeFileSync('thread.txt', id); return id; };
record({ argv: process.argv });
if (!process.argv.includes('app-server')) {
  let text = ''; for await (const chunk of process.stdin) text += chunk;
  const thread = keep(saved()); record({ method: 'turn/start', thread, text });
  send({ type: 'thread.started', thread_id: thread }); send({ type: 'turn.started' });
  send({ type: 'item.completed', item: { id: randomUUID(), type: 'agent_message', text: 'B13 fixture answer' } });
  send({ type: 'turn.completed', usage: { input_tokens: 3, output_tokens: 2 } }); process.exit(0);
}
let thread, turn, timer;
const finish = status => { clearInterval(timer); timer = null;
  send({ method: 'turn/completed', params: { threadId: thread, turn: { id: turn, status, items: [] } } }); };
for await (const line of createInterface({ input: process.stdin })) {
  const f = JSON.parse(line), p = f.params || {}; if (f.id == null || !f.method) continue;
  record({ method: f.method, params: p });
  if (f.method === 'initialize' || f.method === 'thread/settings/update') send({ id: f.id, result: {} });
  else if (f.method === 'model/list') send({ id: f.id, result: { data: [{ model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'medium' }], defaultReasoningEffort: 'medium' }], nextCursor: null } });
  else if (f.method === 'config/read') send({ id: f.id, result: { config: { model: 'gpt-6.1-sol' } } });
  else if (f.method === 'skills/list') send({ id: f.id, result: { data: [{ cwd: process.cwd(), skills: [{ name: 'compact', enabled: true, scope: 'repo', path: process.cwd() + '/.agents/skills/compact/SKILL.md', description: 'Controlled same-name skill collision' }] }] } });
  else if (f.method === 'thread/start' || f.method === 'thread/resume') {
    thread = keep(p.threadId || saved()); send({ id: f.id, result: { thread: { id: thread, cwd: process.cwd() } } });
  } else if (f.method === 'thread/compact/start') {
    turn = randomUUID(); send({ id: f.id, result: {} });
    send({ method: 'turn/started', params: { threadId: thread, turn: { id: turn } } });
    const item = { id: randomUUID(), type: 'contextCompaction' };
    send({ method: 'item/started', params: { threadId: thread, turnId: turn, item } });
    const mode = existsSync('compact-mode') ? readFileSync('compact-mode', 'utf8') : 'gate';
    const complete = () => {
      if (mode === 'fail') send({ method: 'error', params: { threadId: thread, turnId: turn, error: { message: 'Controlled compaction failure' } } });
      else send({ method: 'item/completed', params: { threadId: thread, turnId: turn, item } });
      finish('completed');
    };
    if (mode === 'success' || mode === 'fail') complete();
    else if (mode === 'gate') timer = setInterval(() => { if (existsSync('compact-release')) complete(); }, 15);
  } else if (f.method === 'turn/interrupt') { send({ id: f.id, result: {} }); finish('interrupted'); }
  else if (f.method === 'turn/start') {
    turn = randomUUID(); record({ method: 'input', thread, text: p.input[0].text });
    send({ id: f.id, result: { turn: { id: turn } } }); send({ method: 'turn/started', params: { threadId: thread, turn: { id: turn } } });
    send({ method: 'item/completed', params: { threadId: thread, turnId: turn, item: { id: randomUUID(), type: 'agentMessage', text: 'B13 fixture answer' } } }); finish('completed');
  } else send({ id: f.id, error: { code: -32601, message: 'unsupported' } });
}
clearInterval(timer);
