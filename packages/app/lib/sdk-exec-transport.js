import { fileURLToPath } from 'node:url';
import { createSdkExecMonitor } from './sdk-exec-agents.js';
import { createSdkExecContextReader } from './sdk-exec-context.js';
import { createCodexAppServerClient } from './codex-appserver-client.js';
import { createSdkAppServerTransport, serializeAppServerConfig } from './sdk-appserver-transport.js';
import { prepareHeadlessSystemPrompt } from './headless-system-prompts.js';

const SDK_EXEC_LAUNCHER = fileURLToPath(new URL('./sdk-exec-launcher.sh', import.meta.url));
const SDK_EXEC_RUNNER = fileURLToPath(new URL('./sdk-exec-runner.mjs', import.meta.url));

// The manager owns queueing, proxy startup and cancellation. This transport owns
// only the official SDK client/thread; preserve the existing supervised child.
export function createSdkExecTransport({ Codex, cwd, instanceKey, codexPath, codexOptions, threadOptions, proxyPort, systemPrompt,
  onAgents, onMessage, contextReaderFactory = createSdkExecContextReader }) {
  const options = {
    ...codexOptions,
    // The official SDK serializes baseUrl as openai_base_url. Environment
    // alone can leave native exec using a different provider endpoint.
    ...(proxyPort ? { baseUrl: `http://127.0.0.1:${proxyPort}` } : {}),
    ...(codexPath ? { codexPathOverride: codexPath } : {}),
    env: {
      ...process.env,
      CXV_SDK_MODE: '1',
      CXV_PROJECT_DIR: cwd,
      CXV_INSTANCE_KEY: instanceKey,
      ...(proxyPort ? { OPENAI_BASE_URL: `http://127.0.0.1:${proxyPort}` } : {}),
    },
  };
  let codex = new Codex(options);
  let activeOptions = options;
  // Use the resolver of our pinned SDK rather than duplicating platform lookup.
  const executable = codexPath || codex.exec?.executablePath;
  if (process.platform !== 'win32' && typeof executable === 'string') {
    activeOptions = { ...options, codexPathOverride: SDK_EXEC_LAUNCHER,
      env: { ...options.env, CXV_SDK_NODE: process.execPath,
        CXV_SDK_RUNNER: SDK_EXEC_RUNNER, CXV_SDK_EXECUTABLE: executable,
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
    };
    codex = new Codex(activeOptions);
  }
  let thread = null;
  let pendingServiceTier = threadOptions.serviceTier;
  function withContext(streamed, { signal, startedAt, close } = {}) {
    return { events: (async function* () {
        let reader, context, revision;
        try {
          for await (const event of streamed.events) {
            if (event.type === 'thread.started' && !reader) {
              reader = createSdkExecMonitor({ threadId: event.thread_id, cwd, codexPath: executable,
                env: options.env, startedAt, signal }, contextReaderFactory, { onAgents, onMessage });
            }
            // Publish thread ownership before the first context update.
            if (event.type === 'thread.started') { yield event; continue; }
            context = await reader?.read(event.type === 'turn.completed' || event.type === 'turn.failed');
            const next = context && JSON.stringify(context);
            if (next && next !== revision) { revision = next; yield { type: 'context.updated', ...context }; }
            yield event.type === 'turn.completed'
              ? { ...event, context_usage: context?.usage || null, context_window: context?.context_window ?? null }
              : event;
          }
        } finally {
          try { await reader?.close(); } finally { await close?.(); }
        }
      })() };
  }
  return {
    get threadId() { return thread?.id || null; },
    setModel(model, reasoningEffort, serviceTier) {
      if (serviceTier !== undefined) {
        if (serviceTier !== threadOptions.serviceTier) pendingServiceTier = serviceTier;
        activeOptions = { ...activeOptions, config: { ...activeOptions.config, service_tier: serviceTier ?? 'default' } };
        codex = new Codex(activeOptions);
      }
      threadOptions = { ...threadOptions, model, modelReasoningEffort: reasoningEffort,
        ...(serviceTier !== undefined ? { serviceTier } : {}) };
      // The public SDK captures options on Thread construction. Resume the same
      // native thread with fresh options; never replay its accumulated messages.
      if (thread) thread = thread.id ? codex.resumeThread(thread.id, threadOptions) : null;
    },
    async compactStreamed({ signal, threadId } = {}) {
      const resumeId = thread?.id || threadId;
      if (!resumeId) throw new Error('Compaction requires an existing thread');
      // A short-lived control client changes this exact native thread only.
      // Subsequent prompts still use exec resume and its compacted rollout.
      const control = createSdkAppServerTransport({ cwd, instanceKey, codexPath: executable,
        codexOptions: { ...activeOptions, env: options.env }, threadOptions, proxyPort });
      if (threadOptions.model || threadOptions.modelReasoningEffort || pendingServiceTier !== undefined) {
        control.setModel(threadOptions.model, threadOptions.modelReasoningEffort, pendingServiceTier);
      }
      try {
        const startedAt = Date.now();
        const stream = await control.compactStreamed({ signal, threadId: resumeId });
        return withContext(stream, { signal, startedAt, close: () => control.stop() });
      } catch (error) { await control.stop(); throw error; }
    },
    async runStreamed(text, { signal, threadId }) {
      const resumeId = thread?.id || threadId;
      if (resumeId && pendingServiceTier !== undefined) {
        // Codex 0.169 exec resume restores the saved tier over -c service_tier.
        // Use its native settings API while this owned turn is already busy,
        // before submitting input. This control client never starts a turn.
        const client = createCodexAppServerClient({ codexPath: executable, cwd, env: options.env,
          args: serializeAppServerConfig(activeOptions.config || {}) });
        const request = (method, params) => client.request(method, params, { signal, timeoutMs: 15000 });
        try {
          await request('initialize', { clientInfo: { name: 'cx_viewer', version: '1.1.20' },
            capabilities: { experimentalApi: true } });
          client.notify('initialized');
          const resumed = await request('thread/resume', { threadId: resumeId, cwd, excludeTurns: true });
          if (resumed.thread?.id !== resumeId) throw new Error('Service tier control belongs to a different thread');
          await request('thread/settings/update', { threadId: resumeId,
            serviceTier: pendingServiceTier === 'default' ? null : pendingServiceTier });
        } finally { await client.stop(); }
      }
      signal?.throwIfAborted();
      pendingServiceTier = undefined;
      if (!resumeId && systemPrompt) {
        const prepared = await prepareHeadlessSystemPrompt({
          ...systemPrompt, cwd, instanceKey, codexPath: executable, env: options.env, signal,
          args: serializeAppServerConfig(activeOptions.config), model: threadOptions.model,
        });
        if (prepared.config) {
          // The SDK retains client config on Thread. Use a one-turn client so
          // resume never re-reads a deleted file or re-applies a later edit.
          const close = () => {
            prepared.close();
            thread = thread?.id ? codex.resumeThread(thread.id, threadOptions) : null;
          };
          try {
            signal?.throwIfAborted();
            const fresh = new Codex({ ...activeOptions, config: { ...activeOptions.config, ...prepared.config } });
            thread = fresh.startThread(threadOptions);
            const startedAt = Date.now();
            return withContext(await thread.runStreamed(text, { signal }), { signal, startedAt, close });
          } catch (error) { close(); throw error; }
        }
      }
      if (!thread) thread = threadId
        ? codex.resumeThread(threadId, threadOptions)
        : codex.startThread(threadOptions);
      const startedAt = Date.now();
      const streamed = await thread.runStreamed(text, { signal });
      return withContext(streamed, { signal, startedAt });
    },
  };
}
