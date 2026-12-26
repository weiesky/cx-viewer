import { isSdkResumeThreadId } from './sdk-adapter.js';

// Exec stdout can be silent for an entire delegation. Follow only the native
// child IDs announced by the owned root turn, never a directory or a cwd scan.
export function createSdkExecMonitor(options, createReader, { onAgents, onMessage }) {
  const { threadId: rootId, signal } = options;
  const children = new Map();
  const messages = [];
  let timer, pending = Promise.resolve(), closed = false, dirty = false;
  function publish() {
    if (!dirty || closed || signal?.aborted) return;
    dirty = false;
    onAgents?.(rootId, [...children.values()].filter(child => !child.done).map(child => ({ ...child.agent })));
  }

  function spawn({ item, turn_id }, timestamp) {
    const id = item.agent_thread_id;
    if (item.kind !== 'started' || !isSdkResumeThreadId(id) || id === rootId
        || children.has(id) || children.size >= 64) return;
    const name = (typeof item.agent_path === 'string' && item.agent_path.split('/').pop()) || id;
    const agent = { taskId: id, threadId: id, kind: 'subagent', name, title: name,
      agentRole: name, status: 'in_progress', createdAt: Date.parse(timestamp) };
    const child = { agent, done: false, seen: new Set(), attempts: 0 };
    children.set(id, child);
    dirty = true;
    child.open = () => createReader({ ...options, threadId: id, parentThreadId: rootId, rootTurnId: turn_id,
      onAgentEvent(event, ts, meta) {
        if (closed || signal?.aborted) return;
        if (event.type === 'task_complete' || event.type === 'turn_aborted') {
          child.done = true;
          dirty = true;
          return;
        }
        const message = event.item;
        if (message?.type !== 'AgentMessage' || typeof message.id !== 'string' || !message.id || child.seen.has(message.id)
            || !Array.isArray(message.content)) return;
        const text = message.content.filter(c => c?.type === 'Text' && typeof c.text === 'string')
          .map(c => c.text).join('\n').trim();
        if (!text) return;
        child.seen.add(message.id);
        if (typeof meta.agent_role === 'string' && meta.agent_role && meta.agent_role !== agent.agentRole) {
          agent.agentRole = meta.agent_role;
          dirty = true;
        }
        messages.push({ rootId, threadId: id, name, role: agent.agentRole,
          model: item.model, timestamp: ts, text, itemId: message.id, turnId: event.turn_id });
      },
    });
  }
  const root = createReader({ ...options, onAgentEvent: spawn });

  async function scan(complete) {
    const context = await root?.read({ complete });
    publish();
    const queue = [...children.values()].filter(child => !child.done);
    // Bound concurrent read-only thread locators. A newly announced child
    // can precede its history file, so retry briefly while exec is running.
    async function worker() {
      while (queue.length && !closed && !signal?.aborted) {
        const child = queue.shift();
        child.reader ??= child.open();
        await child.reader.read({ complete });
        if (child.reader.unavailableReason) {
          await child.reader.close();
          child.reader = null;
          if (++child.attempts >= 3) {
            child.done = true;
            dirty = true;
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, worker));
    if (!closed && !signal?.aborted) {
      // Parallel file reads can finish in any order.
      for (const message of messages.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))) {
        onMessage?.(message);
      }
    }
    messages.length = 0;
    publish();
    return context;
  }

  // Serialize background and stdout-triggered reads over the same cursor.
  function schedule() {
    if (closed || signal?.aborted || !root || root.unavailableReason) return;
    timer = setTimeout(() => void read(), 800);
    timer.unref?.();
  }
  function read(complete = false) {
    clearTimeout(timer);
    const current = pending.then(() => scan(complete)).catch(() => null);
    pending = current;
    current.then(() => { if (current === pending && !complete) schedule(); });
    return current;
  }
  schedule();
  return {
    read,
    async close() {
      closed = true;
      clearTimeout(timer);
      if ([...children.values()].some(child => !child.done)) onAgents?.(rootId, []);
      await Promise.all([root?.close(), ...[...children.values()].map(child => child.reader?.close())]);
    },
  };
}
