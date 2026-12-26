import './components/plugins/panelRuntime'; // Install the upstream shared panel runtime before loading bundles.
import { proxyAssignmentState } from './utils/proxyProfileDisplay';
import React from 'react';
import { ConfigProvider, theme, Modal, Spin, Button, message } from 'antd';
import { uploadFileAndGetPath } from './components/terminal/TerminalPanel';
import { finishParkedUpload } from './components/chat/workspaceDraft';
import { isMobile, isPad, hasNativeZoom } from './env';
import WorkspaceList from './components/dashboard/WorkspaceList';
import { restoreSdkResumeSession } from './utils/sdkResumeApi';
import NewProjectModal from './components/dashboard/NewProjectModal';
import { isOverModalPortal } from './utils/dragGuards';
import OpenFolderIcon from './components/common/OpenFolderIcon';
import LogTable from './components/viewers/LogTable';
import { t, getLang, setLang } from './i18n';
import { askAutoAnswerPrefValue } from './utils/autoApproveOptions';
import { SettingsContext } from './contexts/SettingsContext';
import { filterRelevantRequests, isRelevantRequest, visibleRequests } from './utils/helpers';
import { snapToPreset, stepPreset } from './utils/displayScaleHelper';
import { getProjectAlias, subscribeToAlias } from './utils/projectAlias';
import { isMainAgent, classifySessionTransition, getEntryUserId, getMainAgentConversationId, getMainAgentSessionKey, isPostClearCheckpoint } from "@cxv/core/contentFilter";
import { apiUrl } from './utils/apiUrl';
import { publish as publishWorkflowUpdate } from './utils/workflowStore';
import { publishScheduledTaskEvent } from './utils/scheduledTaskEvents';
import { reasonLabel } from './utils/scheduleDescription';
import { reportSwallowed } from './utils/errorReport';
import { shouldWipeApprovalDismissal } from './utils/approvalDismissal';
import { createMuxTransport } from './utils/wsMuxTransport';
import { playEvent as playVoiceEvent, unlockAudio, setTurnEndCooldownMs } from './utils/voicePackPlayer';
import { getDefaultBindingsForLocale as vpDefaultBindingsForLocale } from "@cxv/core/voice-pack-events";
import { mergeVoicePackInto } from "@cxv/core/approval-modal-prefs";
import { saveEntries, loadEntries, clearEntries, getCacheMeta, saveSessionEntries, loadSessionEntries } from './utils/entryCache';
import SdkWorkspaceTabs from './components/dashboard/SdkWorkspaceTabs';
import { sdkWorkspacePageUrl, sdkWorkspaceScope, viewerSessionLink, replaceLiveSessionLink, resolveViewerSessionToken, navigateSdkWorkspace } from './utils/sdkWorkspaceNavigation';
import { buildSessionIndex, splitHotCold, mergeSessionIndices, HOT_SESSION_COUNT, assignMessageTimestamps, applyInPlaceLastMsgReplace, getSessionStableId, resolveDisplaySessions, getLatestSessionByActivity, applyBatchEntryTimestamps } from './utils/sessionManager';
import { mergeMainAgentSessions as _mergeMainAgentSessions, isColdIngestMergeBlockedEntry, isMergeBlockedEntry } from './utils/sessionMerge';
import { createConversationEntryNormalizer, shouldExcludeFromConversation, stampConversationMessageCount } from './utils/conversationEntryNormalize';
import { createEntrySlimmer, createIncrementalSlimmer, restoreSlimmedEntry, inheritToolSnapshotOnDedup, internMainAgentInput } from './utils/entry-slim.js';
import { setLatestMapValue } from "@cxv/core/log-entry-order";
import { yieldToMain, runChunkedPass, INGEST_BATCH_SIZE } from './utils/ingestPipeline.js';
import { reinitializeMermaid } from './hooks/useMermaidRender';
import { APPROVALS_REVIEWER_DEFAULT, normalizeApprovalsReviewer } from './utils/approvalReviewerOptions';
import { getContextCompactionEpochKey, loadExcludedContextCompactionEpoch, saveExcludedContextCompactionEpoch } from './utils/contextCompaction';
import { buildLegacyRequestViewModels } from './utils/requestViewModels';
import { fetchLogV2Page, fetchLogV2Snapshot } from './utils/logV2Transport';
import { loadV2CachedSnapshot, reconcileV2CachedSnapshot, saveV2CachedSnapshot, v2SnapshotCacheScope } from './utils/logV2Cache';
import { isV2ConversationCandidate, LogV2Archive } from './utils/logV2Archive';
import { LOG_V2_WIRE_KINDS, LOG_V2_WIRE_LIMITS, LOG_V2_WIRE_VERSION } from "@cxv/core/log-v2/wire-schema";
import styles from './App.module.css';

export { styles };

export const MAX_SESSIONS = (isMobile && !isPad) ? 30 : 100;
// /clear 后乐观水位：把上下文血条压到这个百分比，下一次 context_window SSE 推送会自动覆盖回真实值
export const OPTIMISTIC_CLEAR_PERCENT = 5;
const LOG_PAGE_SIZE = 50;

function isStreamFinalEntry(entry, progress) {
  return entry && !entry.inProgress && isMainAgent(entry) && entry.timestamp === progress.timestamp
    && (!progress.url || !entry.url || entry.url === progress.url);
}

function isOlderStreamProgress(next, current) {
  if (!current) return false;
  if (Number.isFinite(next.turnStartedAt) && Number.isFinite(current.turnStartedAt)
      && next.turnStartedAt < current.turnStartedAt) return true;
  return next.requestId && next.requestId === current.requestId
    && Number.isFinite(next.sequence) && Number.isFinite(current.sequence) && next.sequence < current.sequence;
}

// AntD 主题配置：模块顶层冻结常量。
// 旧实现是 getter 每次 render 返回新字面量，导致 antd cssinjs useTheme cache 永远 miss、
// flattenToken 反复跑。顶层常量保证主题不变时引用稳定。
const LIGHT_THEME_CONFIG = Object.freeze({
  algorithm: theme.defaultAlgorithm,
  token: Object.freeze({
    colorPrimary: '#0969DA',
    colorBgContainer: '#FFFFFF',
    colorBgLayout: '#FAFAFA',
    colorBgElevated: '#FFFFFF',
    colorBorder: '#E0E0E0',
    controlOutline: 'transparent',
    controlOutlineWidth: 0,
  }),
});

const DARK_THEME_CONFIG = Object.freeze({
  algorithm: theme.darkAlgorithm,
  token: Object.freeze({
    colorPrimary: '#1668dc',
    colorBgContainer: '#111',
    colorBgLayout: '#0a0a0a',
    colorBgElevated: '#1e1e1e',
    colorBorder: '#2a2a2a',
    controlOutline: 'transparent',
    controlOutlineWidth: 0,
  }),
  components: Object.freeze({
    Dropdown: Object.freeze({
      // The dark-algorithm default paints selected menu items with colorPrimary
      // text (#1668dc) on a dark-blue controlItemBgActive, which is low-contrast
      // on the elevated dropdown bg. White text keeps the selection legible.
      // (The rule lives in the Dropdown component's own style, keyed off
      // colorPrimary — overriding Menu.itemSelectedColor does not reach it.)
      colorPrimary: '#fff',
    }),
  }),
});

/**
 * 共享基类：包含 PC 和 Mobile 通用的状态管理、SSE 通信、数据处理、偏好设置等逻辑。
 * 子类 App (PC) 和 Mobile 各自实现 render() 方法。
 *
 * settings 数据(codex-settings + preferences)集中由 SettingsContext 提供;
 * setLang / setCodexConfigDir 这两个全局副作用已搬到 SettingsProvider 的 fetch 回调。
 * AppBase 仍保留本地 state 副本用于即时 UI 反馈,POST 写入走 this.context.updatePreferences。
 */
const AGENT_LOOP_END_SUPPRESS_MS = 1500;

class AppBase extends React.Component {
  static contextType = SettingsContext;

  constructor(props) {
    super(props);
    const workspace = props.initialWorkspace;
    this.state = {
      requests: [],
      selectedIndex: null,
      viewMode: workspace?.viewMode ?? 'raw',
      mainAgentSessions: [], // [{ messages, response }]
      // 「仅展示当前会话」锁定的会话稳定 id（= 会话起点 ts）；null = 未锁定。
      // “仅展示当前会话”的本地稳定 id（= 会话起点 ts）。
      pinnedSessionTs: null,
      importModalVisible: false,
      localLogs: [],
      localLogsTotal: 0,
      localLogsPage: 1,
      logViewProject: '',
      allLogProjects: [],
      localLogsLoading: false,
      showAll: false,
      lang: getLang(),
      userProfile: null,    // { name, avatar }
      projectName: workspace?.target.projectName || '',
      // codex 自己存的项目偏好 model（~/.codex.json projects[cwd].lastModelUsage 推断），
      // 用作 AppHeader 血条 calibration 'auto' 启动期的回落 hint（避 haiku init ping 误判 200K）。
      // 初值 null = 还没拿到；/api/codex-settings 与 workspace_started SSE 都会塞值。
      codexProjectModel: null,
      approvalsReviewer: APPROVALS_REVIEWER_DEFAULT,
      logDir: '',
      themeColor: workspace ? document.documentElement.getAttribute('data-theme') : (/Windows/i.test(navigator.userAgent) ? 'dark' : 'light'),
      displayScale: 100, // 整体显示缩放百分比(100=原始大小),仅 Electron 桌面经 webFrame.setZoomFactor 原生缩放;浏览器交由原生快捷键

      codexMissing: false,
      updateModalVisible: false,
      fileLoading: false,
      fileLoadingCount: 0,
      isDragging: false,
      dragZone: null,
      selectedLogs: new Set(),   // Set<file>
      cliMode: !!workspace,
      sdkMode: !!workspace?.sdkMode,
      ptyMode: !!workspace?.ptyMode, ptyQueueAvailable: false,
      sdkModel: null, sdkReasoningEffort: null, sdkServiceTier: null,
      sdkResumeId: null,
      workspaceMode: false,
      newProjectOpen: false,
      updateInfo: null,
      pendingUploadPaths: [],
      uploadingDrop: [], // [{id,name}] — 拖拽上传在途占位(spinner-only),供 ChatView 调谐 uploadingItems 实现「上传未完成时按发送→缓发不漏图」
      contextWindow: null,
      contextBarOptimistic: false, // /clear 后的乐观水位重置，下一次 context_window SSE 自动清除
      contextBarLocked: false, // /clear 触发后强制血条 0K (0%)，到用户发出非 /clear 消息时解锁
      isStreaming: false,
      streamingLatest: null, // { timestamp, url, content, model } — Live typewriter overlay for latest assistant message
      hasMoreHistory: false,
      shards: null,
      shardPrependCount: 0,
      loadingMore: false,
      sessionIndex: [],
      loadingSessionId: null,
      proxyProfiles: [],
      activeProxyId: 'max',
      proxyProfilesRevision: null,
      ...proxyAssignmentState({}),
      proxyProfilesLoadError: null,
      defaultConfig: null,
      // ─── Approval modal global state ───
      // approvalGlobal: { ptyPlan?, ask? } currently active in the (single) ChatView mounted in this app instance.
      // Each entry carries { id, ..., handlers } as bubbled by ChatView.componentDidUpdate.
      // Permission and SDK plan approval stay inline-only — they do NOT pop the global modal.
      approvalGlobal: { ptyPlan: null, ask: null },
      // approvalDismissedIds: pending ids the user has chosen to minimize. Reopens via bell / chip.
      approvalDismissedIds: new Set(props.initialApprovalDismissedIds || []),
      // approvalOtherTabs: aggregated state from other Electron tabs, pushed by main via tabBridge.onApprovalBroadcast.
      approvalOtherTabs: [],
      // approvalOwnPending: 当前 tab 在 main 进程聚合的 pending 计数（来自 approval-broadcast.ownPending）。
      // 仅信息性使用（bell badge 显示「服务端记得有 N 条 pending」），不试图重写 approvalGlobal——
      // approvalGlobal 含 questions / handlers 闭包无法跨 IPC 序列化，权威源是 ChatView 的 pendingAsk / pendingPtyPlan。
      approvalOwnPending: { ask: 0, ptyPlan: 0 },
      // ownTabId: numeric tab id pushed by main once on view init (electron only). null in pure web mode.
      ownTabId: null,
      // approvalPrefs: user toggles persisted to /api/preferences.
      // soundEnabled = 合并后的"审批提示音"主开关（默认 ON），voicePack.enabled 始终 == soundEnabled。
      // hydrate 时如检测到老版本独立两字段不一致，会强制对齐并一次性写回 server。
      // events.turnEnd 仍默认 null（disabled，避免每轮都响）。
      // Locale-aware initial seed: zh / zh-TW 新用户首次拿 sanguo，其它走 default (butler)。
      // getLang() 在 i18n.js 模块加载时已调过 setLang(detectLanguage())（i18n.js:9465），
      // AppBase constructor 进入这里时 currentLang 已就绪 — 单测见 voice-pack-events.test.js。
      // 注意：这是 React state 初始 seed，不是 dynamic 重计算。运行时切语言不会重 seed
      // binding（避免静默改变用户持久化选择 — "no silent migration" P0 规则）。
      approvalPrefs: {
        modalEnabled: true,
        soundEnabled: true,
        notifyOnlyWhenHidden: true,
        askAutoAnswerMinutes: null,
        planAutoApproveSeconds: 0, // 「Plan 自动审批」：0=关 / N=N 秒后自动批准 / -1=立即；仅 CLI(PTY) 路径
        voicePack: {
          enabled: true,
          volume: 0.3,
          events: { ...vpDefaultBindingsForLocale(getLang()) },
        },
      },
    };
    this.eventSource = null;
    this._streamTransport = createMuxTransport({
      openEventSource: url => new EventSource(url),
      reportSwallowed,
      onRuntimeFallback: facade => {
        if (!this._unmounted && (facade === this.eventSource || facade === this._v2LiveSource)) {
          this._resetV2Communication();
        }
      },
    });
    this._liveConversationNormalizer = createConversationEntryNormalizer();
    this._currentSessionId = null;
    // Track the pre-/clear logical session id. Persistence is project-scoped
    // and only committed after a real post-clear checkpoint is observed.
    this._contextCompactionExcludedEpoch = null;
    this._contextCompactionCommittedExcludedEpoch = null;
    this._contextCompactionPendingExcludedEpoch = null;
    this._approvalsReviewerUpdateSeq = 0;
    this._approvalsReviewerWriteQueue = Promise.resolve();
    this._approvalsReviewerPendingWrites = 0;
    // 跟踪上一次 mainAgent entry 的 timestamp，给新增 assistant msg 赋 _generatedTs（生成时 ts）。
    // 解决 bubble 时间标签晚一拍的 bug：assistant 响应是上一次 API 调用产出的，
    // 被这次 API 调用带进 body.input，旧逻辑统一赋 entry.timestamp 导致显示成"下一次 ts"。
    this._prevMainAgentTs = null;
    this._autoSelectTimer = null;
    this._chunkedEntries = [];   // 分段加载缓冲
    this._chunkedTotal = 0;
    this.mainContainerRef = React.createRef();
    this._layoutRef = React.createRef();
    // P0 perf: O(1) request dedup index
    this._requestIndexMap = new Map();
    // P0 perf: rAF batching for SSE messages
    this._pendingEntries = [];
    this._flushRafId = null;
    this._sseSlimmer = null;
    // 冷启动分帧摄取管线（_runColdIngestCore）并发控制：
    // - _ingestRunning 在途时 live 条目入 _liveGateBuffer（见 handleEventMessage），
    //   提交后统一泄洪，防止 live 条目与未提交基线交错污染 sessionMerge
    // - _ingestToken 自增令牌：任何 baseline 重置路径（重连/full_reload/workspace 切换/
    //   新管线启动）bump 即废弃在途管线，废弃管线不 setState
    this._ingestRunning = false;
    this._ingestToken = 0;
    this._liveGateBuffer = [];
    this._ingestProgressCount = 0;
    this._v2InitAttempted = false;
    this._v2Archive = null;
    this._v2LiveBuffer = [];
    this._v2LiveChain = Promise.resolve();
    this._v2Epoch = 0;
    this._v2AppliedSeq = 0;
    this._v2SnapshotController = null;
    this._v2PendingPage = null;
    this._v2LiveNeedsReset = false;
  }

  /** 批量剪枝 entries：只清空旧 MainAgent 的 body.input，保留最后一条完整；
   *  SubAgent / Teammate 以及 body.instructions / body.tools 等其他字段不改写。 */
  // Centralised document.title writer. All paths that used to do
  //   document.title = projectName
  //   document.title = `${projectName} - CX Viewer`
  // route through here so a user-configured per-project alias (utils/projectAlias)
  // can override consistently. Without this, the SSE workspace_started handler
  // would clobber alias on every switch.
  // Empty / missing projectName falls back to the literal app name to keep the
  // browser tab from showing a stale name across reloads.
  _applyDocTitle = (projectName) => {
    try {
      if (typeof document === 'undefined') return;
      const alias = getProjectAlias(projectName);
      if (alias) {
        document.title = alias;
      } else if (projectName) {
        document.title = projectName;
      } else {
        document.title = 'CX Viewer';
      }
    } catch { /* ignore — title is cosmetic, never block */ }
  };

  // Subscribe the current projectName to alias mutations (same-tab pubsub +
  // cross-tab storage event). Re-called whenever projectName changes so we
  // don't end up listening to an old project's key.
  _resubscribeAlias = (projectName) => {
    if (typeof this._aliasOff === 'function') {
      try { this._aliasOff(); } catch {}
      this._aliasOff = null;
    }
    if (!projectName) return;
    this._aliasOff = subscribeToAlias(projectName, () => {
      this._applyDocTitle(projectName);
    });
  };

  _batchSlim(entries) {
    for (let i = 0; i < entries.length; i++) {
      entries[i] = internMainAgentInput(entries[i], isMainAgent);
      stampConversationMessageCount(entries[i]);
    }
    const slimmer = createEntrySlimmer(isMainAgent);
    for (let i = 0; i < entries.length; i++) slimmer.process(entries[i], entries, i);
    slimmer.finalize(entries);
  }

  /** Rebuild the O(1) request dedup index from an entries array.
   *
   * Baseline replacements must also reset both incremental processors.  A live
   * V2 winner replacement only changes the physical position of an entry that
   * has already passed through the current reconstructor, so that caller keeps
   * the reconstructor alive for the rest of the same SSE batch.
   */
  _rebuildRequestIndex(entries, { resetIncremental = true } = {}) {
    this._requestIndexMap.clear();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e) continue;
      this._requestIndexMap.set(`${e.timestamp}|${e.url}`, i);
    }
    if (resetIncremental) {
      this._sseSlimmer = null;
    }
  }

  // 给子组件(ChatView / TerminalPanel)一次性注入 SettingsContext 的所有字段。
  // 不能直接给它们绑 contextType — 它们已绑 TerminalWsContext,class 一次只能一个。
  _settingsProps() {
    const ctx = this.context || {};
    return {
      codexSettings: ctx.codexSettings,
      preferences: ctx.preferences,
      onUpdatePreferences: ctx.updatePreferences,
      onUpdateCodexSettings: ctx.updateCodexSettings,
      // 把 lang 塞进 settings spread,让 App / Mobile 入口都自动拿到,
      // 避免 ChatMessage 切语言时只在桌面端刷新而漏移动端。
      lang: this.state.lang,
      onResumeSession: this.state.sdkMode && !this._isLocalLog ? this.handleResumeSession : undefined,
      resumeInstanceKey: new URLSearchParams(window.location.search).get('instance'),
    };
  }

  // 这 6 个偏好的唯一真相源是 SettingsContext(preferences/codexSettings);
  // App/Mobile render 时直接派生往下传 prop,不再镜像进本地 state。
  // context 未就绪(fetch 前)时用与原初始 state 一致的默认值兜底。
  _prefValues() {
    const prefs = (this.context && this.context.preferences) || {};
    const cs = (this.context && this.context.codexSettings) || {};
    return {
      collapseToolResults: prefs.collapseToolResults ?? true,
      expandThinking: !!prefs.expandThinking,
      expandDiff: !!prefs.expandDiff,
      showFullToolContent: !!prefs.showFullToolContent,
      minimalChat: prefs.minimalChat ?? true,
      onlyCurrentSession: prefs.onlyCurrentSession !== undefined ? !!prefs.onlyCurrentSession : /Windows/i.test(navigator.userAgent),
      showThinkingSummaries: !!cs.showThinkingSummaries,
    };
  }

  // 把 /api/preferences 回包水合进散落在 this.state 的偏好字段（approvalsReviewer / approvalPrefs /
  // themeColor / displayScale 等，区别于 _prefValues() 直接读 context 的那几个）。
  // 初次加载与 refreshAllPrefs（toggle「项目独立配置」后）共用，避免抽屉里这半数控件读到旧的全局值。
  _hydratePrefsFromData = (data) => {
    if (this._unmounted || !data) return;
    if (data.lang) this.setState({ lang: data.lang });
    // collapseToolResults / expandThinking / expandDiff / showFullToolContent
    // 不再镜像进 state —— render 经 _prefValues() 直接读 context.preferences。
    this.setState({ approvalsReviewer: normalizeApprovalsReviewer(data.approvalsReviewer) });
    // Approval modal preferences (defaults already in initial state — only override when persisted).
    if (data.approvalModal && typeof data.approvalModal === 'object') {
      // setState updater 不做 side effect，先在外层算 next + mismatch，再 setState + POST + IPC。
      const prevPrefs = this.state.approvalPrefs;
      const mergedVP = mergeVoicePackInto(prevPrefs.voicePack, data.approvalModal.voicePack);
      const next = {
        modalEnabled: data.approvalModal.modalEnabled !== undefined ? !!data.approvalModal.modalEnabled : prevPrefs.modalEnabled,
        soundEnabled: data.approvalModal.soundEnabled !== undefined ? !!data.approvalModal.soundEnabled : prevPrefs.soundEnabled,
        notifyOnlyWhenHidden: data.approvalModal.notifyOnlyWhenHidden !== undefined ? !!data.approvalModal.notifyOnlyWhenHidden : prevPrefs.notifyOnlyWhenHidden,
        planAutoApproveSeconds: typeof data.approvalModal.planAutoApproveSeconds === 'number' ? data.approvalModal.planAutoApproveSeconds : prevPrefs.planAutoApproveSeconds,
        askAutoAnswerMinutes: data.approvalModal.askAutoAnswerMinutes !== undefined
          ? data.approvalModal.askAutoAnswerMinutes : prevPrefs.askAutoAnswerMinutes,
        voicePack: mergedVP,
      };
      // 合并开关迁移：server 端 soundEnabled !== voicePack.enabled 时以 soundEnabled 为准强制对齐（幂等回写）。
      const mismatch = !!next.voicePack.enabled !== !!next.soundEnabled;
      if (mismatch) {
        next.voicePack = { ...next.voicePack, enabled: next.soundEnabled };
      }
      this.setState({ approvalPrefs: next });
      // updatePreferences 顶层浅 merge：必须传完整 next（含 voicePack 子树），否则 events/volume 被砍。
      if (mismatch) {
        this.context?.updatePreferences?.({ approvalModal: next });
      }
      // 同步给 electron main 进程（voicePack 不发——播放在 renderer）。
      try {
        const { voicePack: _omit, ...forIpc } = next;
        window.tabBridge?.setApprovalPref?.(forIpc);
      } catch (e) { console.warn('[approvalPref IPC] hydrate sync failed:', e); }
    }
    // hydrate：prefs 没存过 themeColor 时回退当前 state（首次安装 'light'）。不写回 prefs，但同步 localStorage。
    const effective = (data.themeColor === 'light' || data.themeColor === 'dark')
      ? data.themeColor
      : this.state.themeColor;
    this._applyTheme(effective);
    // 整体显示大小：prefs 为准（跨设备），没存过回退当前 state(默认 100)。
    this._applyDisplayScale(data.displayScale ?? this.state.displayScale);
    // filterIrrelevant 默认 true，showAll = !filterIrrelevant
    const filterIrrelevant = data.filterIrrelevant !== undefined ? !!data.filterIrrelevant : true;
    this.setState({ showAll: !filterIrrelevant });
    if (data.logDir) {
      this.setState({ logDir: data.logDir });
    }
    // URL 参数覆盖主题（白名单校验防 XSS）。一次性覆盖，不写回 prefs，但同步 localStorage。
    const urlTheme = new URLSearchParams(window.location.search).get('theme');
    if (urlTheme === 'light' || urlTheme === 'dark') {
      this._applyTheme(urlTheme);
    }
  };

  // 重新拉取偏好并重跑本地 state 水合（toggle 项目独立配置后、admin 改完他人 fork 后调用）。
  refreshAllPrefs = () => {
    const p = this.context?.refreshPreferences?.();
    if (!p || typeof p.then !== 'function') return Promise.resolve(null);
    return p.then(d => { if (d) this._hydratePrefsFromData(d); return d; });
  };

  // 切换「启动项目独立配置」：开启 = 把当前全局偏好 fork 到本项目；关闭 = 删除该 fork。
  // 服务端按当前项目 key 处理；成功后整刷一遍偏好（GET 会据 fork 解析出有效值）。
  handleToggleProjectScoped = (enabled) => {
    return fetch(apiUrl('/api/project-prefs/toggle'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !!enabled }),
    }).then(r => (r.ok ? r.json() : null))
      .then((resp) => {
        // 服务端确认后立刻乐观翻 _projectScoped，关掉"确认→refresh 到位"窗口内偏好写误投全局的风险；
        // 随后 refreshAllPrefs 再按 fork 解析出的有效值整体校准。toggle 失败(resp 为 null)则只刷新校准。
        if (resp) this.context?.mergeLocalPreferences?.({ _projectScoped: !!enabled });
        return this.refreshAllPrefs();
      })
      .catch(() => this.refreshAllPrefs());
  };

  // ─── 「仅展示当前会话」会话锁定（pin） ──────────────────────────
  // 生效的「仅展示当前会话」值：本地日志模式强制关闭（须看全量历史），否则取 _prefValues()
  // （含 Windows 未设时默认开启），与 App.jsx render 传给 ChatView 的口径一致。
  _effectiveOnlyCurrentSession() {
    if (this._isLocalLog) return false;
    return !!this._prefValues().onlyCurrentSession;
  }

  // 移动端 splitHotCold 的「强制保热」集合：始终把当前 pin 会话纳入，防其被冷淘汰后
  // 在 [对话] 里退化成「加载」占位（findIndex 也就再找不到它）。可附加额外 id（如刚加载的冷 session）。
  _pinnedSessionIdSet(extra) {
    const s = new Set();
    if (this.state.pinnedSessionTs != null) s.add(this.state.pinnedSessionTs);
    if (Array.isArray(extra)) {
      for (const id of extra) { if (id != null) s.add(id); }
    }
    return s;
  }

  // Single definition of "the current session's stable id" used by the local
  // follow-latest state machine.
  _derivedLatestId() {
    return getSessionStableId(getLatestSessionByActivity(this.state.mainAgentSessions));
  }

  // 一次性清理旧版浏览器本地 pin（cxv_pinnedSession_<项目>）。这些键已不再使用，
  // 历史上每访问一个项目就攒一个、永不回收。mount 时调用一次即可。
  _cleanupLegacyPinKeys() {
    try {
      const stale = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('cxv_pinnedSession_')) stale.push(k);
      }
      for (const k of stale) localStorage.removeItem(k);
    } catch {}
  }

  // App / Mobile 子类的 componentDidUpdate 都 `super.componentDidUpdate(...)`，故 pin 维护集中在此。
  componentDidUpdate(prevProps, prevState) {
    if (this._unmounted) return;
    if (this.props.workspaceLayoutRef && this.state.cliMode && !this._isLocalLog && !this.state.workspaceMode
        && (prevState?.viewMode !== this.state.viewMode || !prevState?.cliMode)) {
      this.props.workspaceLayoutRef.current.viewMode = this.state.viewMode;
    }
    if (prevState && prevState.approvalDismissedIds !== this.state.approvalDismissedIds) {
      this.props.onApprovalDismissedIdsChange?.(this.state.approvalDismissedIds);
    }
    this._maintainPinState();
    if (this._v2BootstrapReady && prevState?.mainAgentSessions !== this.state.mainAgentSessions) {
      this._syncLiveSessionLink();
    }
  }

  // 维护本地 pin：过滤开启时始终跟随「当前会话」（= 最新会话的稳定 id）。
  // 「当前会话」以日志最新条目所属会话为准，不依赖界面 /clear 交互 —— 从新终端
  // (如 Ghostty)启动的会话，重载/实时都能自动切过去（配合 _flushPendingEntries 的实时推进）。
  _maintainPinState() {
    if (this._effectiveOnlyCurrentSession()) {
      // "Current session" = newest ACTIVITY among hot sessions, NOT the last list
      // element: mainAgentSessions is insertion-ordered, and with interleaved
      // multi-terminal sessions or a truncated reconnect replay the tail is often
      // an old session.
      const latestId = this._derivedLatestId() || this._currentSessionId || null;
      // 始终跟随最新会话。因为没有「手动锁定任意旧会话」的 UI，
      // 「当前会话」恒等于最新会话，此推进安全。
      if (latestId && this.state.pinnedSessionTs !== latestId) {
        this.setState({ pinnedSessionTs: latestId });
      }
    }
  }

  // App / Mobile render 共用：按生效的「仅展示当前会话」+ pin 切出传给 ChatView 的会话与上界。
  _displaySessionsFor(mainAgentSessions) {
    return resolveDisplaySessions(mainAgentSessions, this.state.pinnedSessionTs, this._effectiveOnlyCurrentSession());
  }

  _setContextCompactionStorageScope(projectName) {
    const scope = typeof projectName === 'string' && projectName ? `project:${projectName}` : null;
    this._contextCompactionStorageScope = scope;
    const committed = loadExcludedContextCompactionEpoch(scope);
    this._contextCompactionCommittedExcludedEpoch = committed;
    this._contextCompactionPendingExcludedEpoch = null;
    this._contextCompactionExcludedEpoch = committed;
  }

  _observeSuccessfulContextClear(entry) {
    if (this._contextCompactionPendingExcludedEpoch === null
        || !isPostClearCheckpoint(entry, Number.MAX_SAFE_INTEGER)) return;
    const committed = this._contextCompactionPendingExcludedEpoch;
    this._contextCompactionPendingExcludedEpoch = null;
    this._contextCompactionCommittedExcludedEpoch = committed;
    this._contextCompactionExcludedEpoch = committed;
    saveExcludedContextCompactionEpoch(committed, this._contextCompactionStorageScope);
  }

  /**
   * 单次遍历完成 timestamp 赋值 + session 构建 + 过滤 + index 重建。
   * 合并 assignMessageTimestamps + buildSessionsFromEntries + filterRelevantRequests + _rebuildRequestIndex，
   * 减少 3 次 O(n) 全量扫描。
   */
  _processEntries(entries) {
    const st = this._initProcessState();
    for (let i = 0; i < entries.length; i++) {
      this._processOneEntry(entries[i], i, st);
    }
    this._liveConversationNormalizer = st.conversationNormalizer;
    this._currentSessionId = st.currentSessionId;
    return { mainAgentSessions: st.sessions, filtered: st.filtered };
  }

  /** _processEntries 的循环前置：实例状态重置（_rebuildRequestIndex 内联）+ 遍历局部状态对象。
   *  同步 _processEntries 与分帧 _processEntriesChunked 共用，保证两条路径前置完全一致。 */
  _initProcessState() {
    // _rebuildRequestIndex 内联
    this._requestIndexMap.clear();
    this._sseSlimmer = null;

    return {
      timestamps: [],
      generatedTimestamps: [],   // 跟 timestamps 平行：position → _generatedTs（assistant 才有）
      prevMainAgentTs: null,      // 上一次 mainAgent entry 的 ts，给本次新增 assistant msg 赋
      prevUserId: null,
      prevSessionKey: null,
      prevConversationId: null,
      sessions: [],
      filtered: [],
      currentSessionId: null,
      conversationNormalizer: createConversationEntryNormalizer(),
    };
  }

  /** _processEntries 的循环体原样抽取（局部变量改读写 st.*，其余逐行一致）。
   *  同步与分帧路径共用此方法 —— mergeMainAgentSessions 的调用序列/参数/
   *  _sessionId 赋值因此与抽取前完全相同（sessionMerge 脆弱区零语义变化）。 */
  _processOneEntry(entry, i, st) {
    if (!entry) return;
    const mergeBlocked = isColdIngestMergeBlockedEntry(entry);
    const conversationExcluded = shouldExcludeFromConversation(entry);
    // SubAgent/Teammate rows remain projectable for their auxiliary transcript,
    // but must never advance the stateful MainAgent prefix normalizer. Missing
    // thread metadata otherwise collapses both roles onto the same user|url key.
    const commitsConversationBaseline = !mergeBlocked && isMainAgent(entry);
    const conversationEntry = conversationExcluded
      ? entry
      : st.conversationNormalizer(entry, { commit: commitsConversationBaseline });

    // requestIndex
    this._requestIndexMap.set(`${entry.timestamp}|${entry.url}`, i);

    // filterRelevant
    if (isRelevantRequest(entry)) st.filtered.push(entry);

    // assignTimestamps + buildSessions（仅 mainAgent）
    if (!conversationExcluded && isMainAgent(conversationEntry) && conversationEntry.body && Array.isArray(conversationEntry.body.input)) {
      this._observeSuccessfulContextClear(conversationEntry);
      // Boundary detection + positional timestamp accumulation extracted to
      // applyBatchEntryTimestamps (sessionManager.js) — shares isSessionBoundary
      // with the live SSE path (_flushPendingEntries) so batch reload and live
      // streaming segment sessions identically (the "only show current session"
      // pin depends on stable ids matching across the two paths).
      // KEEP IN SYNC: test/session-boundary-parity.test.js runBatchLeg mirrors
      // this slim → applyBatchEntryTimestamps → merge call order.
      applyBatchEntryTimestamps(st, conversationEntry);
      // Stamp the authoritative logical session before merge so every rendered
      // session fragment carries the same divider identity as entry._sessionId.
      conversationEntry._sessionId = st.currentSessionId;
      entry._sessionId = st.currentSessionId;

      // session 合并（跳过 _slimmed；批量路径额外跳过 stale/broken/inProgress，见谓词 JSDoc）
      if (!conversationEntry._slimmed && !mergeBlocked) {
        st.sessions = this.mergeMainAgentSessions(st.sessions, conversationEntry);
      } else if (!conversationEntry._slimmed && conversationEntry.inProgress === true) {
        // A cached log may end on the first in-progress frame of a new epoch.
        // Own its session/model metadata without merging partial conversation
        // input; the later finalized dedup fills this placeholder in place.
        const last = st.sessions[st.sessions.length - 1];
        if (!last || last.sessionId !== st.currentSessionId) {
          const metadataEntry = {
            ...conversationEntry,
            body: { ...conversationEntry.body, input: [] },
          };
          st.sessions = this.mergeMainAgentSessions(st.sessions, metadataEntry, { skipTransientFilter: true });
        }
      }
    }

    entry._sessionId = st.currentSessionId;
  }

  /** _processEntries 的分帧版：同一循环插入让步，调用序列与同步版完全一致。 */
  async _processEntriesChunked(entries, ctl) {
    const st = this._initProcessState();
    const r = await runChunkedPass(entries.length, (i) => this._processOneEntry(entries[i], i, st), ctl);
    if (r.aborted) return { aborted: true };
    this._liveConversationNormalizer = st.conversationNormalizer;
    this._currentSessionId = st.currentSessionId;
    return { aborted: false, mainAgentSessions: st.sessions, filtered: st.filtered };
  }

  /** _batchSlim 的分帧版：与同步版完全同序 —— intern 全量 pass → slimmer.process 全量 pass
   *  → finalize 一次。两个 pass 各自分帧（保持"intern 先全部完成"的既有顺序假设）。 */
  async _batchSlimChunked(entries, ctl) {
    const r1 = await runChunkedPass(entries.length, (i) => {
      entries[i] = internMainAgentInput(entries[i], isMainAgent);
      stampConversationMessageCount(entries[i]);
    }, ctl);
    if (r1.aborted) return { aborted: true };
    const slimmer = createEntrySlimmer(isMainAgent);
    const r2 = await runChunkedPass(entries.length, (i) => { slimmer.process(entries[i], entries, i); }, ctl);
    if (r2.aborted) return { aborted: true };
    slimmer.finalize(entries);
    return { aborted: false };
  }

  /** 分帧管线的并发控制句柄。progress 经 _loadingCountRafId rAF 节流写 fileLoadingCount。
   *  _loadingCountRafId/_ingestProgressCount 跨管线共享 —— onProgress 与 rAF 回调都按
   *  token 过滤，防被 supersede 的旧管线最后一批写入陈旧计数（进度数字乱跳）。 */
  _makeIngestCtl(myToken) {
    return {
      shouldAbort: () => this._ingestToken !== myToken || this._unmounted,
      onProgress: (count) => {
        if (this._ingestToken !== myToken) return;
        this._ingestProgressCount = count;
        if (this._loadingCountRafId) return;
        this._loadingCountRafId = requestAnimationFrame(() => {
          this._loadingCountRafId = null;
          if (this._ingestToken === myToken && !this._unmounted) {
            this.setState({ fileLoadingCount: this._ingestProgressCount });
          }
        });
      },
      yieldFn: yieldToMain,
      batchSize: INGEST_BATCH_SIZE,
    };
  }

  /** 冷启动共享分帧管线：V2 canonical entries → 分帧 slim → 分帧 process。 */
  async _runColdIngestCore(rawEntries, ctl, { preSlimmed = false } = {}) {
    const entries = rawEntries;
    if (ctl.shouldAbort()) return { aborted: true };
    if (!(Array.isArray(entries) && entries.length > 0)) {
      return { aborted: false, empty: true, entries: Array.isArray(entries) ? entries : [], mainAgentSessions: [], filtered: [] };
    }
    await ctl.yieldFn();
    if (ctl.shouldAbort()) return { aborted: true };
    if (!preSlimmed) {
      const s = await this._batchSlimChunked(entries, ctl);
      if (s.aborted) return { aborted: true };
    }
    const p = await this._processEntriesChunked(entries, ctl);
    if (p.aborted) return { aborted: true };
    return { aborted: false, empty: false, entries, mainAgentSessions: p.mainAgentSessions, filtered: p.filtered };
  }

  /** 管线提交：单次原子 setState；回调里关闸 + 泄洪 live 缓冲（对已提交基线重建）。 */
  _commitColdIngest(myToken, newState, after) {
    return new Promise((resolve) => {
      if (this._ingestToken !== myToken || this._unmounted) { resolve(false); return; }
      this.setState(prev => ({
        ...newState,
        ...(prev.streamingLatest && Array.isArray(newState.requests) && newState.requests.some(r =>
          isStreamFinalEntry(r, prev.streamingLatest)
        ) ? { streamingLatest: null } : {}),
      }), () => {
        if (this._ingestToken !== myToken) { resolve(false); return; }
        this._ingestRunning = false;
        const buffered = this._liveGateBuffer;
        this._liveGateBuffer = [];
        if (buffered.length > 0) {
          this._pendingEntries.push(...buffered);
          if (!this._flushRafId) {
            this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
          }
        }
        if (after) after();
        resolve(true);
      });
    });
  }

  /** 废弃在途分帧管线（baseline 重置路径调用：重连/full_reload/workspace 切换）。
   *  drain=true 时把闸门缓冲送回 _pendingEntries 走正常 flush（dedup 兜底重复）。 */
  _abortColdIngest({ drain = false } = {}) {
    this._ingestToken++;
    this._ingestRunning = false;
    const buffered = this._liveGateBuffer;
    this._liveGateBuffer = [];
    if (drain && buffered.length > 0) {
      this._pendingEntries.push(...buffered);
      if (!this._flushRafId) {
        this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
      }
    }
  }

  /** Release only the failed pipeline's gate, then restore the visible baseline.
   * V2 bootstrap commits are buffered separately and replayed by the next snapshot. */
  _failColdIngest(myToken, baseline) {
    if (this._ingestToken !== myToken || this._unmounted) return;
    this._abortColdIngest({ drain: true });
    this._ingestProgressCount = 0;
    this.setState({ fileLoading: false, fileLoadingCount: 0 });
    try {
      this._rebuildRequestIndex(this.state.requests || []);
    } catch (error) {
      reportSwallowed('sse.cold-ingest-repair', error);
    } finally {
      // Do not rebuild a Codex prefix normalizer from already slimmed requests.
      this._liveConversationNormalizer = baseline.normalizer;
      this._currentSessionId = baseline.sessionId;
      this._sseSlimmer = baseline.slimmer;
    }
  }

  /** initSSE load_end 的分帧版主流程（移动端 hot/cold 分层提交原样保留）。 */
  async _runSseColdIngest(rawEntries, { isIncremental, unlockContextBar, preSlimmed = false }) {
    const myToken = ++this._ingestToken;
    this._ingestRunning = true;
    // These processors still belong to the visible baseline until React commits.
    const baseline = {
      normalizer: this._liveConversationNormalizer,
      sessionId: this._currentSessionId,
      slimmer: this._sseSlimmer,
    };
    try {
      const ctl = this._makeIngestCtl(myToken);
      const core = await this._runColdIngestCore(rawEntries, ctl, { preSlimmed });
      if (core.aborted) return;
      if (core.empty) {
        const st = { fileLoading: false, fileLoadingCount: 0 };
        if (this._v2Archive) {
          this._processEntries([]);
          this._sseSlimmer = null;
          Object.assign(st, { requests: [], mainAgentSessions: [], selectedIndex: null,
            hasMoreHistory: this._v2Archive.hasMore,
            shards: this._v2Archive.start.shard ? { hasMore: this._v2Archive.hasMore } : null,
            shardPrependCount: 0 });
        }
        if (unlockContextBar) st.contextBarLocked = false;
        return await this._commitColdIngest(myToken, st);
      }
      const { entries, mainAgentSessions, filtered } = core;
      const historyView = this._isLocalLog
        ? { viewMode: mainAgentSessions.length > 0 ? 'chat' : 'raw' }
        : {};

      // P1: 移动端 hot/cold 分层
      if (isMobile && mainAgentSessions.length > HOT_SESSION_COUNT) {
        const sessionIndex = buildSessionIndex(entries, mainAgentSessions);
        const fullIndex = isIncremental
          ? mergeSessionIndices(this.state.sessionIndex, sessionIndex)
          : sessionIndex;
        const unslimmed = entries.map(e => e._slimmed ? restoreSlimmedEntry(e, entries) : e);
        const { hotEntries, allSessions, coldGroups } = splitHotCold(
          unslimmed, mainAgentSessions, fullIndex, HOT_SESSION_COUNT, this._pinnedSessionIdSet()
        );
        this._sseSlimmer = null;
        // 冷 session entries 异步写入 IndexedDB
        const pn = this.state.projectName;
        if (pn) {
          for (const [sid, coldEntries] of coldGroups) {
            saveSessionEntries(pn, sid, coldEntries);
          }
          // 主缓存保存全量 entries（而非 hotEntries），确保下次缓存恢复时有完整数据
          saveEntries(pn, entries);
        }
        // Fix #4: selectedIndex 基于 hotEntries 而非全量 filtered
        const hotFiltered = hotEntries.filter(e => isRelevantRequest(e));
        const newState = {
          ...historyView,
          requests: hotEntries,
          selectedIndex: hotFiltered.length > 0 ? hotFiltered.length - 1 : null,
          mainAgentSessions: allSessions,
          sessionIndex: fullIndex,
          fileLoading: false,
          fileLoadingCount: 0,
        };
        // 增量模式保留缓存恢复时设的 hasMoreHistory；非增量（limit）模式用服务端的值
        // hasMoreHistory 必须 AND 上 _oldestTs 非空，否则后续 loadMoreHistory() 会拼 before=null 触发 400
        if (!isIncremental) {
          newState.hasMoreHistory = this._v2Archive ? !!this._v2Archive.hasMore : !!this._hasMoreHistory && !!this._oldestTs;
          newState.shards = this._v2Archive?.start.shard ? { hasMore: this._v2Archive.hasMore } : null;
          newState.shardPrependCount = 0;
        }
        if (unlockContextBar) newState.contextBarLocked = false;
        return await this._commitColdIngest(myToken, newState);
      } else {
        const newState = {
          ...historyView,
          requests: entries,
          selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
          mainAgentSessions,
          fileLoading: false,
          fileLoadingCount: 0,
        };
        if (!isIncremental) {
          newState.hasMoreHistory = this._v2Archive ? !!this._v2Archive.hasMore : !!this._hasMoreHistory && !!this._oldestTs;
          newState.shards = this._v2Archive?.start.shard ? { hasMore: this._v2Archive.hasMore } : null;
          newState.shardPrependCount = 0;
        }
        if (unlockContextBar) newState.contextBarLocked = false;
        return await this._commitColdIngest(myToken, newState, () => {
          if (isMobile && this.state.projectName) {
            saveEntries(this.state.projectName, entries);
          }
        });
      }
    } catch (error) {
      reportSwallowed('sse.cold-ingest', error, { token: myToken });
      this._failColdIngest(myToken, baseline);
      // V2 bootstrap must stay unready and let its existing caller retry.
      throw error;
    }
  }

  /** loadLocalLogFile load_end 的分帧版主流程。 */
  async _runLocalLogIngest(rawEntries) {
    const myToken = ++this._ingestToken;
    this._ingestRunning = true;
    // History-switcher loads must not inherit live-session seeds.
    const ctl = this._makeIngestCtl(myToken);
    const core = await this._runColdIngestCore(rawEntries, ctl);
    if (core.aborted) return;
    if (core.empty) {
      this._commitColdIngest(myToken, { fileLoading: false, fileLoadingCount: 0 });
      return;
    }
    this._commitColdIngest(myToken, {
      requests: core.entries,
      selectedIndex: core.filtered.length > 0 ? core.filtered.length - 1 : null,
      mainAgentSessions: core.mainAgentSessions,
      fileLoading: false,
      fileLoadingCount: 0,
      // logfile 只读模式恒为全量，无「加载更早」分页
      hasMoreHistory: this._isLocalLog ? false : (!!this._hasMoreHistory && !!this._oldestTs),
    });
  }

  componentDidMount() {
    // 清掉旧版浏览器本地 cxv_pinnedSession_* 残留（一次性）。
    this._cleanupLegacyPinKeys();
    // 全局键盘缩放监听(Cmd/Ctrl +/-/0)仅 Electron 注册——驱动原生 setZoomFactor 并与下拉同步。
    // 纯浏览器**不**注册,把 Cmd/Ctrl +/- 交还浏览器原生缩放(不拦截)。unmount 时按同一 ref 卸载。
    if (hasNativeZoom) window.addEventListener('keydown', this._onScaleKeydown);
    // 拖拽被 Esc/失焦取消时 dragleave/drop 都不会触发，用 dragend/drop 兜底清掉
    // 分区遮罩与全屏 overlay（FileExplorer 有同款兜底）；否则遮罩会卡到下一次拖拽。
    // The drop reset runs in the capture phase: some controls inside the chat
    // zone (e.g. ArchivePreview's 5px tree sash) stopPropagation() the drop to
    // refuse an upload, which would also swallow a bubble-phase document
    // listener and leave the zone mask stranded. Capture runs before the
    // target's stopPropagation, so the reset still fires.
    document.addEventListener('dragend', this._resetDragFeedback);
    document.addEventListener('drop', this._resetDragFeedback, true);
    // codex-settings / preferences fetch 由 SettingsProvider 集中触发;
    // 这里仅订阅其 Promise,把字段同步到本地 state(沿用现有 13+ 个 setState 消费链路)。
    this.context._codexSettingsReady.then(data => {
        if (this._unmounted) return;
      if (!data) return;
      // showThinkingSummaries 不再镜像进 state —— render 经 _prefValues() 直接读
      // context.codexSettings,fetch 回包触发 Provider 重渲染即生效。勿在此重加 setState。
      if (data.codexAvailable === false) this.setState({ codexMissing: true });
      if (typeof data.codexProjectModel === 'string' && data.codexProjectModel) {
        this.setState({ codexProjectModel: data.codexProjectModel });
      }
    });

    // ─── Approval modal: subscribe to electron main → tabBridge ──────────────────
    // No-op when running in pure web mode — window.tabBridge is only injected by tab-content-preload.js.
    // Subscription handles保存到 instance 以便 unmount 时卸载，避免 webContents reload 累加监听。
    this._tabBridgeDisposers = [];
    if (typeof window !== 'undefined' && window.tabBridge) {
      try {
        const offTabId = window.tabBridge.onTabIdInit?.((tabId) => {
          this.setState({ ownTabId: tabId });
        });
        const offBroadcast = window.tabBridge.onApprovalBroadcast?.((payload) => {
          if (!payload) return;
          // ownPending 只取计数（main 进程的 ptyPlan/ask Map 序列化为 [{id, projectName, ...}]）。
          // 不重写 approvalGlobal——闭包内的 handlers / questions 无法跨 IPC 还原，
          // 权威源仍是 ChatView 的 pendingAsk / pendingPtyPlan（WS 重连服务端会重放）。
          const op = payload.ownPending;
          const ownPendingCount = (op && typeof op === 'object')
            ? { ask: Array.isArray(op.ask) ? op.ask.length : 0, ptyPlan: Array.isArray(op.ptyPlan) ? op.ptyPlan.length : 0 }
            : { ask: 0, ptyPlan: 0 };
          this.setState((prev) => ({
            ownTabId: payload.ownTabId != null ? payload.ownTabId : prev.ownTabId,
            approvalOtherTabs: Array.isArray(payload.others) ? payload.others : [],
            approvalOwnPending: ownPendingCount,
          }));
        });
        if (typeof offTabId === 'function') this._tabBridgeDisposers.push(offTabId);
        if (typeof offBroadcast === 'function') this._tabBridgeDisposers.push(offBroadcast);
      } catch {}
    }

    // 等 SettingsProvider 完成 /api/preferences fetch,把字段同步到本地 state。
    // setLang / setCodexConfigDir 已由 Provider 处理,这里不再重复。
    // initSSE 仍可读 this._prefsReady(getter 代理到 context),resume_prompt 行为不变。
    this.context._prefsReady.then(data => this._hydratePrefsFromData(data));

    // 获取系统用户头像和名字
    fetch(apiUrl('/api/user-profile'))
      .then(res => res.json())
      .then(data => { if (!this._unmounted) this.setState({ userProfile: data }); })
      .catch(() => { });

    this._initializeViewerFromLocation();
  }

  _initializeViewerFromLocation() {
    const params = new URLSearchParams(window.location.search);
    const logfile = params.get('logfile');
    if (logfile || !viewerSessionLink(window.location.href, window.history.state)) {
      this._initializeViewer(params, logfile);
      return;
    }
    void this._bootSessionLink(params);
  }

  async _bootSessionLink(params) {
    const source = new URL(window.location.href);
    const scope = sdkWorkspaceScope(source.href, window.history.state);
    const controller = new AbortController();
    this._sessionLinkController = controller;
    let resolved, linkedToken, fromAlias;
    try {
      const token = decodeURIComponent(source.hash.slice(2)).trim();
      linkedToken = resolveViewerSessionToken(token, window);
      fromAlias = linkedToken !== token;
      if (linkedToken) {
        const key = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(linkedToken) ? 'sid' : 'project';
        const response = await fetch(apiUrl(`/api/resolve-session?${new URLSearchParams({ [key]: linkedToken })}`), {
          signal: controller.signal,
        });
        if (response.ok) resolved = await response.json();
      }
    } catch (error) {
      if (error?.name !== 'AbortError') reportSwallowed('log-v2.session-link', error);
    } finally {
      if (this._sessionLinkController === controller) this._sessionLinkController = null;
    }
    if (this._unmounted || sdkWorkspaceScope(window.location.href, window.history.state) !== scope) return;
    if (resolved?.ok === true && typeof resolved.file === 'string' && resolved.file) {
      const target = new URL(window.location.href);
      // Retire live routing before any archive reads. Keep a shareable hash-only
      // route so later history navigation can resolve a different archive.
      if (fromAlias || target.searchParams.has('instance') || target.searchParams.has('workspaces') || target.searchParams.has('resume')) {
        if (fromAlias) target.hash = '#/' + linkedToken;
        target.searchParams.delete('instance');
        target.searchParams.delete('workspaces');
        target.searchParams.delete('resume');
        window.history.replaceState(window.history.state, '', target);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } else {
        this._initializeViewer(params, resolved.file);
      }
      return;
    }
    message.warning(t('ui.deepLink.notFound'));
    this._initializeViewer(params, null);
  }

  _initializeViewer(params, logfile) {
    this._liveLinkScope = logfile ? null : sdkWorkspaceScope(window.location.href, window.history.state);
    this.refreshProxyProfiles({ autoMatch: !logfile });

    // 获取当前监控的项目名称
    fetch(apiUrl('/api/project-name'))
      .then(res => res.json())
      .then(data => {
        if (this._unmounted) return;
        if (data.instanceKey && !logfile && !params.has('instance') && params.get('workspaces') !== '1') {
          window.location.replace(sdkWorkspacePageUrl(window.location.href, data.instanceKey));
          return;
        }
        const projectName = data.projectName || '';
        this._setContextCompactionStorageScope(projectName);
        this.setState({ projectName }, () => this._applyDocTitle(projectName));
        this._resubscribeAlias(projectName);
        // 移动端：从缓存恢复数据，在 SSE 数据到达前立即渲染
        if (isMobile && !params.has('instance') && projectName && !logfile && this.state.requests.length === 0) {
          const resumeId = this._lastSdkResumeId;
          loadEntries(projectName).then(cached => {
            if (this._unmounted || this._lastSdkResumeId !== resumeId) return;
            if (cached && this.state.requests.length === 0) {
              this._batchSlim(cached);
              const { mainAgentSessions, filtered } = this._processEntries(cached);
              // P1: 缓存恢复也做 hot/cold 分层，避免全量数据驻留内存
              if (mainAgentSessions.length > HOT_SESSION_COUNT) {
                const sessionIndex = buildSessionIndex(cached, mainAgentSessions);
                // slimmer 全平台：split 前还原 slimmed entries，确保 IndexedDB / hot 数据完整
                const unslimmed = cached.map(e => e._slimmed ? restoreSlimmedEntry(e, cached) : e);
                const { hotEntries, allSessions } = splitHotCold(
                  unslimmed, mainAgentSessions, sessionIndex, HOT_SESSION_COUNT, this._pinnedSessionIdSet()
                );
                this._sseSlimmer = null;
                const hotFiltered = hotEntries.filter(e => isRelevantRequest(e));
                // 计算 _oldestTs 供"加载更多"使用
                this._oldestTs = hotEntries.length > 0 ? hotEntries[0].timestamp : null;
                this.setState({
                  requests: hotEntries,
                  selectedIndex: hotFiltered.length > 0 ? hotFiltered.length - 1 : null,
                  mainAgentSessions: allSessions,
                  sessionIndex,
                  hasMoreHistory: !!this._oldestTs,
                  fileLoading: false,
                });
              } else {
                this._oldestTs = cached.length > 0 ? cached[0].timestamp : null;
                this.setState({
                  requests: cached,
                  selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
                  mainAgentSessions,
                  hasMoreHistory: !!this._oldestTs,
                  fileLoading: false,
                });
              }
            }
          });
        }
      })
      .catch(() => { });

    // 检测 CLI 模式 / 工作区模式
    fetch(apiUrl('/api/cli-mode'))
      .then(res => res.json())
      .then(data => {
        if (this._unmounted || logfile) return;
        if (data.workspaceMode || ((data.sdkMode || data.ptyMode) && params.get('workspaces') === '1')) {
          this.setState({ cliMode: true, sdkMode: !!data.sdkMode, ptyMode: !!data.ptyMode, ptyQueueAvailable: !!data.ptyQueueAvailable, workspaceMode: true, isWorkspaceServer: true });
        } else if (data.cliMode) {
          this.setState({ cliMode: true, sdkMode: !!data.sdkMode, ptyMode: !!data.ptyMode, ptyQueueAvailable: !!data.ptyQueueAvailable,
            ...(!this.props.initialWorkspace && { viewMode: 'chat' }) });
        }
      })
      .catch(() => { });

    // 检查是否是通过 ?logfile= 打开的历史日志
    if (logfile) {
      this.loadLocalLogFile(logfile);
    } else {
      // Switching an already loaded app needn't wait for the cold-boot idle callback.
      if (this.props.initialWorkspace) this.initSSE();
      else this._scheduleInitSSE();
    }
  }

  componentWillUnmount() {
    window.removeEventListener('keydown', this._onScaleKeydown);
    document.removeEventListener('dragend', this._resetDragFeedback);
    document.removeEventListener('drop', this._resetDragFeedback, true);
    if (Array.isArray(this._tabBridgeDisposers)) {
      for (const off of this._tabBridgeDisposers) {
        try { off(); } catch {}
      }
      this._tabBridgeDisposers = null;
    }
    this._unmounted = true;
    this._sessionLinkController?.abort();
    this._streamTransport.closeAll();
    this._v2Epoch++;
    this._v2SnapshotController?.abort();
    this._v2PageController?.abort();
    this._v2PageController = null;
    if (this.eventSource) this.eventSource.close();
    if (this._v2LiveSource) { this._v2LiveSource.close(); this._v2LiveSource = null; }
    if (this._v2LiveRetryTimer) { clearTimeout(this._v2LiveRetryTimer); this._v2LiveRetryTimer = null; }
    if (this._v2RetryTimer) { clearTimeout(this._v2RetryTimer); this._v2RetryTimer = null; }
    if (this._localLogES) { this._localLogES.close(); this._localLogES = null; }
    if (this._autoSelectTimer) clearTimeout(this._autoSelectTimer);
    if (this._loadingCountTimer) cancelAnimationFrame(this._loadingCountTimer);
    if (this._loadingCountRafId) cancelAnimationFrame(this._loadingCountRafId);
    if (this._cacheSaveTimer) clearTimeout(this._cacheSaveTimer);
    if (this._evictionTimer) clearTimeout(this._evictionTimer);
    if (this._sseTimeoutTimer) clearTimeout(this._sseTimeoutTimer);
    if (this._sseReconnectTimer) clearTimeout(this._sseReconnectTimer);
    if (this._streamingOffTimer) clearTimeout(this._streamingOffTimer);
    if (this._streamingRaf) { cancelAnimationFrame(this._streamingRaf); this._streamingRaf = null; }
    if (this._clearOptimisticTimer) clearTimeout(this._clearOptimisticTimer);
    if (typeof this._aliasOff === 'function') { try { this._aliasOff(); } catch {} this._aliasOff = null; }
    this._pendingStreamingLatest = null;
  }

  // ─── SSE 通信 ───────────────────────────────────────────

  // SSE 心跳超时检测：45s 内无任何事件则判定连接断开
  _armSSETimeout = () => {
    if (this._sseTimeoutTimer) clearTimeout(this._sseTimeoutTimer);
    this._sseTimeoutTimer = null;
    if (this._unmounted || this._isLocalLog) return;
    this._sseTimeoutTimer = setTimeout(() => {
      this._sseTimeoutTimer = null;
      console.warn('SSE heartbeat timeout, reconnecting...');
      this._reconnectSSE();
    }, 45000);
  };

  _resetSSETimeout = () => {
    this._sseReconnectCount = 0;
    this._sseExhaustedNotified = false;
    if (this._sseReconnectTimer) { clearTimeout(this._sseReconnectTimer); this._sseReconnectTimer = null; }
    this._armSSETimeout();
  };

  // 不关闭 EventSource —— 连接是会话级单例，workspace 切换复用同一条连接。
  _scheduleInitSSE() {
    const start = () => { if (!this._unmounted) this.initSSE(); };
    // Windows 冷启动时 V8 需要 3-5 秒编译 ~7MB JS bundle（热启动有 Code Cache 则 <0.5s）。
    // timeout 设为 5 秒确保编译完成后再建 SSE 连接，避免数据处理与编译竞争导致 tab 崩溃。
    // 浏览器空闲时会提前触发（不必等满 5 秒），所以对热启动/Mac 无感知延迟。
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(start, { timeout: 5000 });
    } else {
      requestAnimationFrame(() => requestAnimationFrame(start));
    }
  }

  _teardownTransientLiveState = () => {
    this._pendingEntries = [];
    if (this._flushRafId) { cancelAnimationFrame(this._flushRafId); this._flushRafId = null; }
    if (this._streamingOffTimer) { clearTimeout(this._streamingOffTimer); this._streamingOffTimer = null; }
    if (this._loadingCountRafId) { cancelAnimationFrame(this._loadingCountRafId); this._loadingCountRafId = null; }
    this._chunkedEntries = [];
    this._chunkedTotal = 0;
    this._isIncremental = false;
    this._sseSlimmer = null;
    // 分帧管线闸门兜底复位（_pendingEntries 已清空，缓冲不泄洪直接丢弃）
    this._ingestToken++;
    this._ingestRunning = false;
    this._liveGateBuffer = [];
  };

  _reconnectSSE() {
    if (this._isLocalLog || this._unmounted || this._sseReconnectTimer) return;
    if (this._sseTimeoutTimer) { clearTimeout(this._sseTimeoutTimer); this._sseTimeoutTimer = null; }
    // SSE 连接真死（心跳超时 / 重试上限），清除流式 overlay 避免卡死
    if (this.state.streamingLatest) this.setState({ streamingLatest: null });
    const exhausted = this._sseReconnectCount >= 10;
    if (exhausted && !this._sseExhaustedNotified) {
      this._sseExhaustedNotified = true;
      message.warning(t('ui.sseReconnectExhausted'));
    }
    if (!exhausted) this._sseReconnectCount = (this._sseReconnectCount || 0) + 1;
    if (this.eventSource) { this.eventSource.close(); this.eventSource = null; }

    // The V2 snapshot and live log have their own recovery path. A control
    // reconnect must not cancel their in-flight ingest or drop queued commits.
    if (!this._v2Archive) {
      // 必须在部分保存之前废弃在途分帧管线（review P1）：下方部分保存会同步跑
      // _processEntries → 清空 _requestIndexMap 等实例状态，若在途管线未先废弃，
      // 其下一批会基于被污染的状态继续写。
      // 不 drain 是有意的：闸门缓冲条目已由 interceptor 落盘，重连后 server replay
      // 必然重发；且下方 _teardownTransientLiveState 会清空 _pendingEntries，
      // drain 进去也会被立即清掉 —— 泄洪在此既无意义也有合并陈旧基线的风险。
      this._abortColdIngest();

      // 必须在 _teardownTransientLiveState() 之前，否则 _chunkedEntries 会被清零。
      if (this._chunkedEntries && this._chunkedEntries.length > 0 && isMobile) {
        try {
          const partial = [...this._chunkedEntries];
          if (Array.isArray(partial) && partial.length > 0) {
            this._batchSlim(partial);
            const { mainAgentSessions } = this._processEntries(partial);
            // 保持 fileLoading: true，重连后继续加载
            this.setState({ requests: partial, mainAgentSessions });
            if (this.state.projectName) {
              const meta = getCacheMeta();
              const existingCount = (meta && meta.projectName === this.state.projectName) ? meta.count : 0;
              if (partial.length >= existingCount) {
                saveEntries(this.state.projectName, partial);
              }
            }
          }
        } catch (e) {
          console.warn('Failed to save partial entries on reconnect:', e);
        }
      }

      this._teardownTransientLiveState();
    }
    if (this._streamingOffTimer) { clearTimeout(this._streamingOffTimer); this._streamingOffTimer = null; }
    this.setState({ isStreaming: false, contextBarLocked: false });
    if (this._sseReconnectTimer) clearTimeout(this._sseReconnectTimer);
    const delay = exhausted ? 30000 : Math.min(2000 * Math.pow(2, (this._sseReconnectCount || 1) - 1), 32000);
    this._sseReconnectTimer = setTimeout(() => {
      this._sseReconnectTimer = null;
      if (!this._unmounted && !this._isLocalLog) this.initSSE();
    }, delay);
  }

  animateLoadingCount(target, onDone) {
    if (this._loadingCountTimer) {
      cancelAnimationFrame(this._loadingCountTimer);
      this._loadingCountTimer = null;
    }
    const duration = Math.min(800, Math.max(300, target * 0.5));
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const current = Math.round(progress * target);
      this.setState({ fileLoadingCount: current });
      if (progress < 1) {
        this._loadingCountTimer = requestAnimationFrame(step);
      } else {
        this._loadingCountTimer = null;
        onDone();
      }
    };
    this._loadingCountTimer = requestAnimationFrame(step);
  }

  loadMoreHistory = () => this._loadV2History(false);

  loadAllHistory = () => this._loadV2History(true);

  _cancelV2History() {
    this._v2PageController?.abort();
    this._v2PageController = null;
    this._v2HistoryLoad = null;
    this._v2PendingPage = null;
    this._loadingMore = false;
    if (!this._unmounted) this.setState({ loadingMore: false });
  }

  async _loadV2History(all) {
    const archive = this._v2Archive;
    const epoch = this._v2Epoch;
    const isCurrent = () => !this._unmounted && archive === this._v2Archive && epoch === this._v2Epoch;
    if (!archive || (!archive.hasMore && !this._v2PendingPage)) return;
    const existing = this._v2HistoryLoad;
    if (existing?.archive === archive) {
      if (await existing.promise && all && !existing.all && isCurrent()) await this._loadV2History(true);
      return;
    }
    const controller = new AbortController();
    this._v2PageController = controller;
    this._loadingMore = true;
    this.setState({ loadingMore: true });
    const batch = { archive, all, promise: null };
    batch.promise = (async () => {
      do {
        const committed = await this._loadV2HistoryPage(archive, epoch, controller, all ? 500 : 100);
        if (!committed || !isCurrent()) return false;
      } while (all && archive.hasMore);
      return true;
    })();
    this._v2HistoryLoad = batch;
    try {
      await batch.promise;
    } finally {
      if (this._v2HistoryLoad === batch) this._v2HistoryLoad = null;
      if (this._v2PageController === controller) {
        this._v2PageController = null;
        this._loadingMore = false;
        if (!this._unmounted) this.setState({ loadingMore: false });
      }
    }
  }

  async _loadV2HistoryPage(archive, epoch, controller, limit) {
    let ingestToken = null, baseline = null;
    try {
      let pending = this._v2PendingPage;
      if (!pending || pending.archive !== archive || pending.epoch !== epoch) {
        const page = await fetchLogV2Page({
          handle: archive.objectStore.handle, archive: archive.start.archive, limit,
          ackPageToken: archive.pageAckToken, signal: controller.signal,
        });
        if (epoch !== this._v2Epoch || archive !== this._v2Archive) return;
        if (page && (typeof page.start.pageToken !== 'string' || !page.start.pageToken)) {
          throw new Error('V2 page response is missing its acknowledgement token');
        }
        const previousPart = archive.projectionPart;
        const added = archive.prependPage(page);
        const replace = previousPart !== archive.projectionPart;
        pending = { archive, epoch, page, rows: replace ? [...archive.rows] : added, replace };
        this._v2PendingPage = pending;
      }
      const { page, rows, replace } = pending;
      // Reuse the cold gate while an older part expands the projection base.
      // Existing and newly arriving live rows replay only after the prepend commits.
      baseline = { normalizer: this._liveConversationNormalizer, sessionId: this._currentSessionId, slimmer: this._sseSlimmer };
      ingestToken = ++this._ingestToken;
      this._ingestRunning = true;
      this._liveGateBuffer.push(...this._pendingEntries.splice(0));
      if (this._flushRafId) { cancelAnimationFrame(this._flushRafId); this._flushRafId = null; }
      const older = await this._projectV2Rows(rows, archive, { epoch, finalize: false });
      if (epoch !== this._v2Epoch || archive !== this._v2Archive || controller.signal.aborted) return;
      const stillCurrent = older.filter(entry => archive.state.winners.get(entry._v2Descriptor.entryKey)?.seq === entry._v2Descriptor.seq);
      const merged = replace ? stillCurrent : [...stillCurrent, ...this.state.requests];
      const selectedHandle = this.state.selectedIndex == null ? null
        : visibleRequests(this.state.requests, this.state.showAll)[this.state.selectedIndex]?._v2RowHandle;
      const core = await this._runColdIngestCore(merged, this._makeIngestCtl(ingestToken));
      if (core.aborted || epoch !== this._v2Epoch || archive !== this._v2Archive) return;
      const { entries, mainAgentSessions } = core;
      this._hasMoreHistory = archive.hasMore;
      const newState = {
        requests: entries, mainAgentSessions, hasMoreHistory: archive.hasMore,
        shards: archive.start.shard ? { hasMore: archive.hasMore } : null,
        shardPrependCount: (this.state.shardPrependCount || 0) + stillCurrent.length,
        selectedIndex: selectedHandle ? visibleRequests(entries, this.state.showAll).findIndex(row => row._v2RowHandle === selectedHandle) : null,
      };
      if (newState.selectedIndex < 0) newState.selectedIndex = null;
      if (isMobile && mainAgentSessions.length > HOT_SESSION_COUNT) {
        const sessionIndex = buildSessionIndex(entries, mainAgentSessions);
        const fullIndex = mergeSessionIndices(this.state.sessionIndex, sessionIndex);
        const unslimmed = entries.map(entry => entry._slimmed ? restoreSlimmedEntry(entry, entries) : entry);
        const { hotEntries, allSessions, coldGroups } = splitHotCold(
          unslimmed, mainAgentSessions, fullIndex, HOT_SESSION_COUNT, this._pinnedSessionIdSet()
        );
        this._sseSlimmer = null;
        if (this.state.projectName) {
          for (const [sessionId, coldEntries] of coldGroups) saveSessionEntries(this.state.projectName, sessionId, coldEntries);
          saveEntries(this.state.projectName, entries);
        }
        Object.assign(newState, { requests: hotEntries, mainAgentSessions: allSessions, sessionIndex: fullIndex });
      }
      const committed = await this._commitColdIngest(ingestToken, newState);
      if (!committed || epoch !== this._v2Epoch || archive !== this._v2Archive) return;
      archive.pageAckToken = page?.start?.pageToken || archive.pageAckToken;
      this._v2PendingPage = null;
      return true;
    } catch (error) {
      if (epoch !== this._v2Epoch || archive !== this._v2Archive || controller.signal.aborted || this._unmounted) return;
      if (ingestToken !== null) this._failColdIngest(ingestToken, baseline);
      if (error?.code === 'CXV_LOG_V2_WIRE_RESET_REQUIRED') {
        if (this._isLocalLog) this.loadLocalLogFile(this._localLogFile);
        else this._resetV2Communication();
      } else {
        reportSwallowed('log-v2.page', error);
        message.error(t('ui.loadMoreHistoryFailed'));
      }
    } finally {
      if (ingestToken !== null && this._ingestToken === ingestToken && this._ingestRunning
          && (epoch !== this._v2Epoch || controller.signal.aborted)) this._abortColdIngest();
    }
  }

  async _projectV2Rows(rows, archive, {
    signal = null,
    epoch = this._v2Epoch,
    finalize = true,
  } = {}) {
    const entries = [];
    const slimmer = createEntrySlimmer(isMainAgent);
    for (const row of rows) {
      if (signal?.aborted || epoch !== this._v2Epoch || archive !== this._v2Archive) {
        const error = new Error('V2 projection aborted');
        error.name = 'AbortError';
        throw error;
      }
      let entry = row;
      if (isV2ConversationCandidate(row)) {
        const projected = await archive.projectConversationDescriptor(row._v2Descriptor, { signal });
        entry = {
          ...projected,
          _v2RowHandle: row._v2RowHandle,
          _v2Descriptor: row._v2Descriptor,
          _classification: row._classification,
        };
      } else {
        entry = {
          ...row,
          body: { ...(row.body || {}) },
          response: row.response && typeof row.response === 'object'
            ? { ...row.response, body: { ...(row.response.body || {}) } }
            : row.response,
        };
      }
      entry = internMainAgentInput(entry, isMainAgent);
      stampConversationMessageCount(entry);
      entries.push(entry);
      slimmer.process(entry, entries, entries.length - 1);
      // The previous cumulative MainAgent input is pruned as soon as the next
      // row arrives, keeping only a bounded adjacent pair during projection.
      if (entries.length % INGEST_BATCH_SIZE === 0) await yieldToMain();
    }
    if (finalize) slimmer.finalize(entries);
    return entries;
  }

  _syncLiveSessionLink({ empty = false, owner = this._v2SessionLinkOwner } = {}) {
    if (!this._liveLinkScope || this._isLocalLog || this._unmounted
        || this._liveLinkScope !== sdkWorkspaceScope(window.location.href, window.history.state)) return;
    const sessionId = this._v2Archive?.start?.archive?.sessionId;
    if (!empty && (!sessionId || !this.state.mainAgentSessions.length)) return;
    try { replaceLiveSessionLink(window, empty ? null : sessionId, owner); }
    catch (error) { reportSwallowed('log-v2.live-session-link', error); }
  }

  async _initV2Snapshot() {
    const epoch = ++this._v2Epoch;
    this._v2SnapshotController?.abort();
    this._cancelV2History();
    const controller = new AbortController();
    this._v2SnapshotController = controller;
    try {
      this._v2Unavailable = false;
      const snapshotLimit = isMobile ? 200 : 400;
      const cacheScope = v2SnapshotCacheScope(snapshotLimit);
      const cached = await loadV2CachedSnapshot(cacheScope);
      if (epoch !== this._v2Epoch || this._unmounted) return false;
      let response = await fetchLogV2Snapshot({
        limit: snapshotLimit,
        knownCursor: cached?.end?.cursor,
        knownWindowCount: cached?.checkpoint?.winners?.length,
        signal: controller.signal,
      });
      let snapshot;
      try {
        snapshot = reconcileV2CachedSnapshot(cached, response);
      } catch (error) {
        if (!response.start.notModified) throw error;
        response = await fetchLogV2Snapshot({ limit: snapshotLimit, signal: controller.signal });
        if (response.start.notModified) throw error;
        snapshot = response;
      }
      if (epoch !== this._v2Epoch || this._unmounted) return false;
      let archive;
      try {
        archive = new LogV2Archive(snapshot);
      } catch (error) {
        if (!response.start.notModified) throw error;
        response = await fetchLogV2Snapshot({ limit: snapshotLimit, signal: controller.signal });
        snapshot = response;
        archive = new LogV2Archive(snapshot);
      }
      if (epoch !== this._v2Epoch || this._unmounted) return false;
      if (!response.start.notModified) saveV2CachedSnapshot(cacheScope, snapshot);
      this._v2Archive = archive;
      this._v2SessionLinkOwner = response.sessionLinkOwner;
      this._v2BootstrapReady = false;
      this._v2LiveNeedsReset = false;
      this._v2AppliedSeq = snapshot.end.cursor.throughSeq;
      this._startV2Live(snapshot, epoch);
      this._hasMoreHistory = !!snapshot.start.hasMore;
      const entries = await this._projectV2Rows(archive.rows, archive, { signal: controller.signal, epoch });
      const committed = await this._runSseColdIngest(entries, {
        isIncremental: false,
        unlockContextBar: false,
        preSlimmed: true,
      });
      if (epoch !== this._v2Epoch || this._unmounted) return false;
      if (!committed) throw new Error('V2 snapshot ingest did not commit');
      this._v2BootstrapReady = true;
      if (this._v2LiveNeedsReset) {
        this._v2LiveNeedsReset = false;
        this._resetV2Communication();
        return true;
      }
      this._syncLiveSessionLink();
      const buffered = this._v2LiveBuffer;
      this._v2LiveBuffer = [];
      for (const commit of buffered) this._queueV2Commit(commit, epoch);
      return true;
    } catch (error) {
      if (epoch === this._v2Epoch) {
        this._v2LiveSource?.close();
        this._v2LiveSource = null;
        if (this._v2LiveRetryTimer) { clearTimeout(this._v2LiveRetryTimer); this._v2LiveRetryTimer = null; }
        this._v2Archive = null;
        this._v2BootstrapReady = false;
        this._v2LiveBuffer = [];
        this._v2LiveNeedsReset = false;
        this._v2AppliedSeq = 0;
        this._v2Unavailable = error?.status === 404;
        if (this._v2Unavailable) this._syncLiveSessionLink({ empty: true, owner: error.sessionLinkOwner || null });
      }
      if (error?.code && error.code !== 'CXV_LOG_V2_SNAPSHOT_FAILED') {
        reportSwallowed('log-v2.snapshot', error);
      }
      return false;
    } finally {
      if (this._v2SnapshotController === controller) this._v2SnapshotController = null;
    }
  }

  hydrateV2Request = (handle, options = {}) => {
    if (!this._v2Archive) return Promise.reject(new Error('V2 archive is not loaded'));
    return this._v2Archive.hydrate(handle, options).catch((error) => {
      if (error?.code === 'CXV_LOG_V2_WIRE_RESET_REQUIRED') {
        if (this._isLocalLog && this._localLogFile) this.loadLocalLogFile(this._localLogFile);
        else this._resetV2Communication();
      }
      throw error;
    });
  };

  _startV2Live(snapshot, epoch) {
    this._v2LiveSource?.close();
    if (this._v2LiveRetryTimer) { clearTimeout(this._v2LiveRetryTimer); this._v2LiveRetryTimer = null; }
    const cursor = snapshot.end.cursor;
    const query = new URLSearchParams({
      generation: cursor.archive.generation,
      afterSeq: String(cursor.throughSeq),
      handle: snapshot.start.objectHandle,
    });
    const source = this._streamTransport.open(apiUrl(`/api/log-v2/live?${query}`));
    this._v2LiveSource = source;
    const fragments = new Map();
    const resetAfterBootstrap = () => {
      fragments.clear();
      source.close();
      if (epoch !== this._v2Epoch || source !== this._v2LiveSource) return;
      if (!this._v2BootstrapReady) {
        this._v2LiveNeedsReset = true;
        return;
      }
      this._resetV2Communication();
    };
    const acceptCommit = (commit) => {
      if (epoch !== this._v2Epoch) return;
      if (!this._v2BootstrapReady) {
        if (this._v2LiveBuffer.length >= 512) {
          reportSwallowed('log-v2.live-buffer', new Error('V2 bootstrap live buffer overflow'));
          resetAfterBootstrap();
          return;
        }
        this._v2LiveBuffer.push(commit);
      } else this._queueV2Commit(commit, epoch);
    };
    source.addEventListener('v2_commit', (event) => {
      try {
        acceptCommit(JSON.parse(event.data));
      } catch (error) {
        reportSwallowed('log-v2.live-commit', error);
      }
    });
    source.addEventListener('v2_fragment', (event) => {
      if (epoch !== this._v2Epoch) return;
      try {
        const frame = JSON.parse(event.data);
        if (frame.version !== LOG_V2_WIRE_VERSION) throw new Error('Unsupported V2 live fragment version');
        if (frame.kind === LOG_V2_WIRE_KINDS.fragmentStart) {
          if (frame.event !== 'v2_commit' || !Number.isSafeInteger(frame.parts) || frame.parts <= 0 || frame.parts > 4096
              || !Number.isSafeInteger(frame.bytes) || frame.bytes < 0
              || frame.bytes > LOG_V2_WIRE_LIMITS.maxFragmentedControlBytes
              || fragments.size >= 2 || fragments.has(frame.id)) {
            throw new Error('Invalid V2 live fragment header');
          }
          fragments.set(frame.id, { bytes: frame.bytes, parts: new Array(frame.parts) });
        } else if (frame.kind === LOG_V2_WIRE_KINDS.fragmentPart) {
          const pending = fragments.get(frame.id);
          if (!pending || !Number.isSafeInteger(frame.index) || frame.index < 0
              || frame.index >= pending.parts.length || pending.parts[frame.index] !== undefined
              || typeof frame.data !== 'string') throw new Error('Invalid V2 live fragment part');
          pending.parts[frame.index] = frame.data;
        } else if (frame.kind === LOG_V2_WIRE_KINDS.fragmentEnd) {
          const pending = fragments.get(frame.id);
          if (!pending || pending.parts.some(part => typeof part !== 'string')) throw new Error('Incomplete V2 live fragment');
          fragments.delete(frame.id);
          const binary = globalThis.atob(pending.parts.join(''));
          const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
          if (bytes.byteLength !== pending.bytes) throw new Error('V2 live fragment byte length mismatch');
          acceptCommit(JSON.parse(new TextDecoder().decode(bytes)));
        } else {
          throw new Error('Unknown V2 live fragment');
        }
      } catch (error) {
        fragments.clear();
        reportSwallowed('log-v2.live-fragment', error);
        resetAfterBootstrap();
      }
    });
    source.addEventListener('v2_reset', () => {
      resetAfterBootstrap();
    });
    source.addEventListener('v2_error', (event) => {
      try { reportSwallowed('log-v2.live-error', new Error(JSON.parse(event.data)?.message || 'V2 live error')); }
      catch (error) { reportSwallowed('log-v2.live-error', error); }
      resetAfterBootstrap();
    });
    source.onerror = () => {
      fragments.clear();
      source.close();
      if (epoch !== this._v2Epoch || source !== this._v2LiveSource) return;
      if (this._v2LiveRetryTimer) clearTimeout(this._v2LiveRetryTimer);
      this._v2LiveRetryTimer = setTimeout(() => {
        this._v2LiveRetryTimer = null;
        if (!this._unmounted && epoch === this._v2Epoch && source === this._v2LiveSource) {
          resetAfterBootstrap();
        }
      }, 500);
    };
  }

  _queueV2Commit(commit, epoch = this._v2Epoch) {
    const archive = this._v2Archive;
    this._v2LiveChain = this._v2LiveChain.then(async () => {
      if (!archive || epoch !== this._v2Epoch || archive !== this._v2Archive) return;
      const seq = commit?.frame?.timeline?.seq;
      if (Number.isSafeInteger(seq) && seq <= this._v2AppliedSeq) return;
      if (!Number.isSafeInteger(seq) || seq !== this._v2AppliedSeq + 1) {
        const error = new Error('V2 live sequence gap');
        error.code = 'CXV_LOG_V2_WIRE_GAP';
        throw error;
      }
      const row = archive.applyCommit(commit.frame, commit.summary);
      let entry = row;
      if (isV2ConversationCandidate(row)) {
        const projected = await archive.projectConversation(row._v2RowHandle);
        if (epoch !== this._v2Epoch || archive !== this._v2Archive) return;
        entry = {
          ...projected,
          _v2RowHandle: row._v2RowHandle,
          _v2Descriptor: row._v2Descriptor,
          _classification: row._classification,
        };
      } else if (row) {
        entry = { ...row, body: { ...(row.body || {}) } };
      }
      if (entry && !this.handleEntryObject(entry)) throw new Error('V2 live entry enqueue failed');
      this._v2AppliedSeq = seq;
    }).catch(error => {
      if (error?.name !== 'AbortError') {
        reportSwallowed('log-v2.live-apply', error);
        if (epoch === this._v2Epoch) this._resetV2Communication();
      }
    });
  }

  _resetV2Communication() {
    this._v2Epoch++;
    this._v2SnapshotController?.abort();
    this._cancelV2History();
    this._v2SnapshotController = null;
    this._teardownTransientLiveState();
    this._v2LiveSource?.close();
    this._v2LiveSource = null;
    if (this._v2LiveRetryTimer) { clearTimeout(this._v2LiveRetryTimer); this._v2LiveRetryTimer = null; }
    this._v2Archive = null;
    this._v2BootstrapReady = false;
    this._v2LiveNeedsReset = false;
    this._v2LiveBuffer = [];
    this._v2AppliedSeq = 0;
    this._v2LiveChain = Promise.resolve();
    this._v2InitAttempted = false;
    if (this._v2RetryTimer) { clearTimeout(this._v2RetryTimer); this._v2RetryTimer = null; }
    if (this.eventSource) { this.eventSource.close(); this.eventSource = null; }
    if (!this._unmounted) this.initSSE();
  }

  initSSE() {
    if (this._unmounted || this._isLocalLog) return;
    if (!this.eventSource && !this._sseReconnectTimer) this._initControlSSE();
    if (!this._v2InitAttempted) {
      this._v2InitAttempted = true;
      const pending = this._initV2Snapshot();
      const epoch = this._v2Epoch;
      pending.then((started) => {
        if (this._unmounted || epoch !== this._v2Epoch) return;
        if (started || this._v2Unavailable) {
          if (this._v2Unavailable) this.setState({ fileLoading: false, fileLoadingCount: 0 });
          if (this._v2Unavailable) {
            this._v2InitAttempted = false;
            this._v2RetryTimer = setTimeout(() => {
              this._v2RetryTimer = null;
              if (!this._unmounted) this.initSSE();
            }, 2000);
          }
          return;
        }
        this.setState({ fileLoading: false, fileLoadingCount: 0 });
        this._v2InitAttempted = false;
        this._v2RetryTimer = setTimeout(() => {
          this._v2RetryTimer = null;
          if (!this._unmounted) this.initSSE();
        }, 1000);
      });
    }
  }

  _onTurnEndVoice(data) {
    const vp = this.state.approvalPrefs?.voicePack;
    if (!vp?.enabled || !vp.events?.turnEnd) return;
    const serverTs = data.ts || null;
    const last = this._lastAgentLoopEnd;
    if (last && (!serverTs || serverTs <= last.ts + AGENT_LOOP_END_SUPPRESS_MS)
      && (!data.sessionId || !last.sessionId || data.sessionId === last.sessionId)) return;
    try { playVoiceEvent('turnEnd', vp, { dedupeKey: `turnEnd:${serverTs || Date.now()}` }); } catch { /* isolated */ }
  }

  _onAgentLoopVoice(phase, data) {
    // Unlike API activity, these frames carry the accepted logical turn identity.
    // An old end must not ring in a newer turn. SDK loading already uses the
    // authoritative whole-turn WS state; do not add a competing loading writer.
    const old = this._voiceLoop;
    const epoch = Number.isFinite(data.turnStartedAt) ? data.turnStartedAt : 0;
    if (epoch && old?.epoch && epoch < old.epoch) return;
    if (phase === 'end' && old?.phase === 'start' && old.turnId && data.turnId && old.turnId !== data.turnId) return;
    if (phase === 'start' && old && old.turnId === data.turnId && old.phase === 'end') return;
    if (phase === 'start' && (!old || old.turnId !== data.turnId)) this._lastAgentLoopEnd = null;
    this._voiceLoop = { turnId: data.turnId, epoch, phase };
    const eventKey = phase === 'start' ? 'agentLoopStart' : 'agentLoopEnd';
    const vp = this.state.approvalPrefs?.voicePack;
    if (!vp?.enabled || !vp.events?.[eventKey]) return;
    try {
      const played = playVoiceEvent(eventKey, vp, { dedupeKey: `${eventKey}:${data.turnId || data.ts || Date.now()}` });
      // Same contract as upstream: true means the existing player accepted the
      // cue (possibly queued), not proof that the device speaker was audible.
      if (phase === 'end' && played) {
        this._lastAgentLoopEnd = { ts: data.ts || Date.now(), sessionId: data.sessionId || null };
      }
    } catch { /* voice must never affect the turn */ }
  }

  _onScheduledTasks(data) {
    publishScheduledTaskEvent(data);
    if (data.type !== 'task_run') return;
    if (data.status === 'running') return; // in-progress marker, no toast
    // Dedup across channels: a bound + parallel channel both receive their frames.
    if (!this._schedRunToastSeen) this._schedRunToastSeen = new Set();
    if (data.runId) {
      if (this._schedRunToastSeen.has(data.runId)) return;
      this._schedRunToastSeen.add(data.runId);
      if (this._schedRunToastSeen.size > 200) { this._schedRunToastSeen.clear(); }
    }
    const summary = (data.summary || '').slice(0, 40);
    try {
      if (data.status === 'completed') message.success(t('ui.schedule.toast.completed', { summary }));
      else if (data.status === 'error') message.error(t('ui.schedule.toast.error', { summary, reason: reasonLabel(data.reason) }));
      else if (data.status === 'failed') message.error(t('ui.schedule.toast.dispatchFailed', { summary, reason: reasonLabel(data.reason) }));
      else if (data.status === 'missed') message.warning(t('ui.schedule.toast.missed', { summary }));
      // dispatched / skipped stay silent by design (the message appears in the session).
    } catch (err) { reportSwallowed('sse.scheduled_tasks.toast', err); }
  }

  _initControlSSE() {
    if (this._unmounted || this._isLocalLog) return;
    if (this._sseReconnectTimer) { clearTimeout(this._sseReconnectTimer); this._sseReconnectTimer = null; }
    if (this.eventSource) { this.eventSource.close(); this.eventSource = null; }
    // Arm even before open: a blackholed first connection must consume the same budget.
    this._armSSETimeout();
    try {
      this.eventSource = this._streamTransport.open(apiUrl('/events?controlOnly=1'));
      // 每次收到任何 SSE 事件（包括心跳注释帧触发的隐式活动）都重置超时
      this.eventSource.onmessage = (event) => { this._resetSSETimeout(); this.handleEventMessage(event); };
      this.eventSource.onopen = () => { this._resetSSETimeout(); };
      // Live streaming overlay: 直接更新 streamingLatest state（不走 reconstructor / dedup）
      // rAF coalesce + startTransition：每个 SSE chunk 只在下一帧合并成一次 setState，
      // 并标记为低优先级渲染，避免阻塞用户输入。最终 chunk 经 entry path 交付而非
      // stream-progress，所以丢掉 trailing stream-progress 是安全的。
      this.eventSource.addEventListener('stream-progress', (event) => {
        if (this._unmounted) return;
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data);
          const viewedInstance = new URLSearchParams(window.location.search).get('instance');
          if (viewedInstance !== null && data.instanceKey && data.instanceKey !== viewedInstance) return;
          // 防 stale：若 requests 中已有同 timestamp 的完成条目，说明最终 entry 已到达，
          // 此 chunk 是乱序/延迟到达的旧包，直接丢弃以免复活已清除的 overlay
          const existingFinal = this.state.requests.find(r => isStreamFinalEntry(r, data));
          if (existingFinal) return;
          if (isOlderStreamProgress(data, this._pendingStreamingLatest || this.state.streamingLatest)) return;
          // streamingLatest 生命周期只由两种信号终结（不再用短 timeout 兜底）：
          // 1) 正常：最终 entry 到达时 _flushPendingEntries 原子清除
          // 2) 异常：SSE 连接真死 (_reconnectSSE)
          // 避免长 thinking / 网络抖动 / 切 tab 等场景误杀 overlay。
          this._pendingStreamingLatest = {
            timestamp: data.timestamp,
            url: data.url,
            content: data.content || [],
            model: data.model,
            toolProgress: Array.isArray(data.toolProgress) ? data.toolProgress : [],
            requestId: data.requestId,
            turnStartedAt: data.turnStartedAt,
            sequence: data.sequence,
            updatedAt: Date.now(),
          };
          if (this._streamingRaf) return;
          this._streamingRaf = requestAnimationFrame(() => {
            this._streamingRaf = null;
            const pending = this._pendingStreamingLatest;
            this._pendingStreamingLatest = null;
            if (!pending) return;
            React.startTransition(() => {
              // The canonical final entry can commit between receipt and this
              // deferred paint (or while React rebases the transition).
              this.setState(prev => this._unmounted || prev.requests.some(r => isStreamFinalEntry(r, pending))
                || isOlderStreamProgress(pending, prev.streamingLatest) ? null : { streamingLatest: pending });
            });
          });
        } catch (e) { reportSwallowed('sse.stream-progress', e); }
      });
      // The update job is global to this server and never installs from a check.
      this.eventSource.addEventListener('update_progress', event => {
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data);
          if (this._applyUpdateJob) this._applyUpdateJob(data);
          else if (data?.status && (!data.updatedAt || !this.state.updateJob?.updatedAt || data.updatedAt >= this.state.updateJob.updatedAt)) this.setState({ updateJob: data });
        } catch (e) { reportSwallowed('sse.update_progress', e); }
      });
      this.eventSource.addEventListener('update_available', event => {
        try { const data = JSON.parse(event.data); this.setState({ updateInfo: { type: 'major', version: data.version } }); }
        catch (e) { reportSwallowed('sse.update_available', e); }
      });
      this.eventSource.addEventListener('update_major_available', (event) => {
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data);
          this.setState({ updateInfo: { type: 'major', version: data.version } });
        } catch (e) { reportSwallowed('sse.update_major_available', e); }
      });
      // 工作区模式事件
      this.eventSource.addEventListener('sdk_session_resumed', event => {
        try { this.handleSdkSessionResumed(JSON.parse(event.data)); }
        catch (error) { reportSwallowed('sse.sdk_session_resumed', error); }
      });
      this.eventSource.addEventListener('workspace_started', (event) => {
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data);
          // 取消旧动画，防止旧 full_reload 回调覆盖新数据
          if (this._loadingCountTimer) {
            cancelAnimationFrame(this._loadingCountTimer);
            this._loadingCountTimer = null;
          }
          // workspace 切换 = baseline 重置：废弃在途分帧管线，防旧项目的巨型基线
          // 在切换后才提交、覆盖新项目数据（闸门缓冲属旧项目，直接丢弃不泄洪）
          this._abortColdIngest();
          this._rebuildRequestIndex([]);
          // 切项目要连 _currentSessionId 一并清掉：否则 _maintainPinState 的
          // fallback 会拿旧项目的会话 id 误锁新项目。
          this._currentSessionId = null;
          this._setContextCompactionStorageScope(data.projectName || '');
          // SSE workspace switch — rebind alias subscription to the new
          // project before writing the title so the title reflects the new
          // alias if one exists. _applyDocTitle handles the "no alias"
          // fallback (used to be `${projectName} - CX Viewer` here; that
          // suffix is dropped — pure projectName for consistency with the
          // initial mount path).
          this._resubscribeAlias(data.projectName || '');
          this._applyDocTitle(data.projectName || '');
          // Invalidate the old archive immediately; do not wait for the
          // server-side active-file poll while the new workspace UI is live.
          if (this._v2Archive) this._resetV2Communication();
          // Reset isStreaming alongside streamingLatest — workspace switches happen
          // between user prompts and shouldn't leave streaming flags stuck. (turnEnd
          // false-fire on this transition is no longer a concern since we hook
          // turnEnd to the Stop SSE event, not to isStreaming falling-edge.)
          this.setState({
            workspaceMode: false,
            projectName: data.projectName || '',
            viewMode: 'chat',
            cliMode: true,
            requests: [],
            mainAgentSessions: [],
            // 切项目：清空旧项目的本地 pin，后续数据加载时自动跟随最新会话。
            pinnedSessionTs: null,
            selectedIndex: null,
            streamingLatest: null,
            isStreaming: false,
            // workspace 切换 = cwd 切换 → codex 的 lastModelUsage 也要重查；
            // 后端在 workspace_started 一并塞了新 cwd 对应的 hint，没有就清空。
            sdkModel: null, sdkReasoningEffort: null, sdkServiceTier: null,
            codexProjectModel: (typeof data.codexProjectModel === 'string' && data.codexProjectModel) ? data.codexProjectModel : null,
          });
          if (isMobile) clearEntries();
        } catch (e) { reportSwallowed('sse.workspace_started', e); }
      });
      this.eventSource.addEventListener('workspace_stopped', event => {
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data || '{}');
          if (data.instanceKey) { this.handleSdkWorkspaceClosed(data); return; }
        } catch (error) { reportSwallowed('sse.workspace_stopped', error); return; }
        this._teardownTransientLiveState();
        this._rebuildRequestIndex([]);
        this._currentSessionId = null; // 同 workspace_started：清旧会话 id，避免 lazy-lock 误锁
        this.setState({
          workspaceMode: true,
          sdkModel: null, sdkReasoningEffort: null, sdkServiceTier: null,
          requests: [],
          mainAgentSessions: [],
          projectName: '',
          pinnedSessionTs: null,
          selectedIndex: null,
          streamingLatest: null,
          contextBarLocked: false,
          isStreaming: false,
        });
      });
      const contextSource = this.eventSource;
      const contextInstance = new URLSearchParams(window.location.search).get('instance');
      this.eventSource.addEventListener('context_window', (event) => {
        if (this._unmounted || this._isLocalLog || this.eventSource !== contextSource
          || new URLSearchParams(window.location.search).get('instance') !== contextInstance) return;
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data);
          if (!data || typeof data !== 'object' || Array.isArray(data)
            || (contextInstance && data.instanceKey && data.instanceKey !== contextInstance)) return;
          const native = data.source === 'codex-rollout';
          if (native && (!data.instanceKey || !data.cwd || !data.sessionId
            || !Number.isFinite(Date.parse(data.timestamp)) || !Number.isFinite(Date.parse(data.turn_timestamp)))) return;
          // 收到新的 context_window 测量 → 同步解锁血条。
          // 兜底场景：onUserMessageSent / load_end fallback 都没触发解锁时
          //（WS 抖动、非增量 load、纯外部输入），SSE 推送的真实测量值就是
          //「会话已推进」的最强信号，避免 lock 永久卡 0%。
          this.setState(previous => {
            const owned = previous.contextWindow;
            if (owned?.source === 'codex-rollout') {
              // A generic archive notification cannot replace the live native
              // measurement and force rendering back to the last completed turn.
              // Compare time, never token count: real compaction may reduce it.
              if (!native || data.instanceKey !== owned.instanceKey || data.cwd !== owned.cwd
                || data.sessionId !== owned.sessionId || Date.parse(data.timestamp) < Date.parse(owned.timestamp)) return null;
            }
            return { contextWindow: data, contextBarOptimistic: false, contextBarLocked: false };
          }, () => {
            if (this.state.contextWindow === data && this._clearOptimisticTimer) {
              clearTimeout(this._clearOptimisticTimer); this._clearOptimisticTimer = null;
            }
          });
        } catch (e) { reportSwallowed('sse.context_window', e); }
      });
      this.eventSource.addEventListener('workflow_update', (event) => {
        this._resetSSETimeout();
        try {
          publishWorkflowUpdate(JSON.parse(event.data));
        } catch (e) { reportSwallowed('sse.workflow_update', e); }
      });
      this.eventSource.addEventListener('proxy_profile', (event) => {
        this._resetSSETimeout();
        try {
          const data = JSON.parse(event.data);
          if (data.profile || data.loadError || data.active) this.refreshProxyProfiles();
        } catch (e) { reportSwallowed('sse.proxy_profile', e); }
      });
      this.eventSource.addEventListener('ping', () => { this._resetSSETimeout(); });
      // server_config: server 启动时一次性推 turnEnd debounce ms（CXV_TURN_END_DEBOUNCE_MS
      // 可能改过默认值），前端拿这个值同步 voicePackPlayer 的 turnEnd cooldown，避免硬常数漂移。
      this.eventSource.addEventListener('server_config', (event) => {
        this._resetSSETimeout();
        try {
          const cfg = JSON.parse(event?.data || '{}');
          if (typeof cfg.turnEndDebounceMs === 'number') setTurnEndCooldownMs(cfg.turnEndDebounceMs);
        } catch { /* tolerate parse error */ }
      });
      // This app mounts one root per SDK instance. Keep voice receipts local to
      // that root and reject callbacks from a replaced source or navigated view.
      const voiceSource = this.eventSource;
      const voiceInstance = new URLSearchParams(window.location.search).get('instance');
      const voiceListener = handler => event => {
        if (this._unmounted || this._isLocalLog || this.eventSource !== voiceSource
          || new URLSearchParams(window.location.search).get('instance') !== voiceInstance) return;
        this._resetSSETimeout();
        let data;
        try { data = JSON.parse(event?.data || '{}'); } catch { return; }
        if (!data || typeof data !== 'object') return;
        const instance = data.instanceKey || data.instance;
        if (instance && voiceInstance && instance !== voiceInstance) return;
        if (data.project && this.state.projectName && data.project !== this.state.projectName) return;
        handler(data);
      };
      this.eventSource.addEventListener('im_log_update', voiceListener(data => {
        if (data.platform === 'dingtalk') window.dispatchEvent(new CustomEvent('cxv:im-log-update', { detail: { platform: data.platform } }));
      }));
      this.eventSource.addEventListener('scheduled_tasks', voiceListener(data => this._onScheduledTasks(data)));
      this.eventSource.addEventListener('turn_end', voiceListener(data => this._onTurnEndVoice(data)));
      this.eventSource.addEventListener('agent_loop_start', voiceListener(data => this._onAgentLoopVoice('start', data)));
      this.eventSource.addEventListener('agent_loop_end', voiceListener(data => this._onAgentLoopVoice('end', data)));
      this.eventSource.addEventListener('turn_active', voiceListener(data => {
        if (this.state.sdkMode) return;
        this._ptyTurnActive = data.active === true;
        clearTimeout(this._streamingOffTimer);
        this.setState({ isStreaming: this._ptyTurnActive,
          ...(this._ptyTurnActive && this.state.contextBarLocked ? { contextBarLocked: false } : {}) });
      }));
      this.eventSource.addEventListener('streaming_status', (e) => {
        if (this._unmounted || this.eventSource !== voiceSource
          || new URLSearchParams(window.location.search).get('instance') !== voiceInstance) return;
        this._resetSSETimeout();
        try {
          const data = JSON.parse(e.data);
          if (typeof data.instanceKey === 'string') {
            if (voiceInstance && data.instanceKey !== voiceInstance) return;
            if (!this._isLocalLog) {
              const model = typeof data.model === 'string' ? data.model.trim() : '';
              this.setState({ sdkModel: model && model.length <= 256 ? model : null,
                sdkReasoningEffort: typeof data.reasoningEffort === 'string' && data.reasoningEffort.length <= 64 ? data.reasoningEffort : null,
                sdkServiceTier: typeof data.serviceTier === 'string' && data.serviceTier.length <= 64 ? data.serviceTier : null });
            }
          }
          if (data.active) {
            // 立即显示 loading
            clearTimeout(this._streamingOffTimer);
            // agent 开始响应 = 新一轮已落实 → 顺手解锁血条。
            // 覆盖 onUserMessageSent 没触发的极端情况（WS 抖动 / 外部输入 /
            // pty 直接键入），避免 lock 永久卡 0%。
            const patch = { isStreaming: true };
            if (this.state.contextBarLocked) patch.contextBarLocked = false;
            this.setState(patch);
          } else {
            // 延迟隐藏，避免工具调用间隙导致 spinner 频繁闪烁
            clearTimeout(this._streamingOffTimer);
            this._streamingOffTimer = setTimeout(() => {
              if (!this._ptyTurnActive) this.setState({ isStreaming: false });
            }, 2000);
          }
        } catch (err) { reportSwallowed('sse.streaming_status', err); }
      });
      this.eventSource.onerror = () => {
        console.error('SSE连接错误');
        // 不清 streamingLatest：浏览器会自动 3s 重连，新 chunk 到达会覆盖 state；
        // 若彻底断连，45s heartbeat 超时触发 _reconnectSSE，那里会清 overlay；
        // 若流式已完成，最终 entry 的原子清除会收走 overlay。
      };
    } catch (error) {
      reportSwallowed('sse.init', error);
      this.setState({ fileLoading: false, fileLoadingCount: 0 });
    }
  }

  loadLocalLogFile(file) {
    this._loadLocalV2LogFile(file);
  }

  async _loadLocalV2LogFile(file) {
    this._isLocalLog = true;
    this._streamTransport.closeAll();
    this._localLogFile = file;
    if (this._sseTimeoutTimer) { clearTimeout(this._sseTimeoutTimer); this._sseTimeoutTimer = null; }
    if (this._sseReconnectTimer) { clearTimeout(this._sseReconnectTimer); this._sseReconnectTimer = null; }
    this._v2LiveSource?.close();
    this._v2LiveSource = null;
    if (this.eventSource) { this.eventSource.close(); this.eventSource = null; }
    if (this._localLogES) { this._localLogES.close(); this._localLogES = null; }
    const epoch = ++this._v2Epoch;
    this._v2SnapshotController?.abort();
    this._cancelV2History();
    const controller = new AbortController();
    this._v2SnapshotController = controller;
    this._abortColdIngest();
    this.setState({ fileLoading: true, fileLoadingCount: 0, hasMoreHistory: false });
    try {
      const snapshotLimit = isMobile ? 200 : 400;
      const cacheScope = v2SnapshotCacheScope(snapshotLimit, file);
      const cached = await loadV2CachedSnapshot(cacheScope);
      if (epoch !== this._v2Epoch || this._unmounted || this._localLogFile !== file) return;
      let response = await fetchLogV2Snapshot({
        file,
        readOnly: true,
        limit: snapshotLimit,
        knownCursor: cached?.end?.cursor,
        knownWindowCount: cached?.checkpoint?.winners?.length,
        signal: controller.signal,
      });
      let snapshot;
      try {
        snapshot = reconcileV2CachedSnapshot(cached, response);
      } catch (error) {
        if (!response.start.notModified) throw error;
        response = await fetchLogV2Snapshot({
          file, readOnly: true, limit: snapshotLimit, signal: controller.signal,
        });
        if (response.start.notModified) throw error;
        snapshot = response;
      }
      if (epoch !== this._v2Epoch || this._unmounted || this._localLogFile !== file) return;
      let archive;
      try {
        archive = new LogV2Archive(snapshot);
      } catch (error) {
        if (!response.start.notModified) throw error;
        response = await fetchLogV2Snapshot({
          file, readOnly: true, limit: snapshotLimit, signal: controller.signal,
        });
        snapshot = response;
        archive = new LogV2Archive(snapshot);
      }
      if (epoch !== this._v2Epoch || this._unmounted || this._localLogFile !== file) return;
      if (!response.start.notModified) saveV2CachedSnapshot(cacheScope, snapshot);
      this._v2Archive = archive;
      this._v2AppliedSeq = snapshot.end.cursor.throughSeq;
      this._hasMoreHistory = archive.hasMore;
      const entries = await this._projectV2Rows(archive.rows, archive, { signal: controller.signal, epoch });
      await this._runSseColdIngest(entries, {
        isIncremental: false,
        unlockContextBar: false,
        preSlimmed: true,
      });
    } catch (error) {
      if (epoch !== this._v2Epoch || this._unmounted || this._localLogFile !== file) return;
      this._v2Archive = null;
      this._v2AppliedSeq = 0;
      if (error?.name !== 'AbortError') {
        reportSwallowed('log-v2.local-snapshot', error);
        if (!this._unmounted) this.setState({ fileLoading: false, fileLoadingCount: 0 });
      }
    } finally {
      if (this._v2SnapshotController === controller) this._v2SnapshotController = null;
    }
  }

  handleEventMessage(event) {
    try {
      const entry = JSON.parse(event.data);
      this.handleEntryObject(entry);
    } catch (error) {
      reportSwallowed('sse.message', error, { dataLen: event.data?.length });
    }
  }

  handleEntryObject(entry) {
    try {
      // 冷启动分帧管线在途：live 条目入闸门缓冲，提交后统一泄洪（_commitColdIngest）。
      // 否则 live flush 会基于旧 prev.requests 合并、随后被管线的基线提交整体覆盖，
      // 且 _sseSlimmer 会对错误基线初始化（sessionMerge 脆弱区）。
      if (this._ingestRunning) {
        this._liveGateBuffer.push(entry);
        return true;
      }
      this._pendingEntries.push(entry);
      if (!this._flushRafId) {
        this._flushRafId = requestAnimationFrame(this._flushPendingEntries);
      }
      return true;
    } catch (error) {
      reportSwallowed('sse.entry', error);
      return false;
    }
  }

  _flushPendingEntries = () => {
    this._flushRafId = null;
    const batch = this._pendingEntries;
    this._pendingEntries = [];
    if (batch.length === 0) return;
    if (this._ingestRunning) { this._liveGateBuffer.push(...batch); return; }

    this.setState(prev => {
      if (this._ingestRunning) { this._liveGateBuffer.push(...batch); return null; }
      const requests = [...prev.requests]; // one copy per frame, not per message
      const selectedV2Handle = prev.selectedIndex == null
        ? null
        : visibleRequests(prev.requests, prev.showAll)[prev.selectedIndex]?._v2RowHandle || null;

      let mainAgentSessions = prev.mainAgentSessions;
      let shouldClearStreaming = false;  // 检测到最终 entry 时原子清除 Live overlay
      // 本窗口实时新会话（/clear、/resume）时推进本地 pin。
      let _newPinTs = null;

      // P0 perf: lazy init 增量剪枝器
      if (!this._sseSlimmer) {
        this._sseSlimmer = createIncrementalSlimmer(isMainAgent);
      }
      for (const rawEntry of batch) {
        // MainAgent 的 body.input 内 tool_result block.content 走共享池（lazy-clone 三层
        // input/content/block）；SubAgent / Teammate 原始报文不改写。下方会 mutate `messages[i]._timestamp`
        //     的安全前提：浅 clone 仅 spread 顶层字段保留 _timestamp 写位；共享的
        //     block.content 是 string primitive 不可变，跨 entry 共享 ref 不会串扰。
        const entry = internMainAgentInput(rawEntry, isMainAgent);
        stampConversationMessageCount(entry);
        const key = `${entry.timestamp}|${entry.url}`;
        const existingIndex = this._requestIndexMap.get(key);

        if (existingIndex !== undefined) {
          inheritToolSnapshotOnDedup(requests[existingIndex], entry);
          if (entry._v2RowHandle) {
            // V2 winner order follows the latest physical commit. Move a
            // replacement to the tail instead of preserving the legacy slot.
            requests.splice(existingIndex, 1);
            requests.push(entry);
            // Reordering invalidates the slimmer's positional state, but this
            // is still the same live stream.  Clearing the reconstructor here
            // makes the next item in this batch call `null.reconstruct()`.
            this._rebuildRequestIndex(requests, { resetIncremental: false });
            this._sseSlimmer = null;
          } else {
            requests[existingIndex] = entry;
            if (this._sseSlimmer) this._sseSlimmer.onDedup(existingIndex);
          }
        } else {
          const newIdx = requests.length;
          if (this._sseSlimmer) this._sseSlimmer.processEntry(entry, requests, newIdx);
          this._requestIndexMap.set(key, newIdx);
          requests.push(entry);
        }

        // Live overlay 原子清除：最终 entry（非 inProgress）到达且 timestamp 匹配 → 同 setState 清除 overlay
        if (prev.streamingLatest && isStreamFinalEntry(entry, prev.streamingLatest)) {
          shouldClearStreaming = true;
        }

        // 合并 mainAgent sessions（跳过被剪枝或被 V2 materializer 标记不可合并的 entry）。
        // （mainAgent 形态 → teammate/blocked → applyInPlaceLastMsgReplace → merge），改动需同步
        const mergeBlocked = isMergeBlockedEntry(entry);
        const conversationExcluded = shouldExcludeFromConversation(entry);
        const commitsConversationBaseline = !mergeBlocked && isMainAgent(entry);
        const conversationEntry = conversationExcluded
          ? entry
          : this._liveConversationNormalizer(entry, { commit: commitsConversationBaseline });
        if (!conversationExcluded && isMainAgent(conversationEntry) && conversationEntry.body && Array.isArray(conversationEntry.body.input) && !conversationEntry._slimmed && !mergeBlocked) {
          this._observeSuccessfulContextClear(conversationEntry);
          const timestamp = conversationEntry.timestamp || new Date().toISOString();
          const lastSession = mainAgentSessions.length > 0 ? mainAgentSessions[mainAgentSessions.length - 1] : null;
          const prevMessages = lastSession?.messages || [];
          const messages = conversationEntry.body.input;
          const prevCount = prevMessages.length;
          const messageCount = conversationEntry._conversationMessageCount ?? messages.length;
          const messageOffset = conversationEntry._conversationWindowStart ?? 0;

          const userId = getEntryUserId(conversationEntry);
          const sessionKey = getMainAgentSessionKey(conversationEntry);
          const conversationId = getMainAgentConversationId(conversationEntry);
          // Session-boundary detection shares isSessionBoundary (clearCheckpoint.js)
          // with the batch path (applyBatchEntryTimestamps) so live streaming and
          // reload segment sessions identically: post-/clear checkpoint always
          // splits; a big count drop splits unless it's a /compact continuation
          // (same-machine multi-terminal user_id is identical, so the summary
          // msg[0] is the only reliable /compact-vs-new-terminal discriminator);
          // a user_id change splits (previously batch-only — without it, merge
          // appended a new session while timestamps were inherited positionally,
          // yielding two sessions with the SAME stable id and a mis-resolved pin).
          // KEEP IN SYNC: test/session-boundary-parity.test.js runLiveLeg mirrors
          // this boundary → assignMessageTimestamps → in-place/merge call order.
          const transition = classifySessionTransition(conversationEntry, {
            prevCount,
            count: messageCount,
            prevUserId: lastSession ? lastSession.userId : null,
            userId,
            prevSessionKey: lastSession ? lastSession.sessionKey || null : null,
            sessionKey,
            prevConversationId: lastSession ? lastSession.conversationId || null : null,
            conversationId,
          });
          const isNewSession = transition.isBoundary;
          conversationEntry._sessionBoundaryReason = transition.reason;

          // SSE 实时流每条 entry 都是完整 request+response，不存在"中间态"；
          // 历史代码曾在此处 `if (isTransient) continue` 跳过极短 entry 防中间态污染，
          // 但这会把真实的 /clear → 短对话（如 "hi"）也丢掉 —— 交给 mergeMainAgentSessions
          // 的 skipTransientFilter: true 统一放行，isNewSession 单独驱动 _currentSessionId。
          if (isNewSession) {
            this._currentSessionId = timestamp;
            // 新 session 起点：reset _prevMainAgentTs 防跨 session 串场（旧 session 的末尾 ts
            // 不应作为新 session 第一条 assistant msg 的"生成时 ts"）
            this._prevMainAgentTs = null;
            // 开启「仅展示当前会话」时，跟随本窗口新会话：把 pin 推进到新会话起点 ts
            //（= 新会话 messages[0]._timestamp，与 getSessionStableId 一致）。
            if (this._effectiveOnlyCurrentSession()) _newPinTs = timestamp;
          } else if (this._currentSessionId === null) {
            this._currentSessionId = timestamp;
          }
          conversationEntry._sessionId = this._currentSessionId;

          // 赋 _timestamp 和 _generatedTs（assistant 角色新增 msg 拿 prevMainAgentTs 反映生成时 ts）
          assignMessageTimestamps(messages, prevMessages, isNewSession, prevCount, timestamp, this._prevMainAgentTs, messageOffset);
          // 信号驱动短路：服务端已检测到末位替换（_inPlaceReplaceDetected:true）→ 直接 in-place
          // 替换 lastSession.messages 末位，避开 sessionMerge prefix-overlap 算法在
          // newLen===currentLen+末位fp异 场景必然 overlap=0 → push 整段 → 翻倍的陷阱。
          // helper 协议详见 src/utils/sessionManager.js applyInPlaceLastMsgReplace JSDoc。
          const inPlaceResult = applyInPlaceLastMsgReplace(mainAgentSessions, conversationEntry, timestamp, isNewSession);
          if (inPlaceResult.applied) {
            mainAgentSessions = inPlaceResult.sessions;
          } else {
            // SSE 实时追加：每条 entry 都已是完整 request+response，不存在中间态，
            // 跳过 transient 过滤以避免误伤真实的 /clear → 短消息对话。
            mainAgentSessions = this.mergeMainAgentSessions(mainAgentSessions, conversationEntry, { skipTransientFilter: true });
          }

          // 记录本次 mainAgent entry 的 timestamp，给下一次 entry 处理时
          // 当作 _generatedTs 赋给新增 assistant msg（反映"生成时刻"）。
          // 必须放在 if (isMainAgent && !_slimmed) 块内 —— timestamp 是该块内的 const
          this._prevMainAgentTs = timestamp;
          this._currentMainAgentSessionKey = sessionKey || null;
        }

        // 标记 entry 的 _sessionId
        entry._sessionId = this._currentSessionId;
      }

      let selectedIndex = prev.selectedIndex;
      if (selectedV2Handle) {
        const nextIndex = visibleRequests(requests, prev.showAll)
          .findIndex(entry => entry._v2RowHandle === selectedV2Handle);
        selectedIndex = nextIndex >= 0 ? nextIndex : null;
      }

      if (mainAgentSessions.length > MAX_SESSIONS) {
        mainAgentSessions = mainAgentSessions.slice(-MAX_SESSIONS);
      }
      if (selectedIndex === null && requests.length > 0) {
        if (this._autoSelectTimer) clearTimeout(this._autoSelectTimer);
        this._autoSelectTimer = setTimeout(() => {
          this.setState(s => {
            if (s.selectedIndex === null && s.requests.length > 0) {
              const filtered = visibleRequests(s.requests, s.showAll);
              return filtered.length > 0 ? { selectedIndex: filtered.length - 1 } : null;
            }
            return null;
          });
        }, 200);
      }

      return {
        requests, mainAgentSessions,
        ...(selectedIndex !== prev.selectedIndex && { selectedIndex }),
        ...(shouldClearStreaming && { streamingLatest: null }),
        ...(_newPinTs != null && { pinnedSessionTs: _newPinTs }),
      };
    }, () => {
      // 移动端：防抖 5s 批量写入缓存
      if (isMobile && this.state.projectName) {
        if (this._cacheSaveTimer) clearTimeout(this._cacheSaveTimer);
        this._cacheSaveTimer = setTimeout(() => {
          // hot/cold 分层激活时跳过 saveEntries（state.requests 只有热数据，
          // 写入会覆盖 load_end 保存的全量缓存）。冷数据已通过 per-session 存储持久化。
          if (this.state.projectName && this.state.sessionIndex.length === 0) {
            saveEntries(this.state.projectName, this.state.requests);
          }
        }, 5000);
        // P1: 延迟淘汰冷 session，避免频繁触发
        if (this.state.mainAgentSessions.length > HOT_SESSION_COUNT + 2) {
          if (!this._evictionTimer) {
            this._evictionTimer = setTimeout(() => {
              this._evictionTimer = null;
              this._evictColdSessions();
            }, 10000);
          }
        }
      }
    });
  };

  // ─── P1: cold session 加载 / 淘汰 ──────────────────────────

  async loadSession(sessionId) {
    if (this._loadingSessionId != null) return;
    this._loadingSessionId = sessionId;
    this.setState({ loadingSessionId: sessionId });

    try {
      // 1. 从 IndexedDB 加载
      let entries = await loadSessionEntries(this.state.projectName, sessionId);

      if (entries && entries.length > 0) {
        const merged = [...entries, ...this.state.requests];
        this._batchSlim(merged);
        const { mainAgentSessions } = this._processEntries(merged);

        const sessionIndex = buildSessionIndex(merged, mainAgentSessions);
        const fullIndex = mergeSessionIndices(this.state.sessionIndex, sessionIndex);
        // Fix #3: pin 加载的 session，防止 splitHotCold 立即淘汰（并入「仅展示当前会话」锁定的 pin）
        const unslimmed = merged.map(e => e._slimmed ? restoreSlimmedEntry(e, merged) : e);
        const { hotEntries, allSessions, coldGroups } = splitHotCold(
          unslimmed, mainAgentSessions, fullIndex, HOT_SESSION_COUNT,
          this._pinnedSessionIdSet([sessionId])
        );
        this._sseSlimmer = null;
        const pn = this.state.projectName;
        if (pn) {
          for (const [sid, coldEntries] of coldGroups) {
            saveSessionEntries(pn, sid, coldEntries);
          }
          saveEntries(pn, merged);
        }

        this.setState({
          requests: hotEntries,
          mainAgentSessions: allSessions,
          sessionIndex: fullIndex,
          loadingSessionId: null,
        });
      } else {
        this.setState({ loadingSessionId: null });
      }
    } catch (e) {
      console.error('loadSession failed:', e);
      this.setState({ loadingSessionId: null });
    }
    this._loadingSessionId = null;
  }

  _evictColdSessions() {
    const { requests, mainAgentSessions, projectName } = this.state;
    if (!isMobile || mainAgentSessions.length <= HOT_SESSION_COUNT) return;

    const unslimmed = requests.map(e => e._slimmed ? restoreSlimmedEntry(e, requests) : e);
    const { hotEntries, allSessions, coldGroups } = splitHotCold(
      unslimmed, mainAgentSessions, this.state.sessionIndex, HOT_SESSION_COUNT, this._pinnedSessionIdSet()
    );
    this._sseSlimmer = null;
    const fullIndex = this.state.sessionIndex;
    if (projectName) {
      for (const [sid, coldEntries] of coldGroups) {
        saveSessionEntries(projectName, sid, coldEntries);
      }
      // 不调 saveEntries：state.requests 可能已是 hotEntries，写入会覆盖全量缓存。
      // 冷数据已通过 saveSessionEntries 持久化，全量缓存由 load_end 维护。
    }
    this.setState({
      requests: hotEntries,
      mainAgentSessions: allSessions,
      sessionIndex: fullIndex,
    });
  }

  // ─── 数据处理 ───────────────────────────────────────────

  mergeMainAgentSessions(prevSessions, entry, options) {
    return _mergeMainAgentSessions(prevSessions, entry, options);
  }

  // ─── 选中 & 导航 ───────────────────────────────────────

  handleSelectRequest = (index) => {
    this.setState({ selectedIndex: index, scrollCenter: false });
  };

  handleScrollDone = () => { this.setState({ scrollCenter: false }); };
  handleScrollTsDone = () => { this.setState({ chatScrollToTs: null }); };
  // 用户点 /clear 时立即把 Header 上下文血条降到 OPTIMISTIC_CLEAR_PERCENT 水位；
  // 正常路径下一次 context_window SSE 推送会自动取消。
  // 30s 兜底：SSE 没及时来（PTY 未连接、后端没推、CLI 崩了）时自动清掉，避免血条卡在低位。
  // 同时进入 locked 状态：忽略 SSE / 其他 re-render，强制血条 0K (0%)，直到用户
  // 通过 _sendUserMessageImmediate 发出一条非 /clear 消息（见 handleUserMessageSent）。
  handleClearContextOptimistic = () => {
    // Exclude the logical session being cleared. The next clear checkpoint is
    // assigned a new _sessionId by the shared live/batch session pipeline.
    let epoch = this._currentSessionId || null;
    for (let i = this.state.requests.length - 1; i >= 0; i--) {
      if (!isMainAgent(this.state.requests[i])) continue;
      epoch = getContextCompactionEpochKey(this.state.requests[i]) || epoch;
      break;
    }
    this._contextCompactionExcludedEpoch = epoch;
    this._contextCompactionPendingExcludedEpoch = epoch;
    this.setState({ contextBarOptimistic: true, contextBarLocked: true });
    if (this._clearOptimisticTimer) clearTimeout(this._clearOptimisticTimer);
    this._clearOptimisticTimer = setTimeout(() => {
      const clearFailed = this._contextCompactionPendingExcludedEpoch !== null;
      if (clearFailed) {
        this._contextCompactionPendingExcludedEpoch = null;
        this._contextCompactionExcludedEpoch = this._contextCompactionCommittedExcludedEpoch;
      }
      this.setState({
        contextBarOptimistic: false,
        ...(clearFailed ? { contextBarLocked: false } : {}),
      });
      this._clearOptimisticTimer = null;
    }, 30000);
  };

  // ChatView 在 _sendUserMessageImmediate 里对非 /clear 文本调用本方法解锁血条。
  handleUserMessageSent = () => {
    if (this.state.contextBarLocked) this.setState({ contextBarLocked: false });
  };

  // ─── 模式切换 ──────────────────────────────────────────

  handleSdkWorkspaceClosed = data => {
    if (this._unmounted || this._isLocalLog || !data?.instanceKey) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('logfile') || params.get('instance') !== data.instanceKey) return;
    this.props.onForgetApprovalDismissals?.();
    // The scoped close event precedes SSE teardown. Use the same server-picked
    // survivor as the initiating client's response before the Header unmounts.
    navigateSdkWorkspace(data.reattachedTo || null);
  };

  handleResumeSession = row => {
    const instance = new URLSearchParams(window.location.search).get('instance');
    if (!instance || row?.instanceKey !== instance || !row.file) return;
    const name = row.aiTitle || row.preview?.[0] || row.sessionUuid;
    Modal.confirm({ title: t('ui.resume.confirmTitle'),
      content: t('ui.resume.confirmContent', { name }),
      okText: t('ui.resume.confirmOk'), cancelText: t('ui.cancel'), centered: true,
      onOk: async () => {
        if (this._unmounted || new URLSearchParams(window.location.search).get('instance') !== instance) return;
        try {
          const data = await restoreSdkResumeSession(instance, row.file);
          this.handleSdkSessionResumed(data, true);
        } catch (error) {
          if (!this._unmounted) message.error(t(error.code === 'SDK_SESSION_BUSY'
            ? 'ui.sdkWorkspaces.resumeBusy' : error.code === 'SDK_RESUME_STALE'
              ? 'ui.sdkWorkspaces.resumeStale' : 'ui.resume.failed'));
          throw error;
        }
      },
    });
  };

  handleSdkSessionResumed = (data, fromAction = false) => {
    const instance = new URLSearchParams(window.location.search).get('instance');
    if (this._unmounted || !data?.instanceKey || !data.resumeId || (instance !== null && instance !== data.instanceKey)
        || (this._isLocalLog && !fromAction) || this._lastSdkResumeId === data.resumeId) return;
    this._lastSdkResumeId = data.resumeId;
    if (fromAction) {
      this._isLocalLog = false;
      this._localLogFile = null;
      window.history.replaceState(null, '', sdkWorkspacePageUrl(window.location.href, data.instanceKey));
    }
    this._teardownTransientLiveState();
    this._currentSessionId = null;
    if (this._clearOptimisticTimer) { clearTimeout(this._clearOptimisticTimer); this._clearOptimisticTimer = null; }
    this._contextCompactionPendingExcludedEpoch = null;
    void clearEntries();
    // Keep the mounted chat and its unsent draft while replacing the archive.
    this.setState({ pinnedSessionTs: null, streamingLatest: null, isStreaming: false,
      contextWindow: null, contextBarLocked: false, contextBarOptimistic: false,
      sdkModel: null, sdkReasoningEffort: null, sdkServiceTier: null, workspaceMode: false, cliMode: true, sdkMode: true, sdkResumeId: data.resumeId, viewMode: 'chat' }, () => this._resetV2Communication());
  };

  handleWorkspaceLaunch = ({ projectName, sdkMode, ptyMode, instanceKey }) => {
    if ((sdkMode || ptyMode) && instanceKey) {
      navigateSdkWorkspace(instanceKey);
      return;
    }
    const resumeCommunication = this._isLocalLog;
    this._isLocalLog = false;
    this._localLogFile = null;
    this._setContextCompactionStorageScope(projectName || '');
    // 切 project：清掉旧 project 残留的 /clear optimistic 30s timer，避免延迟到新 project 触发。
    if (this._clearOptimisticTimer) {
      clearTimeout(this._clearOptimisticTimer);
      this._clearOptimisticTimer = null;
    }
    this.setState({
      workspaceMode: false,
      projectName,
      pinnedSessionTs: null,
      viewMode: 'chat',
      cliMode: true,
      terminalVisible: false,
      contextBarLocked: false,
      contextBarOptimistic: false,
    }, () => {
      if (resumeCommunication && !this._unmounted) this._resetV2Communication();
    });
  };

  handleReturnToWorkspaces = () => {
    if (this.state.sdkMode || this.state.ptyMode) {
      navigateSdkWorkspace(null);
      return;
    }
    fetch(apiUrl('/api/workspaces/stop'), { method: 'POST' })
      .then(() => {
        this._teardownTransientLiveState();
        this._rebuildRequestIndex([]);
        this._currentSessionId = null; // 同 workspace_started：清旧会话 id，避免 lazy-lock 误锁
        this.setState({
          workspaceMode: true,
          requests: [],
          mainAgentSessions: [],
          projectName: '',
          pinnedSessionTs: null,
          selectedIndex: null,
          streamingLatest: null,
          contextBarLocked: false,
          isStreaming: false,
        });
      })
      .catch(() => {});
  };

  // ─── Proxy Profile ─────────────────────────────────────

  refreshProxyProfiles = ({ autoMatch = false } = {}) => {
    const generation = this._proxyProfileGeneration || 0;
    const sequence = this._proxyProfileReadSequence = (this._proxyProfileReadSequence || 0) + 1;
    return fetch(apiUrl('/api/proxy-profiles'), { cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (this._unmounted || generation !== (this._proxyProfileGeneration || 0)
            || sequence !== this._proxyProfileReadSequence) return;
        if (!data?.profiles) return;
        const activeId = data.active || 'max';
        const dc = data.defaultConfig;
        // 如果当前是 Default 且启动配置匹配了某个 proxy profile（origin + apiKey + model），自动指定到那一项
        if (autoMatch && !data.loadError && activeId === 'max' && !data.workspaceAssigned && dc?.origin) {
          const match = data.profiles.find(p => {
            if (p.id === 'max' || !p.baseURL) return false;
            try {
              if (new URL(p.baseURL).origin !== dc.origin) return false;
            } catch { return false; }
            // apiKey 匹配（mask 格式比较：都取后 4 位）
            if (dc.apiKey && p.apiKey) {
              const dcTail = dc.apiKey.slice(-4);
              const pTail = p.apiKey.slice(-4);
              if (dcTail !== pTail) return false;
            }
            // model 匹配；新配置使用 activeModel，旧 ANTHROPIC_* 字段只作迁移兼容。
            const pModel = p.activeModel
              || p.OPENAI_MODEL
              || p.ANTHROPIC_MODEL
              || p.ANTHROPIC_DEFAULT_OPUS_MODEL
              || p.ANTHROPIC_DEFAULT_SONNET_MODEL
              || p.ANTHROPIC_DEFAULT_HAIKU_MODEL;
            if (dc.model && pModel && dc.model !== pModel) return false;
            return true;
          });
          if (match) {
            void this.handleProxyProfileChange({ active: match.id, profiles: data.profiles, revision: data.revision,
              workspaceRevision: data.workspaceRevision, sessionRevision: data.sessionRevision,
              ...(data.roleRouting?.sessionScope ? { scope: 'session' } : {}) });
          }
        }
        this.setState({
          proxyProfiles: data.profiles,
          activeProxyId: activeId,
          proxyProfilesRevision: data.revision || null,
          proxyProfilesLoadError: data.loadError || null,
          ...proxyAssignmentState(data),
          defaultConfig: dc || null,
        });
        if (data.loadError) message.warning(t('ui.proxy.loadFailed', { error: data.loadError }));
      })
      .catch(() => { });

  };

  handleProxyProfileChange = async (data) => {
    if (this._proxyProfileSavePending) return false;
    this._proxyProfileSavePending = true;
    this._proxyProfileGeneration = (this._proxyProfileGeneration || 0) + 1;
    try {
      const response = await fetch(apiUrl('/api/proxy-profiles'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, version: 3, revision: data.revision || this.state.proxyProfilesRevision,
          workspaceRevision: data.workspaceRevision ?? this.state.proxyWorkspaceRevision,
          sessionRevision: data.sessionRevision ?? this.state.proxySessionRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok !== true) {
        throw new Error(result.error || `HTTP ${response.status}`);
      }
      if (this._unmounted) return false;
      this.setState({
        proxyProfiles: result.profiles || data.profiles,
        activeProxyId: result.active || data.active,
        proxyProfilesRevision: result.revision || null,
        proxyProfilesLoadError: null,
        ...proxyAssignmentState(result),
      });
      if (result.persisted === false) message.info(t('ui.proxy.sessionPickNotPersisted'));
      return true;
    } catch (error) {
      reportSwallowed('proxy-profile.save', error);
      if (!this._unmounted) message.error(t('ui.proxy.saveFailed', { error: error.message }));
      return false;
    } finally {
      this._proxyProfileGeneration = (this._proxyProfileGeneration || 0) + 1;
      this._proxyProfileSavePending = false;
      if (!this._unmounted) void this.refreshProxyProfiles();
    }
  };

  // ─── 偏好设置 ──────────────────────────────────────────

  handleLangChange = () => {
    const lang = getLang();
    this.setState({ lang });
    this.context.updatePreferences({ lang });
  };

  handleCollapseToolResultsChange = (checked) => {
    // 单一真相源 = context;updatePreferences 内乐观 setState 即驱动重渲染。
    this.context.updatePreferences({ collapseToolResults: checked });
  };

  handleExpandThinkingChange = (checked) => {
    this.context.updatePreferences({ expandThinking: checked });
  };

  handleApprovalsReviewerChange = (value) => {
    const approvalsReviewer = normalizeApprovalsReviewer(value);
    const previous = this.state.approvalsReviewer;
    const seq = ++this._approvalsReviewerUpdateSeq;
    this.setState({ approvalsReviewer });
    this._approvalsReviewerPendingWrites += 1;
    const send = () => fetch(apiUrl('/api/approval-reviewer'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approvalsReviewer }),
      });
    const request = this._approvalsReviewerWriteQueue.then(send, send);
    this._approvalsReviewerWriteQueue = request.catch(() => null);
    return request.then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Approval reviewer update failed');
      if (seq !== this._approvalsReviewerUpdateSeq) return data;
      const confirmed = normalizeApprovalsReviewer(data.approvalsReviewer);
      this.setState({ approvalsReviewer: confirmed });
      this.context?.mergeLocalPreferences?.({ approvalsReviewer: confirmed });
      message.success(t(data.appliedToRuntime
        ? 'ui.permission.reviewer.applied'
        : 'ui.permission.reviewer.saved'));
      return data;
    }).catch(() => {
      if (seq !== this._approvalsReviewerUpdateSeq) return null;
      this.setState({ approvalsReviewer: previous });
      this.context?.mergeLocalPreferences?.({ approvalsReviewer: previous });
      message.error(t('ui.permission.reviewer.failed'));
      return null;
    }).finally(() => {
      this._approvalsReviewerPendingWrites = Math.max(0, this._approvalsReviewerPendingWrites - 1);
    });
  };

  handleApprovalsReviewerSynced = (value) => {
    if (this._approvalsReviewerPendingWrites > 0) return;
    const approvalsReviewer = normalizeApprovalsReviewer(value);
    if (approvalsReviewer !== this.state.approvalsReviewer) {
      this._approvalsReviewerUpdateSeq += 1;
    }
    this.setState({ approvalsReviewer });
    this.context?.mergeLocalPreferences?.({ approvalsReviewer });
  };

  // 终端工具栏快捷设置菜单的 Plan 档位回调。稳定引用（类属性而非调用处内联箭头），
  // 避免 App/Mobile 每次 render 生成新闭包穿透 ChatView.shouldComponentUpdate。
  handleAskAutoAnswerChange = (uiValue) => {
    this.handleApprovalPrefsChange({ askAutoAnswerMinutes: askAutoAnswerPrefValue(uiValue) });
  };

  handlePlanAutoApproveChange = (seconds) => {
    this.handleApprovalPrefsChange({ planAutoApproveSeconds: seconds });
  };

  // ─── Approval modal: ChatView -> AppBase bubbling handlers ───────────────────────
  // Inject projectName from AppBase state so the modal chip / Notification body have
  // human-readable session context. ChatView itself doesn't track project name.
  _injectProjectName = (data, slot) => {
    if (!data) return data;
    const projectName = this.state.projectName || '';
    if (!projectName) return data;
    const innerKey = slot; // 'ptyPlan' | 'ask'
    if (data[innerKey] && data[innerKey].projectName === undefined) {
      return { ...data, [innerKey]: { ...data[innerKey], projectName } };
    }
    return data;
  };

  // Generic transition helper that mirrors a kind in/out of approvalGlobal AND wipes stale
  // dismissed entries for that kind. Used by both ask (static id reuse) and ptyPlan (timestamp ids
  // could repeat after long sessions). PTY plan and ask share the same dismiss-on-transition policy.
  _setApprovalKind = (kind, data) => {
    if (this._unmounted) return;
    const reason = data?.reason === 'view-switch' ? 'view-switch' : null;
    const enriched = reason ? null : this._injectProjectName(data, kind);
    this.setState(prev => {
      const next = { ...prev.approvalGlobal };
      if (enriched) next[kind] = enriched;
      else next[kind] = null;
      const prevId = prev.approvalGlobal?.[kind]?.[kind]?.id ?? null;
      const nextId = enriched?.[kind]?.id ?? null;
      if (!shouldWipeApprovalDismissal(prevId, nextId, { reason })) return { approvalGlobal: next };
      const dismissed = new Set(prev.approvalDismissedIds);
      let changed = false;
      for (const id of dismissed) {
        if (id.startsWith(`${kind}:`)) { dismissed.delete(id); changed = true; }
      }
      return changed
        ? { approvalGlobal: next, approvalDismissedIds: dismissed }
        : { approvalGlobal: next };
    });
  };

  handleApprovalAsk = (data) => this._setApprovalKind('ask', data);
  handleApprovalPtyPlan = (data) => this._setApprovalKind('ptyPlan', data);

  // Modal calls this when user presses ESC / clicks backdrop. Pending state untouched — only UI hides.
  handleApprovalDismiss = (kind, id) => {
    if (!kind || !id) return;
    this.setState(prev => {
      const next = new Set(prev.approvalDismissedIds);
      next.add(`${kind}:${id}`);
      return { approvalDismissedIds: next };
    });
  };

  // Bell / chip click reopens minimised modal — clear all dismissed entries currently pending.
  handleApprovalReopen = () => {
    this.setState({ approvalDismissedIds: new Set() });
  };

  // Cross-tab jump (electron only). Renderer doesn't directly switch — main does it.
  handleApprovalJumpTab = (tabId) => {
    if (typeof window !== 'undefined' && window.tabBridge?.jumpToTab && tabId != null) {
      try { window.tabBridge.jumpToTab(tabId); } catch {}
    }
  };

  handleApprovalPrefsChange = (patch) => {
    // 同源 next：setState + POST body 都用同一个 next，避免 rapid toggle 下第二次 POST 读到 stale state 漏 patch
    const next = { ...this.state.approvalPrefs, ...patch };
    this.setState({ approvalPrefs: next });
    // 同步给 electron main 进程,maybeNotify 立即用新 notifyOnlyWhenHidden 决策。
    // voicePack 不发给 main —— renderer 自己播放，main 只关心 OS notification。
    try {
      const { voicePack: _omit, ...forIpc } = next;
      window.tabBridge?.setApprovalPref?.(forIpc);
    } catch (e) { console.warn('[approvalPref IPC] onChange sync failed:', e); }
    this.context.updatePreferences({ approvalModal: next });
  };

  // Deep-merge change handler for the voicePack subtree — patches `events` field-by-field
  // so e.g. updating only `events.askQuestion` doesn't drop the bindings for other events.
  // Uses the shared mergeVoicePackInto helper (single source of truth across hydrate /
  // server POST / this handler — review dedup).
  handleVoicePackChange = (patch) => {
    if (!patch || typeof patch !== 'object') return;
    const nextVP = mergeVoicePackInto(this.state.approvalPrefs?.voicePack, patch);
    const nextPrefs = { ...this.state.approvalPrefs, voicePack: nextVP };
    this.setState({ approvalPrefs: nextPrefs });
    // SettingsContext.updatePreferences 是顶层浅 merge — 必须带完整 approvalModal，否则会把
    // modalEnabled / soundEnabled / notifyOnlyWhenHidden 抹成 undefined（直到下次 GET 才回来）。
    this.context.updatePreferences({ approvalModal: nextPrefs });
  };

  // 合并开关「审批提示音」的统一入口：原子地双写 soundEnabled + voicePack.enabled。
  // updatePreferences patch 带完整 next（含 voicePack.events / volume），因为 SettingsContext 是
  // 顶层浅 merge — 若只传 voicePack:{enabled} 会擦掉 events，AskTimeoutCountdown 与 ChatView SDK
  // 直接读 ctx.approvalModal.voicePack.events 立即变 undefined 致静音。
  // unlockAudio 在用户手势内立即调用，绕过移动浏览器的 autoplay policy（onChange 是 trusted gesture）。
  handleApprovalSoundToggle = (checked) => {
    if (checked) {
      try { unlockAudio(); } catch (e) { /* 内部已 try/catch，理论上 unreachable */ }
    }
    const prev = this.state.approvalPrefs;
    const nextVP = { ...prev.voicePack, enabled: checked };
    const next = { ...prev, soundEnabled: checked, voicePack: nextVP };
    this.setState({ approvalPrefs: next });
    try {
      const { voicePack: _omit, ...forIpc } = next;
      window.tabBridge?.setApprovalPref?.(forIpc);
    } catch (e) { console.warn('[approvalPref IPC] sound toggle sync failed:', e); }
    this.context.updatePreferences({ approvalModal: next });
  };

  /**
   * 主题应用收口：state / <html data-theme> / localStorage 三处镜像同步。
   * 三个调用方（hydrate / urlTheme / handleThemeColorChange）行为差异收敛到 opts。
   *
   * 幂等：setAttribute 只在值变化时调用，避免唤醒 TerminalPanel MutationObserver
   *       重赋 xterm theme（80×24 cell 重算 1-3ms）。
   */
  _applyTheme = (value, opts = {}) => {
    const theme = value === 'light' ? 'light' : 'dark';
    const { persistPref = false, remountMermaid = false } = opts;
    if (this.state.themeColor !== theme) this.setState({ themeColor: theme });
    if (document.documentElement.getAttribute('data-theme') !== theme) {
      document.documentElement.setAttribute('data-theme', theme);
    }
    try { localStorage.setItem('cxv_themeColor', theme); } catch {}
    if (remountMermaid) reinitializeMermaid();
    if (persistPref) this.context.updatePreferences({ themeColor: theme });
  };

  handleThemeColorChange = (value) => {
    this._applyTheme(value, { persistPref: true, remountMermaid: true });
    // 切换主题后让终端获得焦点，便于用户看到 /theme 切换效果
    window.dispatchEvent(new CustomEvent('cxv-focus-terminal'));
  };

  /**
   * 整体显示缩放收口：state / 原生缩放(webFrame.setZoomFactor)/ localStorage 三处同步。
   * 仅 Electron 桌面生效——用真·原生缩放(等同浏览器 Cmd/Ctrl +/-),避开 CSS zoom 的坐标空间分裂。
   * 纯浏览器无 JS API 设原生缩放,该档位不渲染下拉而提示用户用浏览器快捷键,故 hasNativeZoom=false 时早返回。
   * @param {number} pct 目标百分比
   * @param {{persistPref?: boolean}} opts persistPref=true 时写回 preferences.json
   */
  _applyDisplayScale = (pct, opts = {}) => {
    // 「显示大小」仅 Electron 桌面有效——经 webFrame.setZoomFactor 做真·原生缩放(不再用 CSS zoom,
    // 后者会引发 Chromium 128 标准化 zoom 的坐标空间分裂)。纯浏览器无法用 JS 设原生缩放,该档位
    // 不渲染下拉、改提示用户用浏览器快捷键,故这里直接早返回。
    if (!hasNativeZoom) return;
    const { persistPref = false } = opts;
    const scale = snapToPreset(pct);
    if (this.state.displayScale !== scale) this.setState({ displayScale: scale });
    try { window.tabBridge.setZoomFactor(scale / 100); } catch {}
    try { localStorage.setItem('cxv_displayScale', String(scale)); } catch {}
    if (persistPref) this.context.updatePreferences({ displayScale: scale });
  };

  handleDisplayScaleChange = (pct) => {
    this._applyDisplayScale(pct, { persistPref: true });
  };

  // 全局键盘缩放:Cmd/Ctrl + "+"/"-" 步进,Cmd/Ctrl + 0 复位 100%。
  // 行为对齐 Chrome —— 即便焦点在输入框内也生效。stored ref 以便 unmount 卸载。
  _onScaleKeydown = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    if (isMobile && !isPad) return;
    const key = e.key;
    const code = e.code;
    let next = null;
    if (key === '=' || key === '+' || code === 'NumpadAdd') {
      next = stepPreset(this.state.displayScale, +1);
    } else if (key === '-' || key === '_' || code === 'NumpadSubtract') {
      next = stepPreset(this.state.displayScale, -1);
    } else if (key === '0' || code === 'Numpad0') {
      next = 100;
    }
    if (next === null) return;
    e.preventDefault();
    this.handleDisplayScaleChange(next);
  };

  handleLogDirChange = (value) => {
    if (!value || typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    this.setState({ logDir: trimmed });
    // logDir 服务端可能 normalize 后回写,read response.logDir 覆盖本地
    this.context.updatePreferences({ logDir: trimmed }).then(data => {
      if (data && data.logDir) this.setState({ logDir: data.logDir });
    });
  };

  handleShowFullToolContentChange = (checked) => {
    this.context.updatePreferences({ showFullToolContent: checked });
  };

  handleOnlyCurrentSessionChange = (checked) => {
    this.context.updatePreferences({ onlyCurrentSession: checked });
  };

  handleMinimalChatChange = (checked) => {
    this.context.updatePreferences({ minimalChat: checked });
  };

  handleFilterIrrelevantChange = (checked) => {
    this.setState(prev => {
      const newShowAll = !checked;
      const newFiltered = visibleRequests(prev.requests, newShowAll);
      return {
        showAll: newShowAll,
        selectedIndex: newFiltered.length > 0 ? newFiltered.length - 1 : null,
      };
    });
    this.context.updatePreferences({ filterIrrelevant: checked });
  };

  // ─── 日志管理 ──────────────────────────────────────────

  _localLogsUrl(page = this.state.localLogsPage) {
    const { logViewProject, currentProject } = this.state;
    const project = logViewProject && logViewProject !== currentProject
      ? `&project=${encodeURIComponent(logViewProject)}` : '';
    return apiUrl(`/api/local-logs?page=${page}&pageSize=${LOG_PAGE_SIZE}${project}`);
  }

  _fetchV2Logs = (page) => {
    const requestId = this._localLogsRequestId = (this._localLogsRequestId || 0) + 1;
    return fetch(this._localLogsUrl(page))
      .then(res => {
        if (!res.ok) throw new Error(`local-logs ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (requestId !== this._localLogsRequestId || this._unmounted) return;
        const { items, total, _allProjects, _currentProject } = data;
        this.setState({
          localLogs: Array.isArray(items) ? items : [],
          localLogsTotal: total || 0,
          localLogsPage: page,
          allLogProjects: Array.isArray(_allProjects) ? _allProjects : [],
          currentProject: _currentProject || '',
          localLogsLoading: false,
        });
      })
      .catch(() => {
        if (requestId !== this._localLogsRequestId || this._unmounted) return;
        this.setState({ localLogs: [], localLogsTotal: 0, localLogsLoading: false });
      });
  };

  handleImportLocalLogs = () => {
    this.setState({ importModalVisible: true, localLogsLoading: true, localLogsPage: 1, logViewProject: '' }, () => {
      this._fetchV2Logs(1);
    });
  };

  handleLogPageChange = (page) => {
    this.setState({ localLogsLoading: true });
    this._fetchV2Logs(page);
  };

  handleCloseImportModal = () => {
    this.setState({ importModalVisible: false, selectedLogs: new Set() });
  };

  handleLogProjectChange = (project) => {
    this.setState({ logViewProject: project, localLogsPage: 1, localLogs: [], localLogsTotal: 0,
      localLogsLoading: true, selectedLogs: new Set() }, () => {
      this._fetchV2Logs(1);
    });
  };

  renderLogTable(logs, mobile) {
    const total = this.state.localLogsTotal;
    const pagination = total > LOG_PAGE_SIZE ? {
      current: this.state.localLogsPage,
      pageSize: LOG_PAGE_SIZE,
      total,
      onChange: this.handleLogPageChange,
      showSizeChanger: false,
      showTotal: n => t('ui.logsTotal', { total: n }),
      size: 'small',
    } : false;
    return (
      <LogTable
        logs={logs}
        mobile={mobile}
        selectedLogs={this.state.selectedLogs}
        onToggleSelect={this.handleToggleLogSelect}
        onOpenLog={this.handleOpenLogFile}
        onDownloadLog={this.handleDownloadLogFile}
        pagination={pagination}
      />
    );
  }

  handleToggleLogSelect = (file, checked) => {
    this.setState(prev => {
      const selectedLogs = new Set(prev.selectedLogs);
      if (checked) selectedLogs.add(file);
      else selectedLogs.delete(file);
      return { selectedLogs };
    });
  };

  handleDeleteLogs = () => {
    const { selectedLogs } = this.state;
    if (selectedLogs.size === 0) return;

    Modal.confirm({
      title: t('ui.deleteLogs'),
      content: t('ui.deleteLogsConfirm', { count: selectedLogs.size }),
      okText: t('ui.deleteLogs'),
      okButtonProps: { danger: true },
      cancelText: t('ui.cancel'),
      onOk: () => {
        const files = [...selectedLogs];
        fetch(apiUrl('/api/delete-logs'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files }),
        })
          .then(res => res.json())
          .then(data => {
            if (data.results) {
              const deleted = data.results.filter(r => r.ok).length;
              const failed = data.results.filter(r => r.error).length;
              if (deleted > 0) message.success(t('ui.deleteSuccess', { count: deleted }));
              if (failed > 0) message.error(t('ui.deleteFailed', { count: failed }));
              this.setState({ selectedLogs: new Set() });
              this._fetchV2Logs(this.state.localLogsPage);
            }
          })
          .catch(() => message.error('Delete failed'));
      },
    });
  };

  handleOpenLogFile = (file) => {
    const current = new URL(window.location.href);
    const params = new URLSearchParams({ logfile: file });
    for (const key of ['token', 'instance']) {
      if (current.searchParams.has(key)) params.set(key, current.searchParams.get(key));
    }
    // 保留当前来源的登录 Cookie，并在点击事件内同步打开标签页。
    current.search = params.toString();
    current.hash = '';
    window.open(current.href, '_blank', 'noopener');
    this.setState({ importModalVisible: false });
  };

  handleDownloadLogFile = (file) => {
    const url = apiUrl(`/api/download-log?file=${encodeURIComponent(file)}`);
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  _finishLocalLoad = (entries, fileNames) => {
    if (entries.length === 0) {
      message.error(t('ui.noLogs'));
      this.setState({ fileLoading: false, fileLoadingCount: 0 });
      return;
    }
    this.animateLoadingCount(entries.length, () => {
      this._batchSlim(entries);
      const { mainAgentSessions, filtered } = this._processEntries(entries);
      this._isLocalLog = true;
      this._localLogFile = fileNames.length === 1 ? fileNames[0] : `${fileNames.length} files`;
      this._hasMoreHistory = false;
      this._oldestTs = null;
      if (this.eventSource) { this.eventSource.close(); this.eventSource = null; }
      if (this._streamingOffTimer) { clearTimeout(this._streamingOffTimer); this._streamingOffTimer = null; }
      this.setState({
        requests: entries,
        selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
        mainAgentSessions,
        importModalVisible: false,
        fileLoading: false,
        fileLoadingCount: 0,
        hasMoreHistory: false,
      });
    });
  };

  // ─── 拖拽上传（App / Mobile 共享）─────────────────────────
  // 文件拖入窗口 → 上传 → 落入 pendingUploadPaths。子类用 _captureDropContext()/
  // _dispatchUploadedFiles() 两个 prototype 钩子定制分发（Mobile 按终端可见性分流）。
  _isInternalDrag = (e) => e.dataTransfer.types.some(type => type === 'text/x-preset-reorder' || type === 'text/x-cxv-workspace-order');

  _setDragZone = (zone) => {
    if (this.state.dragZone !== zone) this.setState({ dragZone: zone });
  };

  _resetDragFeedback = () => {
    if (this.state.isDragging || this.state.dragZone) {
      this.setState({ isDragging: false, dragZone: null });
    }
  };

  _onDragOver = (e) => {
    if (this._isInternalDrag(e)) return;
    // Keep internal moves out of external-upload feedback. This does not accept
    // a drop; the terminal/composer cancel their own dragover when eligible.
    if (e.dataTransfer.types.includes('text/x-internal-move')) {
      this._setDragZone(null);
      if (this.state.isDragging) this.setState({ isDragging: false });
      return;
    }
    // 指针位于 antd 弹层(Modal/Drawer,React 冒泡穿透 portal)上方:全局拖拽整体静默,
    // 由弹层自己(如 FileBrowserModal 的分区拖放)处理
    e.preventDefault();
    if (isOverModalPortal(e)) {
      this._setDragZone(null);
      if (this.state.isDragging) this.setState({ isDragging: false });
      return;
    }
    const overFileExplorer = e.target.closest && e.target.closest('[data-file-explorer]');
    if (overFileExplorer) {
      this._setDragZone(null);
      if (this.state.isDragging) this.setState({ isDragging: false });
      return;
    }
    // Mobile 沿用旧的全屏 overlay,不参与分区反馈
    if (isMobile) {
      if (!this.state.isDragging) this.setState({ isDragging: true });
      return;
    }
    // 桌面:只有悬停在响应区(data-drop-zone="chat" = 对话+终端)时才点亮对应遮罩;
    // 非响应区(页眉/请求列表等)无遮罩,且 drop 时被门禁拒收
    const overChat = e.target.closest && e.target.closest('[data-drop-zone="chat"]');
    this._setDragZone(overChat ? 'chat' : null);
  };

  _onDragLeave = (e) => {
    const layout = this._layoutRef.current;
    if (layout && !layout.contains(e.relatedTarget)) {
      this.setState({ isDragging: false, dragZone: null });
    }
  };

  _onDrop = (e) => {
    e.preventDefault();
    if (this._isInternalDrag(e)) return;
    const dragZone = this.state.dragZone;
    this.setState({ isDragging: false, dragZone: null });
    // Internal file drops are consumed only by terminal/composer targets.
    if (e.dataTransfer.types.includes('text/x-internal-move')) return;

    // 弹层上方的 drop 由弹层自己消费(或忽略),全局不参与
    if (isOverModalPortal(e)) return;
    // 桌面分区门禁:只有落在响应区(对话+终端)才接受;页眉/请求列表等区域静默拒收
    if (!isMobile && dragZone !== 'chat') return;
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;
    // drop 时刻同步捕获分发上下文（Mobile 需要 mobileTerminalVisible 的当时值，非上传完成后的值）
    const ctx = this._captureDropContext();
    // 拖拽上传在途占位:每文件登记 {id,name}(spinner-only,不建 objectURL 以免跨组件 revoke 竞态)。
    // ChatView 据 uploadingDrop 调谐占位 + 缓发,使图不漏发。
    const items = files.map(file => ({ id: `drop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: file.name }));
    this.setState(prev => ({ uploadingDrop: [...(prev.uploadingDrop || []), ...items] }));
    Promise.all(
      files.map(file =>
        uploadFileAndGetPath(file).then(path => ({ name: file.name, path }))
          .catch(err => { message.error(`${file.name}: ${err.message}`); return null; })
      )
    ).then(results => {
      // 关键顺序:先派发已 resolve 路径(落 pendingUploadPaths→pendingImages),再在同一 .then(同 tick,
      // React 批处理合并)清掉本批占位 —— 保证 ChatView 的 drain 重发在同一次渲染里读到已就绪的 pendingImages,
      // 不会出现「占位先清空、路径还没到 → drain 发出纯文字」的拖拽路径丢图竞态。
      if (this._unmounted) {
        if (!ctx?.toTerminal) items.forEach(({ id }, i) => finishParkedUpload(id, results[i]?.path, 'drop'));
        return;
      }
      this._dispatchUploadedFiles(results, ctx);
      const ids = new Set(items.map(i => i.id));
      this.setState(prev => ({ uploadingDrop: (prev.uploadingDrop || []).filter(d => !ids.has(d.id)) }));
    });
  };

  // 子类可 override（prototype 方法）。默认＝桌面行为：全落入 pendingUploadPaths。
  _captureDropContext() { return undefined; }

  _dispatchUploadedFiles(results) {
    const paths = results.filter(Boolean).map(r => `"${r.path}"`);
    if (paths.length > 0) {
      this.setState(prev => ({
        pendingUploadPaths: [...(prev.pendingUploadPaths || []), ...paths],
      }));
    }
  }

  handleUploadPathsConsumed = () => {
    this.setState({ pendingUploadPaths: [] });
  };

  // ─── 共享渲染辅助 ─────────────────────────────────────

  /** render() 前置计算，子类在 render 开头调用 */
  renderPrepare() {
    const { requests, selectedIndex, showAll, fileLoading, fileLoadingCount, mainAgentSessions, viewMode } = this.state;

    // 过滤心跳请求
    if (this._filteredSource !== requests || this._filteredShowAll !== showAll) {
      this._filteredSource = requests;
      this._filteredShowAll = showAll;
      this._filteredRequests = visibleRequests(requests, showAll);
    }
    const filteredRequests = this._filteredRequests;
    if (this._viewModelSource !== requests
        || this._viewModelFiltered !== filteredRequests
        || this._viewModelSelectedIndex !== selectedIndex) {
      this._requestViewModels = buildLegacyRequestViewModels({
        requests,
        filteredRequests,
        selectedIndex,
      });
      this._viewModelSource = requests;
      this._viewModelFiltered = filteredRequests;
      this._viewModelSelectedIndex = selectedIndex;
    }

    return {
      filteredRequests,
      selectedRequest: this._requestViewModels.selectedRequest,
      requestDescriptors: this._requestViewModels.requestDescriptors,
      conversationProjection: this._requestViewModels.conversationProjection,
      hydratedEntryStore: this._requestViewModels.hydratedEntryStore,
      selectedRowHandle: this._requestViewModels.selectedRowHandle,
      fileLoading,
      fileLoadingCount,
      mainAgentSessions,
      viewMode,
    };
  }

  /** 工作区选择器渲染（PC/Mobile 共用） */
  renderWorkspaceMode() {
    return (
      <ConfigProvider theme={this.themeConfig}>
        <div className={styles.workspacePicker}>
          {(this.state.sdkMode || this.state.ptyMode) && <header className={styles.header}>{this.renderWorkspaces()}</header>}
          <WorkspaceList onLaunch={this.handleWorkspaceLaunch} />
          {this.renderNewProjectModal()}
        </div>
      </ConfigProvider>
    );
  }

  renderNewProjectModal() {
    return <NewProjectModal open={this.state.newProjectOpen}
      onClose={() => this.setState({ newProjectOpen: false })}
      onLaunch={this.handleWorkspaceLaunch} themeConfig={this.themeConfig} />;
  }

  renderWorkspaces() {
    return (this.state.sdkMode || this.state.ptyMode) ? <SdkWorkspaceTabs
      initialWorkspace={this.props.initialWorkspace} workspaceLayoutRef={this.props.workspaceLayoutRef}
      onWorkspaceTabsChange={this.props.onWorkspaceTabsChange}
      projectName={this.state.projectName} sdkMode={this.state.sdkMode} onResumeSession={this.handleResumeSession}
      onNewProject={() => this.setState({ newProjectOpen: true })} onResumed={data => this.handleSdkSessionResumed(data, true)} /> : null;
  }

  /** Ant Design 主题配置 (dark/light)
   *
   * 历史尝试 `cssVar: true`（antd 5.14+）想砍 useToken/useGlobalCache 开销，但实测是性能
   * 负优化：trace3 vs trace2 显示 cssinjs 自身耗时 +170%，`flattenToken` +1426%，GC +56%，
   * 主线程 idle 从 16% 崩到 0.5%，dropped frames +64%。原因：启用 cssVar 后每个 token 多走
   * 一层 CSSVarRegister.path + flattenToken；4 处 ConfigProvider + 主题切换 + 大量 antd
   * 组件叠加，cache miss 路径被放大。antd 文档宣传的 20-35% 收益建立在「单 ConfigProvider
   * + 主题不切换」理想场景，本仓库不符合。结论：保持 hash style，不要开 cssVar。
   *
   * 引用稳定性：返回模块顶层冻结常量（LIGHT_THEME_CONFIG / DARK_THEME_CONFIG），
   * 主题不变时 React 每次 render 都拿到同一引用 → cssinjs useTheme useMemo 真正命中。
   */
  get themeConfig() {
    return this.state.themeColor === 'light' ? LIGHT_THEME_CONFIG : DARK_THEME_CONFIG;
  }
}

export default AppBase;
