import React from 'react';
import ReactDOM from 'react-dom';
import { htmlToMarkdown } from '../../utils/markdownCopy';
import { selectionInSingleAssistantQuoteRegion, selectionInSingleAssistantMarkdown, selectionPopupPosition, buildQuotePrefix, isSlashCommandText, truncateQuote } from './selectionQuote';
import { Empty, Typography, Divider, Spin, Popover, Modal, Button, message } from 'antd';
import ChatMessage, { ChatLoading } from './ChatMessage';
import QueueEditModal from './QueueEditModal';
import { parseQueuedPromptForEdit, buildEditedQueueText, QUEUE_EDIT_MAX_LEN, summarizeQueuedPromptForDisplay } from '../../utils/queueEditDraft';
import ActiveAgentsBar from './ActiveAgentsBar';
import TerminalPanel, { uploadFileAndGetPath } from '../terminal/TerminalPanel';
import FileExplorer from '../files/FileExplorer';
import FileContentView from '../files/FileContentView';
import ImageViewer from '../viewers/ImageViewer';
import ImageLightbox from '../common/ImageLightbox';
import HtmlPreviewModal from '../common/HtmlPreviewModal';
import { ImagePlaceholderIcon } from '../common/ImagePlaceholder';
import ContextCompactionDisclosure from '../dashboard/ContextCompactionDisclosure';
import GitChanges from '../git/GitChanges';
import GitDiffView from '../git/GitDiffView';
import ToolApprovalPanel from '../approval/ToolApprovalPanel';
import { getModelInfo, getModelAvatar, getEffectiveModel, getDisplayedSessionModelName, getSessionIdentityCandidates, resolveProducerModelInfo, AUTO_APPROVE_INSTANT } from '../../utils/helpers';
import { formatPromptNavTime, formatHms } from '../../utils/formatters';
import { buildPromptNavItems, findPromptRowIndex, IMAGE_REF_PLACEHOLDER, shouldUseComposerPromptNav } from '../../utils/promptNav';
import { getSubAgentAvatar, subAgentIdentity } from '../../utils/teammateAvatars';
import { applyAvatarAnimationTargets } from '../../utils/avatarAnimationPostPass';
import { mergeToolRuns } from '../../utils/toolRunMerge.js';
import { isSystemText, classifyUserContent, isMainAgent, isTeammate, resolveTeammateNames, extractDisplayText } from "@cxv/core/contentFilter";
import { classifyRequest, formatRequestTag, formatTeammateLabel } from "@cxv/core/requestType";
import { shouldExcludeFromConversation } from '../../utils/conversationEntryNormalize';
import { getSubAgentFilterRole, isConversationItemVisibleForRoles, subAgentAvatarType } from '../../utils/conversationRoleFilter';
import { resolveContextCompactionRecordBySourceKey } from '../../utils/contextCompaction';
import { playEvent as playVoiceEvent } from '../../utils/voicePackPlayer';
import { buildChunksForAnswer, buildBracketPasteSequentialRequest } from "@cxv/core/ptyChunkBuilder";
import { isPlanApprovalPrompt, isDangerousOperationPrompt, pickPlanApproveOptionNumber } from '../../utils/promptClassifier';
import { reportSwallowed } from '../../utils/errorReport';
import { opensInFileViewer, getPreviewKind } from '../../utils/previewKind.js';
import { isImageFile } from '../../utils/commandValidator';
import { projectUserPromptItem } from "@cxv/core/userPromptContent";
import { loadExpandedPaths, saveExpandedPaths } from '../../utils/fileExpandedPathsStorage';
import { createEmptyToolState, appendToolResultMap, cachedBuildToolResultMap, getToolResultCache, setToolResultCache, buildSubAgentResultMap, createEmptyGlobalIndexState, appendToGlobalToolResultIndex, buildSingleToolResult } from '../../utils/toolResultBuilder';
import { refreshCachedItemProp } from '../../utils/refreshCachedItemProp';
import { ASK_TOOL_NAMES, CODEX_PLAN_TOOL_NAME, PLAN_TOOL_NAMES, isPlanToolName } from '../../utils/toolNameAliases.js';
import { refreshResolvedModelInfo, healUnresolvedTeammateEntries, needsFullReqRescan } from '../../utils/identityHeal';
import { getLatestSessionByActivity, getSessionActivityTs, isSessionDividerBoundary, resolveBubbleProducerTs } from '../../utils/sessionManager';
import {
  didFinishConversationHydration,
  getConversationGroupStartTs,
  getCurrentConversationStartIndex,
  getCurrentConversationWindowStartIndex,
  getImmediateFragmentUpperBound,
} from '../../utils/sessionDisplay';
import { TeamButton, TeamModal } from '../dashboard/TeamSessionPanel';
import { WorkflowButton, WorkflowRunsModal } from '../dashboard/WorkflowRunsPanel';
import ScheduleNavButton from '../dashboard/ScheduleNavButton';
import SnapLineOverlay from '../common/SnapLineOverlay';
import RoleFilterBar from './RoleFilterBar';
import { isSafeAttachmentPath } from '../../utils/fileDragDrop';
import ChatInputBar, { resizeChatTextarea } from './ChatInputBar';
import ProxyChip from './ProxyChip';
import ProxyModal from '../settings/ProxyModal';
import UserPromptsModal from './UserPromptsModal';
import MobilePromptNavigation from '../mobile/MobilePromptNavigation';
import { AgentLoopButton } from '../agentloop/AgentLoopButton';
import WorkflowLiveHud from '../viewers/WorkflowLiveHud';
import TaskProgressHud from './TaskProgressHud';
import PresetModal from '../terminal/PresetModal';
import ScheduleTaskModal from '../common/ScheduleTaskModal';
import CompactionSettingsModal from '../common/CompactionSettingsModal';
import UltraPlanModal from '../terminal/UltraPlanModal';
import UltraplanPanel, { readUltraplanPopoverSize, ultraplanOverlayInnerStyle } from '../terminal/UltraplanPanel';
import UltraplanExpertManagerModal from '../terminal/UltraplanExpertManagerModal';
import { visibleExpertKeys } from '../../utils/ultraplanExperts';
import { TerminalWsContext } from '../terminal/TerminalWsContext';
import CustomUltraplanEditModal from '../terminal/CustomUltraplanEditModal';
import { buildLocalUltraplan, parseUltraplanPrompt } from "@cxv/core/ultraplanTemplates";
import { Virtuoso } from 'react-virtuoso';
import { StickyBottomController } from '../../utils/stickyBottomController';
import { AskFlowController, ASK_KIND, LEGACY_ASK_PLACEHOLDER_ID } from './controllers/askFlowController';
import { UltraplanController } from '../../utils/ultraplanController';
import { shouldDeferSend, reduceUploading } from './uploadDeferLogic';
import { draftKey, loadDraft, saveDraft, snapshotInput, parkUploads, resumeUploads, finishParkedUpload } from './workspaceDraft';
import { computeMessagesPending, healStalePendingIds } from './interactionOwnership';
import { ScrollHighlightController } from './controllers/scrollHighlightController';
import { PermissionController } from './controllers/permissionController';
import { ToolFileChangeController } from './controllers/toolFileChangeController';
import { SplitDragController, TERMINAL_WIDTH_STORAGE_KEY, SIDEBAR_WIDTH_STORAGE_KEY } from './controllers/splitDragController';
import { PtyPromptController } from './controllers/ptyPromptController';
import { reconcileOptimisticQueueMessages, captureOptimisticQueueTextCounts } from './optimisticQueueMessage';
import { sendTerminalSocketMessage, TerminalStreamController } from '../../utils/terminalStreamController';
import { createPendingInputRecord, getPendingInputDisplayText, reconcilePendingInputs, removePendingInputsById } from '../../utils/pendingInputEcho';
import { TERMINAL_CHAR_WIDTH, RESIZER_WIDTH_PX } from '../../utils/splitDragCalc';
import { CLOSED_SLASH_MENU, getSlashMenuContext, normalizeSdkCommands, buildSlashMenuModel, composeOutgoingText } from '../../utils/slashCommandMenu';
import { isMobile, isIOS, isPad } from '../../env';
import { t } from '../../i18n';
import { apiUrl } from '../../utils/apiUrl';
import { isChatImagePath } from '../../utils/chatImage';
import { tryOpenWithSystem } from '../../utils/fileOpen';
import { sdkWorkspaceScope } from '../../utils/sdkWorkspaceNavigation';
import { checkPathsExist, dedupePaths, peekPathExists, MD_PATH_CANDIDATE_ATTR, MD_FILE_VERIFIED_ATTR } from '../../utils/mdCodePathVerify';
import { BUILTIN_PRESETS } from '../../utils/builtinPresets';
import { UserAvatar } from '../common/PortraitAvatar';
import loadingPetUrl from '../../img/loading-pet.gif';
import chatGptLoadingSvg from '../../img/chatgpt-loading.svg?raw';
import styles from './ChatView.module.css';

const { Text } = Typography;

const QUEUE_THRESHOLD = 20;

const normalizeProjectPath = (path) => (
  typeof path === 'string' && path.startsWith('./') ? path.slice(2) : path
);

// 乐观停止兜底超时：到点仍未收到真实停止信号则强制清 stopOptimistic。必须 > AppBase 关闭路径
// （streaming_status{active:false} 的 SSE + 2s _streamingOffTimer），否则会在 isStreaming 仍为 true
// 时过早清除、让按钮回跳停止态。正常路径由 componentDidUpdate 的 isStreaming 下降沿先清除。
const STOP_OPTIMISTIC_FALLBACK_MS = 4000;
// CLI/PTY 停止：focus-in(\x1b[I) 与 ESC(\x1b) 之间的间隔——给 Codex 一次独立 PTY read 先更新聚焦态
// 再判定 ESC。对齐 _sendUserMessageImmediate 里 input→\r 的既有 50ms 约定（避免引入新魔数）。
const STOP_FOCUS_IN_ESC_DELAY_MS = 50;
// 图片上传在途时按发送 → 缓发(defer)等待上传 resolve 后自动带图发送的超时兜底:
// 到点仍未完成则提示重试,绝不静默发纯文字。
const UPLOAD_DEFER_TIMEOUT_MS = 10000;

// 免审批下 PTY 子代理 prompt 去重时窗：同一 prompt 在该窗口内被反复检测时只放行一次，
// 挡住 PTY 慢回显/重绘导致的二次自动放行（_promptSubmitting 仅 500ms，不足以覆盖）。

const MOBILE_ITEM_LIMIT = 400;
const IOS_ITEM_LIMIT = 300;
const MOBILE_LOAD_MORE_STEP = 300;
// 桌面端初始渲染上限。桌面不走虚拟化（useVirtuoso 仅 isMobile），长任务会把整段对话全量渲染成
// DOM，中后段 reconcile/layout 成本随条目数线性增长 → 主线程卡死（Windows 比 Mac 先撞上上限）。
// 与移动端一致：只渲染最近 N 条 item，更早的用「加载更早」按需展开。桌面给更大窗口。
const DESKTOP_ITEM_LIMIT = 800;
// 当前平台基础渲染上限。isMobile/isIOS 在模块加载时即固定（见 env.js），故可一次性求值。
const ITEM_LIMIT = isMobile ? (isIOS ? IOS_ITEM_LIMIT : MOBILE_ITEM_LIMIT) : DESKTOP_ITEM_LIMIT;
const useVirtuoso = isMobile && !isIOS && !isPad;
const FOLD_THRESHOLD = 1000;
const FOLD_STATE_MAX = 50;

// 稳定空对象引用，避免每次 render 创建新 {} 导致子组件重渲染
const EMPTY_OBJ = {};
const EMPTY_MAP = {};

function createRequestScanCache() {
  return {
    tsToIndex: {},
    modelIndicesByTimestamp: {},
    modelNameByReqIdx: [],
    sessionIdentityCandidatesByReqIdx: [],
    mainAgentByReqIdx: [],
    lastModelNameBySession: new Map(),
    modelRevisionBySession: new Map(),
    subAgentEntries: [],
    processedCount: 0,
    subAgentProcessedCount: 0,
    globalIndexState: createEmptyGlobalIndexState(),
    globalIndexProcessedCount: 0,
  };
}

// ASK_KIND / LEGACY_ASK_PLACEHOLDER_ID 现由 ./controllers/askFlowController 定义并 import（见顶部）。

// Virtuoso custom Scroller — 定义在类外部，避免每次 render 创建新组件引用
const VirtuosoScroller = React.forwardRef((props, ref) => (
  <div ref={ref} {...props} className={styles.container} />
));

// CSS handles the resize strip itself. Observe the adjacent 5px without
// covering the scrollbar with an invisible drag target.
function trackSplitPointer({ currentTarget, clientX, pointerType, type, buttons }) {
  if (pointerType === 'touch') return;
  if (type === 'pointerup') {
    // Recheck after the document mouseup handler has snapped the panel.
    requestAnimationFrame(() => {
      if (currentTarget.matches(':hover')) trackSplitPointer({ currentTarget, clientX });
    });
    return;
  }
  const clear = buttons || type === 'pointerleave' || type === 'pointercancel';
  for (const child of currentTarget.children) {
    if (!child.classList.contains(styles.vResizer)) continue;
    const near = !clear && Math.abs(clientX - child.getBoundingClientRect().left) <= 5;
    child.toggleAttribute('data-grip-near', near);
  }
}

// Keep the workspace inset outside the measured drag and snap coordinates.
function WorkspaceSplit({ splitRef, children }) {
  return (
    <div className={styles.workspaceSurface} data-workspace-pane="split">
      <div
        className={styles.innerSplitArea}
        ref={splitRef}
        onPointerOverCapture={trackSplitPointer}
        onPointerMoveCapture={trackSplitPointer}
        onPointerUpCapture={trackSplitPointer}
        onPointerLeave={trackSplitPointer}
        onPointerCancel={trackSplitPointer}
      >
        {children}
      </div>
    </div>
  );
}

function randomInterval() {
  return 100 + Math.random() * 50;
}

// Map a server sdk-retry-turn rejection reason to a localized label, falling back to the
// generic "unavailable" for reasons without a dedicated key.
function _sdkRetryReasonText(reason) {
  const key = `ui.sdkRetry.${reason}`;
  const v = t(key);
  return (v && v !== key) ? v : t('ui.sdkRetry.unavailable');
}

// UltraPlan modal 拖拽尺寸持久化 helper —— 单值 key,与 PanelResizer 风格一致。
// 手机模式(isMobile && !isPad)不读 localStorage,初值 null,保留 modal CSS 默认尺寸。
const _ULTRAPLAN_W_KEY = 'cx-viewer-ultraplan-modal-width';
const _ULTRAPLAN_H_KEY = 'cx-viewer-ultraplan-modal-height';
function _readUltraplanModalSize() {
  if (isMobile && !isPad) return null;
  try {
    const w = parseFloat(localStorage.getItem(_ULTRAPLAN_W_KEY));
    const h = parseFloat(localStorage.getItem(_ULTRAPLAN_H_KEY));
    if (Number.isFinite(w) || Number.isFinite(h)) {
      return { w: Number.isFinite(w) ? w : null, h: Number.isFinite(h) ? h : null };
    }
  } catch {}
  return null;
}
function _writeUltraplanModalSize(size) {
  if (isMobile && !isPad) return;
  try {
    if (size?.w) localStorage.setItem(_ULTRAPLAN_W_KEY, String(size.w));
    if (size?.h) localStorage.setItem(_ULTRAPLAN_H_KEY, String(size.h));
  } catch {}
}

const OPTIMISTIC_QUEUE_ACK_TIMEOUT_MS = 30 * 1000;

// Hover-popover chrome for queue-bubble image previews (same palette as the other
// floating popovers in this file; the module CSS owns the preview sizing).
const QUEUE_THUMB_POPOVER_INNER = {
  background: 'var(--bg-elevated)',
  border: '1px solid var(--border-hover)',
  borderRadius: 8,
  padding: 4,
};

// Queue-bubble image attachment: small thumbnail; hovering (click on touch) shows the
// original in a floating popover (not a click-lightbox). A load error (e.g. the /tmp
// upload copy is gone after a restart) swaps to the shared placeholder glyph and drops
// the popover. No title on the <img> — a native tooltip would race the hover popover.
// Lazy/async attrs mirror ChatImage; memoized so streaming re-renders skip it.
const QueueBubbleThumb = React.memo(function QueueBubbleThumb({ src, name, path }) {
  const [failed, setFailed] = React.useState(false);
  // An in-place queue edit can swap the image under the same React key — retry it.
  React.useEffect(() => { setFailed(false); }, [src]);
  if (failed) {
    return (
      <span className={styles.queueBubbleThumbFallback} title={path}>
        <ImagePlaceholderIcon className={styles.queueBubbleThumbFallbackIcon} />
      </span>
    );
  }
  return (
    <Popover
      trigger={isMobile && !isPad ? 'click' : ['hover', 'focus']}
      placement="top"
      overlayInnerStyle={QUEUE_THUMB_POPOVER_INNER}
      content={() => (
        <img
          className={styles.queueBubbleThumbPreview}
          src={src}
          alt={name}
          onError={() => setFailed(true)}
        />
      )}
    >
      <img className={styles.queueBubbleThumb} src={src} alt={name} tabIndex={0} loading="lazy" decoding="async" onMouseDown={(e) => e.preventDefault()} onError={() => setFailed(true)} />
    </Popover>
  );
});

// Attachment strip render cap: enqueue allows up to 20 images per message, so a
// pathological queue item would otherwise mount (and fetch) every thumbnail even
// though the strip clips after a few visible ones.
const QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS = 6;


class ChatView extends React.Component {
  // 通过 Context 共享 App 层的单条 /ws/terminal,this.context = { send, isOpen, addMessageHandler, addStateListener }
  static contextType = TerminalWsContext;

  // 兼容 stub:历史代码大量使用 `this._inputWs.send(JSON.stringify(...))` 和
  // `this._inputWs.readyState === WebSocket.OPEN`。getter 返回一个轻量对象映射到 context API,
  // 这样现有发送/状态检查代码无需逐处替换(只删掉 connectInputWs/onclose/close 路径)。
  // ws 实例由 Provider 持有,readyState 仅区分 OPEN(1) / CLOSED(3),不暴露 CONNECTING/CLOSING 中间态。
  get _inputWs() {
    const ctx = this.context;
    if (!ctx || typeof ctx.send !== 'function') return null;
    return {
      get readyState() { return ctx.isOpen && ctx.isOpen() ? WebSocket.OPEN : WebSocket.CLOSED; },
      send: (s) => {
        let obj;
        try { obj = JSON.parse(s); } catch { return false; }
        return ctx.send(obj);
      },
    };
  }

  constructor(props) {
    super(props);
    this._draftKey = draftKey(props);
    const draft = loadDraft(this._draftKey);
    this._draftRef = { current: draft?.input };
    this._draftThread = draft?.thread;
    this.containerRef = React.createRef();
    this.virtuosoRef = React.createRef();
    this.splitContainerRef = React.createRef();
    this.innerSplitRef = React.createRef();
    this.inputStackRef = React.createRef();
    this._inputStackRO = null;
    this._chatScrollbarRO = null;
    this._chatScrollbarROEl = null;
    this._mdProbeWrapRef = React.createRef();
    this._mdProbeObserver = null;
    this._mdProbeObservedEl = null;
    this._mdProbeRaf = 0;

    // Selection→quote popup imperative fields (see the "Selection → quote chips" section).
    this._selQuoteBound = false;   // listeners bound
    this._selQuoteText = '';       // ref-held selection text read by the button's click
    this._selQuoteTextPrev = '';   // last text written to state, to skip no-op setState
    this._selMouseDown = false;    // a mouse-driven selection drag is in progress
    this._selQuoteRaf = 0;         // pending selectionchange debounce rAF

    // 增量 tool result 状态
    this._incToolState = null;
    this._incToolProcessedCount = 0;
    this._incToolSessionIdx = -1;
    this._prevSessions = null;
    this._prevShardTail = null;

    // requests 扫描增量缓存。按职责分 3 类，增量扫描时只追加不回溯：
    //
    // ── 扫描游标 ──
    //   processedCount       : requests 已扫到的位置（下次从此继续）
    //   subAgentProcessedCount: subAgentEntries 的扫描游标（由 buildAllItems 写入）
    //   tsToIndex            : req.timestamp → requests 数组下标；per-message modelInfo 解析的中转
    //
    // ── 模型状态机（区分"活跃 vs 已完成"）──
    //   modelNameByReqIdx[i] : request 的有效模型，缺失时只在相同内部 session 内继承。
    //   sessionIdentityCandidatesByReqIdx[i] : 阻止 producer lookup / carry 穿过 /clear 或会话切换。
    //   modelRevision        : 仅模型索引变化时递增，供 session element cache 定向修复身份。
    //
    // ── SubAgent/Teammate 渲染入口 ──
    //   subAgentEntries      : 非 MainAgent 的 Sub/Teammate 消息渲染数据（时序插入到主列表里）
    this._reqScanCache = createRequestScanCache();
    this._modelResolutionRevision = 0;
    this._lastPendingPermissionModelName = null;
    this._pendingInputSeq = 0;
    this._pendingInputPrefix = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    this._sequentialInputSeq = 0;
    this._pendingSequentialInputs = new Map();

    // buildAllItems session 级缓存
    // 每项: { session, msgsLen, subCount, items, tsEntries, lastPendingAskId, lastPendingPlanId }
    this._sessionItemCache = [];
    this._itemCacheToggleSig = null;
    this._toolRunCache = new Map();

    // 文件详情滚动位置快照（写/编辑触发 fileVersion remount 时跨实例传递）。
    // 故意用 instance ref 而非 React state：onScroll throttle 100ms 期间会高频写入，
    // 走 setState 会反复 re-render ChatView/FileContentView 拖累滚动顺滑度。
    // FileContentView 通过 props.getFileScrollSnapshot()（闭包稳定）按需读取。
    // 形态：{ path, viewerType: 'code'|'markdown'|'mdx', line?: number, percent?: number } | null
    this._fileScrollSnapshot = null;


    // 从 localStorage 读取用户偏好的终端宽度（像素）
    const savedWidth = localStorage.getItem(TERMINAL_WIDTH_STORAGE_KEY);
    const initialTerminalWidth = savedWidth ? parseFloat(savedWidth) : null;

    this.state = {
      visibleCount: 0,
      loading: false,
      allItems: [],
      sdkTaskSnapshot: { sessionId: null, tasks: [] },
      sdkAgentSnapshot: { sessionId: null, agents: [] },
      activeAgentsBarVisible: false,
      sdkCompactNotices: [], sdkCompacting: false, sdkCompactNoticeTurn: null,
      sdkErrors: [],
      sdkRetry: null,
      proxyModalVisible: false,
      highlightTs: null,
      highlightFading: false,
      highlightVisibleIdx: -1,
      sidebarWidth: parseInt(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY), 10) || 240,
      terminalWidth: initialTerminalWidth || 624, // 默认 80cols * 7.8px
      needsInitialSnap: initialTerminalWidth === null, // 标记是否需要初始化吸附
      slashMenu: { ...CLOSED_SLASH_MENU },
      sdkSkillCommands: [], sdkSkillsReady: false, slashMenuFsSkills: null,
      inputEmpty: !draft?.input.value.trim(),
      pendingInputs: [],
      sdkQueuedInputs: [],
      optimisticQueueMessages: [],
      ptyQueuedInputs: [],
      sdkQueuePaused: false,
      sdkQueueEpoch: null,
      stickyBottom: true,
      userScrolling: false, // 用户滚动意图暂停窗口（wheel/touch/pointer 拖动进行中或空窗内）
      ptyPrompt: null,
      ptyPromptHistory: [],
      inputSuggestion: null,
      fileExplorerOpen: !isMobile
        ? localStorage.getItem('cxv_fileExplorerOpen') !== 'false'
        : (isPad ? localStorage.getItem('cxv_fileExplorerOpen') === 'true' : false),
      currentFile: null,
      currentGitDiff: null,
      htmlPreviewFile: null,
      scrollToLine: null,
      scrollToMatch: null,
      searchOpen: (isMobile && !isPad) ? false : localStorage.getItem('cxv_searchOpen') === 'true',
      fileExplorerExpandedPaths: loadExpandedPaths(props.projectName),
      gitChangesOpen: (() => {
        if (isMobile && !isPad) return false;
        if (localStorage.getItem('cxv_gitChangesOpen') !== 'true') return false;
        const feOpen = !isMobile
          ? localStorage.getItem('cxv_fileExplorerOpen') !== 'false'
          : localStorage.getItem('cxv_fileExplorerOpen') === 'true';
        return !feOpen;
      })(),
      hasGit: true,
      snapLines: [],
      activeSnapLine: null,
      isDragging: false,
      fileVersion: 0, // 用于强制 FileContentView 重新挂载
      editorSessionId: null, // active $EDITOR session
      editorFilePath: null,
      fileExplorerRefresh: 0,
      gitChangesRefresh: 0,
      roleFilterOpen: false,
      roleFilterSelected: new Set(),
      teamModalSession: null,
      workflowModalRun: null,
      userPromptsModalOpen: false,
      promptNavOpen: false,
      mdLightboxSrc: null,
      stopOptimistic: false, // 点「停止」后乐观置 true：按钮/指示器立即切非运行态，真实 isStreaming 翻 false 或兜底超时后清除
      presetItems: [],
      mobilePresetModalVisible: false,
      scheduleModalVisible: false, compactionModalVisible: false,
      scheduleModalTaskId: null,
      localAskAnswers: {}, // 提交后的本地答案映射，用于 request_user_input 立即切换到已回答状态
      pendingPermission: null, // { id, toolName, input } — active permission approval request
      permissionQueue: [], // queued permission requests when one is already active
      pendingPlanApproval: null, // { id, input } — active plan approval in SDK mode
      pendingAsk: null, // { id, questions } — mirrored React state for global modal. _askHookQuestions / _sdkAskId 仍是提交路径权威源（handleAskQuestionSubmit 用于路由 SDK / hook bridge / PTY 三条提交路径）。
      askQueue: [], // queued asks ({ id, questions, kind: ASK_KIND.HOOK|SDK }) when one is already active — mirrors permissionQueue. server.js pendingAskHooks Map 来源；hook bridge 现已 id 多路复用，sub-agent 并发 / 上一轮没答的 ask 不再阻塞下一轮。
      askMetaMap: {}, // { [askId]: { startedAt, timeoutMs } } — 倒计时元数据。ask-pending 时 add，
      // ask resolve/cancel/timeout 时 delete，确保内存随 ask 生命周期回收（不会随会话增长无界累积）。
      pendingPtyPlan: null, // { id, prompt } — active plan approval. id 与 plan tool_use id (lastPendingPlanId) 同源，由 componentDidUpdate 从 _currentLastPendingPlanId 派生（cliMode 守卫 + _resolvedPlanIds 短暂窗口守卫）。
      planAutoApproveCountdown: null, // number|null — 「Plan 自动审批」开启时当前 pendingPtyPlan 的剩余秒数；null=未在倒计时。下发给 inline 卡片显示「{n}s 后自动批准 · 取消」。
      pendingQuotes: props.sdkResumeId && props.sdkResumeId !== draft?.thread ? [] : draft?.pendingQuotes || [],
      selectionPopup: null,
      pendingImages: draft?.pendingImages || [], // [{ path, source }] — images uploaded/pasted, shown as previews in chat input
      uploadingItems: [], // [{ id, name, previewUrl }] — 上传在途的占位项(路径还没 resolve);预览条只从 pendingImages 渲染缩略图,故占位需独立 state
      sendDeferred: false, // 仅渲染用:有上传在途时按了发送 → 缓发态(发送按钮 spinner)。权威双发标志是实例字段 _sendDeferred
      ultraplanModalOpen: false, // 移动端专用（桌面走 ultraplanPopoverOpen 的终端同款弹层）
      ultraplanVariant: 'codeExpert',
      ultraplanPrompt: '',
      ultraplanFiles: [],
      // UltraPlan modal 拖拽 resize 后的尺寸,持久化到 localStorage 两个 key
      // (与 PanelResizer 单值风格一致);手机模式不读不写,初值固定 null。
      ultraplanModalSize: _readUltraplanModalSize(),
      customUltraplanExperts: [],
      customUltraplanEditOpen: false,
      customUltraplanEditing: null,
      // 受控的 token 统计 hover 弹层：点开「所有工具」(?) 目录时需主动收起本弹层
      tokenStatsPopoverOpen: false,
      // 桌面隐藏终端的输入栏 UltraPlan 弹层（与终端工具栏共用 UltraplanPanel）
      ultraplanPopoverOpen: false,
      ultraplanPopoverSize: readUltraplanPopoverSize(), // 与终端弹层共享同一对 localStorage key
      ultraplanExpertOrder: [],
      ultraplanExpertHidden: [],
      ultraplanManagerOpen: false,
      ultraplanLightbox: null,
      ultraplanConfirming: false,
      // plan input.planFilePath 异步读盘缓存：{ [planFilePath]: content }
      planFileContents: {},
    };
    this._projectDirCache = null; // 缓存项目目录绝对路径（toolFileChangeController 经 host 读）
    // 关闭期间累积的修改信号；下次面板打开时消费一次（与 setState 一并触发刷新计数 +1）。
    // toolFileChangeController 经 host.setPendingXxxRefresh 写，_setFileExplorerOpen / render Git 开关消费。
    this._pendingFileRefresh = false;
    this._pendingGitRefresh = false;
    this._queueTimer = null;
    this._prevItemsLen = 0;
    this._scrollTargetIdx = null;
    this._scrollTargetRef = React.createRef();
    this._slowUpstreamPending = new Map();
    this._slowUpstreamTickTimer = null;
    // _inputWs 现在是 getter(挂在原型),不在 constructor 上设字段,避免覆盖 getter
    this._unsubWsHandler = null;
    this._unsubWsState = null;
    this._inputRef = React.createRef();
    this._slashSkillsSeq = 0; this._slashSkillsLoading = false; this._slashSkillsFailedAt = 0;
    this._stopOptimisticTimer = null; // 乐观停止兜底定时器
    // PTY byte-stream state (buffer/carry/debounce/current-prompt mirror/auto-allow
    // dedupe) is owned by this._ptyPrompt (PtyPromptController), see end of constructor.
    // 全部 ask 状态机字段 + 方法由 this._askFlow（AskFlowController）持有，见构造末尾。
    this._mobileExtraItems = 0;
    this._mobileSliceOffset = 0;
    this._totalItemCount = 0;
    this._autoFillRafId = null;
    this._foldBySession = new Map();
    this._foldExpansion = null;
    // Cold history hydration can update sessions and the local current-session
    // anchor in adjacent React commits. Rebuild once on the following frame so
    // the final hydrated props always win over an earlier empty render.
    this._historyHydrationRafId = null;

    // PTY plan modal 触发：用 lastPendingPlanId（plan tool_use id）作权威信号源（与 inline 卡片同源）。
    // _currentLastPendingPlanId 由 buildAllItems 末尾镜像；componentDidUpdate 派生 pendingPtyPlan。
    // _resolvedPlanIds 守卫用户已操作但 JSONL 还没回写 planApprovalMap 的短暂窗口（防 modal 闪回）。
    this._currentLastPendingPlanId = null;
    this._resolvedPlanIds = new Set();
    this._lastObservedLpid = null;
    // 「Plan 自动审批」倒计时：_planAutoTimer 当前 setInterval 句柄；_planAutoCancelled 记录用户手动取消过的 plan id（避免取消后又重启）。
    this._planAutoTimer = null;
    this._planAutoCancelled = new Set();
    // Plan V2 文件型 plan 的异步内容缓存（input.planFilePath → 文件正文）
    this._planFileFetches = new Set();
    this._unmounted = false;
    // 流式吸底控制器：收敛 7 处 scrollTop 写入、3 套并行机制、引用计数 lock、用户滚动意图暂停窗口
    // 详见 src/utils/stickyBottomController.js + plan modular-floating-hopper.md (v2.1)
    this._stickyController = new StickyBottomController({
      getSticky: () => this.state.stickyBottom,
      setSticky: (v) => {
        if (this._unmounted) return;
        if (this.state.stickyBottom === v) return;
        this.setState({ stickyBottom: v });
      },
      getMode: () => useVirtuoso ? 'virtuoso' : 'desktop',
      // 用户滚动窗口开/关沿 → state.userScrolling，驱动 Virtuoso followOutput 门控
      onUserScrollChange: (active) => {
        if (this._unmounted) return;
        if (this.state.userScrolling === active) return;
        this.setState({ userScrolling: active });
      },
    });

    // ── Ask 问答流状态机控制器（逻辑从 ChatView 抽出，见 ./controllers/askFlowController.js）──
    // host 适配器把 ChatView 的 state / props / ws / PTY 字段桥接给控制器；ChatView 的 ask 方法
    // 退化为一行委托。state 仍留在 ChatView.state，行为不变。
    this._askFlow = new AskFlowController({
      getState: () => this.state,
      setState: (updater, cb) => this.setState(updater, cb),
      getProps: () => this.props,
      ws: () => this._inputWs,
      ctxSend: (obj) => this.context?.send?.(obj),
      ctxIsOpen: () => this.context?.isOpen?.(),
      addMessageHandler: (fn) => this.context.addMessageHandler(fn),
      getCurrentPtyPrompt: () => this._ptyPrompt.getCurrent(),
      setCurrentPtyPrompt: (v) => this._ptyPrompt.setCurrent(v),
      clearPtyDebounce: () => this._ptyPrompt.clearDebounce(),
      sendUserMessageImmediate: (text, ta, skip, pendingId) => this._sendUserMessageImmediate(text, ta, skip, pendingId),
      takePendingFlush: (askId) => {
        if (!this._pendingFlushQueue || this._pendingFlushQueue.length === 0) return null;
        const idx = this._pendingFlushQueue.findIndex(e => e.askId === askId);
        if (idx < 0) return null;
        const entry = this._pendingFlushQueue.splice(idx, 1)[0];
        if (entry?.tid) clearTimeout(entry.tid);
        return entry;
      },
      isUnmounted: () => this._unmounted,
      fetchPendingAsks: () => fetch(apiUrl('/api/pending-asks')).then(r => r.ok ? r.json() : null),
      notifyAskResolved: (payload) => {
        try {
          if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved) {
            window.tabBridge.notifyAskResolved({ tabId: this.props.ownTabId ?? null, ...payload });
          }
        } catch {}
      },
      // PTY 提交失败的用户提示（antd Modal + i18n + JSX 留在 ChatView，控制器保持 node:test 可 import）
      warnSubmitRetry: (reason) => {
        try {
          Modal.warning({
            title: t('ui.askSubmitRetryHint'),
            content: (
              <div>
                <div style={{ whiteSpace: 'pre-line' }}>{t('ui.askSubmitFailedDetail')}</div>
                <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-muted)' }}>[reason] {String(reason || 'unknown')}</div>
              </div>
            ),
          });
        } catch {
          try { message.warning(t('ui.askSubmitRetryHint')); } catch {}
        }
      },
    });

    // UltraPlan 文件 / 自定义专家纯逻辑（与 TerminalPanel 共享，见 ../utils/ultraplanController）。
    // host 适配器桥接 state / 上传 / 提示 / 偏好 / 关闭编辑器；ChatView 的 6 个方法退化为委托。
    this._ultraplan = new UltraplanController({
      getState: () => this.state,
      setState: (updater) => this.setState(updater),
      onUpdatePreferences: (p) => this.props.onUpdatePreferences?.(p),
      uploadFile: (file) => uploadFileAndGetPath(file),
      messageError: (msg) => message.error(msg),
      closeEditor: () => this._closeCustomUltraplanEditor(),
    });

    // 跳转高亮「滚动即褪色」（见 ./controllers/scrollHighlightController）。
    this._scrollHighlight = new ScrollHighlightController({
      getScrollContainer: () => this._getScrollContainer(),
      setState: (updater) => this.setState(updater),
    });

    // 权限审批队列（见 ./controllers/permissionController）；state 仍留 ChatView.state。
    this._permission = new PermissionController({
      getState: () => this.state,
      setState: (updater) => this.setState(updater),
      ws: () => this._inputWs,
      promptOptionClick: (n) => this.handlePromptOptionClick(n),
    });

    // 工具文件变更监听 + LRU 去重（见 ./controllers/toolFileChangeController）。
    this._toolFileMonitor = new ToolFileChangeController({
      getState: () => this.state,
      setState: (updater) => this.setState(updater),
      getProps: () => this.props,
      getProjectDir: () => this._projectDirCache,
      setPendingFileRefresh: () => { this._pendingFileRefresh = true; },
      setPendingGitRefresh: () => { this._pendingGitRefresh = true; },
    });

    // Terminal/sidebar drag-resize lifecycle (see ./controllers/splitDragController;
    // pure snap geometry in utils/splitDragCalc.js).
    this._splitDrag = new SplitDragController({
      getState: () => this.state,
      setState: (update) => this.setState(update),
      getSplitRect: () => this.innerSplitRef.current?.getBoundingClientRect() ?? null,
      persistWidth: (key, px) => this._persistWidth(key, px),
    });

    // PTY prompt detection (buffer/carry/debounce/dedupe — see ./controllers/ptyPromptController).
    this._ptyPrompt = new PtyPromptController({
      getState: () => this.state,
      setState: (update, cb) => this.setState(update, cb),
      isAskSubmitting: () => this._askFlow._askSubmitting,
      scrollToBottom: () => this.scrollToBottom(),
      now: () => Date.now(),
    });
    // Prompt detection consumes the same accepted raw stream as xterm.
    this._ptyProtocol = new TerminalStreamController({
      onData: ({ data }) => this._ptyPrompt.appendData(data),
      onSync: () => this._ptyPrompt.resetStream(),
      onGeometry: () => true,
      onResync: ({ reason }) => this.context?.send?.({
        type: 'resync-request',
        reason: reason || 'requested',
      }) !== false,
    });
  }

  _setFileExplorerOpen(open) {
    localStorage.setItem('cxv_fileExplorerOpen', String(open));
    if (open && this._pendingFileRefresh) {
      // 关闭期间累积的修改信号在打开瞬间消费一次
      this._pendingFileRefresh = false;
      this.setState(prev => ({
        fileExplorerOpen: true,
        fileExplorerRefresh: prev.fileExplorerRefresh + 1,
      }));
    } else {
      this.setState({ fileExplorerOpen: open });
    }
  }

  _setGitChangesOpen(open) {
    try { localStorage.setItem('cxv_gitChangesOpen', String(open)); } catch { /* 隐私模式容错 */ }
    if (open && this._pendingGitRefresh) {
      // 关闭期间累积的修改信号在打开瞬间消费一次(与 fileExplorer 对称)
      this._pendingGitRefresh = false;
      this.setState(prev => ({ gitChangesOpen: true, gitChangesRefresh: (prev.gitChangesRefresh || 0) + 1 }));
    } else {
      this.setState({ gitChangesOpen: open });
    }
  }

  _setSearchOpen(open) {
    try { localStorage.setItem('cxv_searchOpen', String(open)); } catch { /* private mode */ }
    this.setState({ searchOpen: open });
  }

  _createPendingInputRecord = (wireText, displayText = wireText, kind = null) => createPendingInputRecord({
    id: `pending-${this._pendingInputPrefix}-${++this._pendingInputSeq}`,
    wireText,
    displayText,
    createdAt: new Date().toISOString(),
    requestCursor: Array.isArray(this.props.requests) ? this.props.requests.length : 0,
    renderedItems: this.state.allItems,
    kind,
  });

  _nextSequentialInputSeq = () => {
    this._sequentialInputSeq = (this._sequentialInputSeq + 1) % Number.MAX_SAFE_INTEGER;
    return `chat-${Date.now().toString(36)}-${this._sequentialInputSeq.toString(36)}`;
  };

  _sendBracketPasteSequential = (content, { onSuccess, onFailure } = {}) => {
    const seq = this._nextSequentialInputSeq();
    const request = buildBracketPasteSequentialRequest(content, seq);
    if (!request) return false;
    const operation = {
      onSuccess,
      onFailure,
      timer: setTimeout(() => this._settleBracketPasteSequential(seq, false), 30000),
    };
    this._pendingSequentialInputs.set(seq, operation);
    let sent = false;
    try { sent = this.context?.send?.(request) === true; } catch {}
    if (!sent) this._settleBracketPasteSequential(seq, false);
    return sent;
  };

  _settleBracketPasteSequential = (seq, ok) => {
    const operation = this._pendingSequentialInputs.get(seq);
    if (!operation) return false;
    this._pendingSequentialInputs.delete(seq);
    clearTimeout(operation.timer);
    try {
      if (ok) operation.onSuccess?.();
      else operation.onFailure?.();
    } catch {}
    return true;
  };

  _failPendingSequentialInputs = (notify = true) => {
    for (const [seq, operation] of [...this._pendingSequentialInputs.entries()]) {
      if (notify) this._settleBracketPasteSequential(seq, false);
      else {
        this._pendingSequentialInputs.delete(seq);
        clearTimeout(operation.timer);
      }
    }
  };

  _saveDraft = () => {
    clearTimeout(this._draftTimer);
    if (!this._draftKey) return;
    const ta = this._inputRef.current;
    saveDraft(this._draftKey, {
      input: ta ? snapshotInput(ta) : this._draftRef.current,
      pendingImages: this.state.pendingImages, pendingQuotes: this.state.pendingQuotes,
      thread: this.props.sdkResumeId || this._draftThread,
    });
  };

  componentDidMount() {
    if (this._draftKey) {
      window.addEventListener('pagehide', this._saveDraft);
      const uploadingItems = resumeUploads(this._draftKey, (id, path, source) => {
        if (path) this._addPendingImage(path, source);
        this.handleUploadEnd(id);
      });
      if (uploadingItems.length) this.setState({ uploadingItems });
    }
    this.startRender();
    this._attachMdCodeProbe();
    // 注册 ws 消息 handler。Provider 本身根据 cliMode/terminalVisible 决定何时建立 ws,
    // ChatView 不再自己 connect/close;handler 在 ws 重连后会自动继续收到新消息。
    if (this.context && this.context.addMessageHandler) {
      this._unsubWsHandler = this.context.addMessageHandler(this._onTerminalWsMessage);
    }
    if (this.context && this.context.addStateListener) {
      this._unsubWsState = this.context.addStateListener(this._onTerminalWsState);
    }
    // 检测项目是否有 git（优先多仓库 API，回退旧 API）
    const gitStatusUrl = apiUrl('/api/git-status');
    fetch(apiUrl('/api/git-repos')).then(r => r.ok ? r.json() : Promise.reject()).then(data => {
      if (!data.repos?.length) this.setState({ hasGit: false, gitChangesOpen: false });
    }).catch(() => {
      fetch(gitStatusUrl).then(r => {
        if (!r.ok) this.setState({ hasGit: false, gitChangesOpen: false });
      }).catch(() => this.setState({ hasGit: false, gitChangesOpen: false }));
    });
    // 桌面模式：containerRef 在 first render 后就绪，cdU 第一帧调 controller.bind
    // virtuoso 模式：scrollerRef 回调里 controller.bind
    // touch 守卫与 ResizeObserver 由 controller 内部管理（首次 bind 时统一注册 document touch）
    if (!useVirtuoso && this.containerRef.current) {
      this._stickyController.bind(this.containerRef.current);
    }
    this._bindInputStackRO();
    this._bindChatScrollbarRO();
    this._bindSelectionQuoteListeners();
    // 初始化时吸附到 60cols
    if (this.state.needsInitialSnap && this.props.cliMode && !this.props.sdkMode && this.props.terminalVisible) {
      this._snapToInitialPosition();
    }
    // 加载 Agent Team 预置项 (props.preferences 已 ready 时立即加载,
    // 否则 componentDidUpdate 接力。preset 写入由 SettingsContext.updatePreferences
    // setState 触发 props 变化,无需 window event)
    this._loadPresets();
  }

  // Measure inputStack height → root CSS variable (consumed by .inputStackSpacer and .stickyBottomBtn).
  // Uses offsetHeight (layout px) — both consumers live in the same layout coordinate system.
  // Called from componentDidMount and componentDidUpdate (ref may be null on first mount if loading).
  _bindInputStackRO() {
    const stackEl = this.inputStackRef.current;
    if (!stackEl || !stackEl.isConnected) return;
    if (this._inputStackRO) return; // already bound
    const setInputStackVar = () => {
      const el = this.inputStackRef.current;
      if (!el || !el.isConnected) {
        document.documentElement.style.removeProperty('--input-stack-height');
        return;
      }
      document.documentElement.style.setProperty('--input-stack-height', (el.offsetHeight || 0) + 'px');
    };
    setInputStackVar();
    if (typeof ResizeObserver !== 'undefined') {
      this._inputStackRO = new ResizeObserver(setInputStackVar);
      this._inputStackRO.observe(stackEl);
    }
  }

  // Measure the chat scroller's scrollbar gutter into --chat-scrollbar-width.
  // Classic scrollbars: offsetWidth - clientWidth is exact for the borderless
  // .container/Virtuoso scroller. Overlay scrollbars (macOS default, mobile) report 0,
  // so we fall back to a fixed minimum bleed to keep the floating scrollbar visible.
  // Reset to 0 when the scroller is missing so a stale inset never lingers.
  _measureChatScrollbarWidth() {
    const el = this._getScrollContainer();
    if (!el || !el.isConnected) {
      document.documentElement.style.setProperty('--chat-scrollbar-width', '0px');
      return;
    }
    const gutter = Math.max(0, el.offsetWidth - el.clientWidth);
    const w = gutter > 0 ? gutter : ChatView._overlayScrollbarBleed();
    document.documentElement.style.setProperty('--chat-scrollbar-width', w + 'px');
  }

  // Detect overlay-scrollable platform by probing a temporary overflow:scroll element.
  // Returns the fixed bleed width for overlay scrollbars, 0 for classic scrollbars.
  static _overlayScrollbarBleed() {
    if (ChatView._cachedOverlayBleed != null) return ChatView._cachedOverlayBleed;
    const probe = document.createElement('div');
    probe.style.overflow = 'scroll';
    probe.style.visibility = 'hidden';
    probe.style.position = 'absolute';
    probe.style.top = '-9999px';
    document.body.appendChild(probe);
    const gutter = probe.offsetWidth - probe.clientWidth;
    document.body.removeChild(probe);
    // Overlay scrollbars (macOS, mobile) report 0 → use a fixed bleed so the
    // floating scrollbar is not covered by the input-stack gradient.
    ChatView._cachedOverlayBleed = gutter === 0 ? 12 : 0;
    return ChatView._cachedOverlayBleed;
  }

  // Virtuoso calls the previous ref with null when its identity changes. Keep
  // it stable so a stream render cannot reset the in-flight user scroll.
  _bindVirtuosoScroller = (el) => {
    this._virtuosoScrollerEl = el;
    this._stickyController.bind(el);
    this._bindChatScrollbarRO();
  };

  // (Re)bind when the scroller node is swapped (loading ↔ loaded, Virtuoso mount).
  // A classic scrollbar appearing/disappearing shrinks/grows the content box, which
  // ResizeObserver reports; only rebinding/mount does the direct measurement.
  _bindChatScrollbarRO() {
    const el = this._getScrollContainer();
    if (!el || !el.isConnected || this._chatScrollbarROEl === el) return;
    if (this._chatScrollbarRO) { this._chatScrollbarRO.disconnect(); this._chatScrollbarRO = null; }
    this._chatScrollbarROEl = el;
    this._measureChatScrollbarWidth();
    if (typeof ResizeObserver !== 'undefined') {
      this._chatScrollbarRO = new ResizeObserver(() => this._measureChatScrollbarWidth());
      this._chatScrollbarRO.observe(el);
    }
  }

  shouldComponentUpdate(nextProps, nextState) {
    return (
      nextProps.requests !== this.props.requests ||
      nextProps.mainAgentSessions !== this.props.mainAgentSessions ||
      nextProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs ||
      nextProps.streamingLatest !== this.props.streamingLatest ||
      nextProps.collapseToolResults !== this.props.collapseToolResults ||
      nextProps.expandThinking !== this.props.expandThinking ||
      nextProps.showFullToolContent !== this.props.showFullToolContent ||
      nextProps.minimalChat !== this.props.minimalChat ||
      nextProps.onlyCurrentSession !== this.props.onlyCurrentSession ||
      nextProps.isLocalLog !== this.props.isLocalLog ||
      nextProps.scrollToTimestamp !== this.props.scrollToTimestamp ||
      nextProps.cliMode !== this.props.cliMode ||
      nextProps.sdkMode !== this.props.sdkMode ||
      nextProps.sdkResumeId !== this.props.sdkResumeId ||
      nextProps.sdkModel !== this.props.sdkModel ||
      nextProps.sdkReasoningEffort !== this.props.sdkReasoningEffort ||
      nextProps.sdkServiceTier !== this.props.sdkServiceTier ||
      nextProps.proxyProfiles !== this.props.proxyProfiles ||
      nextProps.activeProxyId !== this.props.activeProxyId ||
      nextProps.proxyRoles !== this.props.proxyRoles ||
      nextProps.proxyOfficialDefault !== this.props.proxyOfficialDefault ||
      nextProps.proxyRoleRouting !== this.props.proxyRoleRouting ||
      nextProps.defaultConfig !== this.props.defaultConfig ||
      nextProps.proxyProfilesLoadError !== this.props.proxyProfilesLoadError ||
      nextProps.onProxyProfileChange !== this.props.onProxyProfileChange ||
      nextProps.onLaunchWorkspace !== this.props.onLaunchWorkspace ||
      nextProps.terminalVisible !== this.props.terminalVisible ||
      nextProps.userProfile !== this.props.userProfile ||
      nextProps.pendingUploadPaths !== this.props.pendingUploadPaths ||
      nextProps.uploadingDrop !== this.props.uploadingDrop ||
      nextProps.isStreaming !== this.props.isStreaming ||
      nextProps.hasMoreHistory !== this.props.hasMoreHistory ||
      nextProps.loadingMore !== this.props.loadingMore ||
      nextProps.mobilePromptNavigation !== this.props.mobilePromptNavigation ||
      nextProps.shards !== this.props.shards ||
      nextProps.shardPrependCount !== this.props.shardPrependCount ||
      nextProps.loadingSessionId !== this.props.loadingSessionId ||
      nextProps.lang !== this.props.lang ||
      nextProps.showThinkingSummaries !== this.props.showThinkingSummaries ||
      nextProps.fileLoading !== this.props.fileLoading ||
      nextProps.preferences !== this.props.preferences ||
      // 审批代理要直达终端工具栏快捷菜单
      nextProps.approvalsReviewer !== this.props.approvalsReviewer ||
      nextProps.planAutoApproveSeconds !== this.props.planAutoApproveSeconds ||
      nextProps.askAutoAnswerMinutes !== this.props.askAutoAnswerMinutes ||
      nextState !== this.state
    );
  }

  componentDidUpdate(prevProps, prevState) {
    if (this._draftKey && (prevState.pendingImages !== this.state.pendingImages
      || prevState.pendingQuotes !== this.state.pendingQuotes || prevState.inputEmpty !== this.state.inputEmpty)) {
      this._saveDraft();
    }
    if (this.state.promptNavOpen && !this._useComposerPromptNav()) {
      this.setState({ promptNavOpen: false });
    }
    const viewChanged = (prevProps.projectName && prevProps.projectName !== this.props.projectName)
      || (prevProps.viewInstance && prevProps.viewInstance !== this.props.viewInstance)
      || prevProps.isLocalLog !== this.props.isLocalLog;
    const sessionChanged = viewChanged || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs
      || (prevProps.sdkMode && !this.props.sdkMode)
      || (this.props.sdkResumeId && prevProps.sdkResumeId !== this.props.sdkResumeId);
    const navigationChanged = sessionChanged || prevProps.attachedSid !== this.props.attachedSid;
    if (this._foldExpansion && (navigationChanged || this._foldExpansion.fold !== this._foldState())) {
      this._cancelFoldExpansion();
    }
    if (navigationChanged) {
      if (this._stickyController.navigationTarget) this._stickyController.resetUserScrollState();
      if (this.state.highlightVisibleIdx >= 0) {
        this._scrollHighlight.dispose();
        this.setState({ highlightVisibleIdx: -1, highlightTs: null, highlightFading: false });
      }
    }
    if (viewChanged) {
      this._lastPtyQueueAction = null;
      if (this.state.htmlPreviewFile) this.setState({ htmlPreviewFile: null });
      if (this.state.ptyQueuedInputs.length) this.setState({ ptyQueuedInputs: [] });
    }
    if (sessionChanged) {
      this._clearOptimisticQueueSweepTimer();
      if (this.state.optimisticQueueMessages.length) this.setState({ optimisticQueueMessages: [] });
    }
    if ((prevProps.viewInstance && prevProps.viewInstance !== this.props.viewInstance)
      || (prevProps.projectName && prevProps.projectName !== this.props.projectName)
      || prevProps.isLocalLog !== this.props.isLocalLog || (prevProps.sdkMode && !this.props.sdkMode)
      || (prevProps.attachedSid && prevProps.attachedSid !== this.props.attachedSid)
      || (this.props.sdkResumeId && prevProps.sdkResumeId !== this.props.sdkResumeId)) this._resetSlashMenuSurface();
    if (this.state.slashMenu.open && ((this.props.terminalVisible && !this.props.sdkMode) || this.props.isLocalLog)) this._closeSlashMenu();
    this._attachMdCodeProbe();
    this._bindInputStackRO();
    this._bindChatScrollbarRO();
    // Sharding (2026-11): a "load earlier history" prepend landed — expand the
    // render window by the number of items it added and anchor the viewport, or
    // the older history lands above the visible tail and the click looks like a
    // no-op. Runs BEFORE the session-switch reset below so it isn't wiped.
    if (prevProps.shardPrependCount !== this.props.shardPrependCount) {
      const added = (this.props.shardPrependCount || 0) - (prevProps.shardPrependCount || 0);
      if (added > 0) {
        const prevItems = this.state.allItems || [];
        const rawItems = this.buildAllItems();
        if (this.props.isLocalLog) {
          this._mobileExtraItems += added;
        } else {
          const fold = this._foldState();
          if (fold.offset > 0 && prevItems.length > 0) {
            const firstKey = prevItems[0].key;
            const offset = firstKey == null ? -1 : rawItems.findIndex(item => item.key === firstKey);
            if (offset >= 0) fold.offset = offset;
          }
        }
        this._commitHistoryPrepend(this._applyMobileSlice(rawItems));
      }
    }

    if (this.props.sdkResumeId && prevProps.sdkResumeId !== this.props.sdkResumeId) {
      const restoringThread = !prevProps.sdkResumeId && this._draftThread === this.props.sdkResumeId;
      this.setState({
        sdkCompactNotices: [], sdkCompacting: this.state.sdkCompacting && this._sdkCompactingThreadId === this.props.sdkResumeId,
        pendingQuotes: restoringThread ? this.state.pendingQuotes : [], selectionPopup: null,
      });
      this._selQuoteText = "";
      this._clearSdkErrors();
      this._clearSlowUpstreamToast();
      // Keep the draft and uploads, but require another explicit send after a
      // conversation switch instead of draining an old deferred submission.
      this._clearDeferSend();
      if (this.state.stopOptimistic) this._clearStopOptimistic();
      if (this.state.pendingInputs.length || this.state.sdkQueuedInputs.length) this.setState(prev => ({
        pendingInputs: [], sdkQueuedInputs: prev.sdkQueuedInputs.filter(item => item.restored), optimisticQueueMessages: [],
      }));
      return;
    }
    if (prevProps.mainAgentSessions !== this.props.mainAgentSessions
      || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs) this._reconcileOptimisticQueueMessages();
    // Reconcile optimistic sends against persisted user rows independently of
    // the sessions prop reference. One server row consumes at most one queued
    // send, so identical prompts can safely be in flight together.
    if (this.state.pendingInputs.length > 0) {
      const pendingInputs = reconcilePendingInputs(this.state.pendingInputs, this.state.allItems);
      if (pendingInputs !== this.state.pendingInputs) this.setState({ pendingInputs });
    }
    // workspace 切换：projectName 变了 → 按新 key 重新 hydrate；scroll 快照同样作废。
    // ChatView 是 class 组件不能直接用 useSessionStoragePersistedSet hook，这里手抄同款
    // 守卫语义：`空 → 非空` 是 /api/project-name 异步到达的延迟初始化，**跳过 rehydrate**
    // 保留 ctor lazy load 后用户在此窗口内的内存操作；非空 → 非空 / 非空 → 空 才是真切换。
    // （scroll 快照无所谓延迟初始化，工作流上用户必须先打开文件才有快照，每次都清安全。）
    if (prevProps.projectName !== this.props.projectName) {
      if (prevProps.projectName) {
        this.setState({ fileExplorerExpandedPaths: loadExpandedPaths(this.props.projectName) });
        if (this.state.pendingInputs.length > 0) this.setState({ pendingInputs: [] });
      }
      this._fileScrollSnapshot = null;
      this._clearSdkErrors();
      if (prevProps.projectName) this._clearSlowUpstreamToast();
    }
    if (prevProps.isLocalLog !== this.props.isLocalLog
      || prevProps.sdkMode !== this.props.sdkMode
      || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs
      || prevProps.attachedSid !== this.props.attachedSid
      || prevProps.viewInstance !== this.props.viewInstance
      || prevProps.viewProject !== this.props.viewProject) {
      this._clearSdkErrors();
    }
    // Cold view hydration can follow the WS replay. Only leaving an established
    // identity clears its wait; false/null -> the current SDK identity preserves it.
    if (prevProps.isLocalLog !== this.props.isLocalLog
      || (prevProps.sdkMode && !this.props.sdkMode)
      || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs
      || (prevProps.attachedSid && prevProps.attachedSid !== this.props.attachedSid)
      || (prevProps.viewInstance && prevProps.viewInstance !== this.props.viewInstance)
      || (prevProps.viewProject && prevProps.viewProject !== this.props.viewProject)) this._clearSlowUpstreamToast();
    if (prevProps.isLocalLog !== this.props.isLocalLog
      || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs
      || prevProps.attachedSid !== this.props.attachedSid
      || (this.props.sdkResumeId && prevProps.sdkResumeId !== this.props.sdkResumeId)
      || (prevProps.viewInstance && prevProps.viewInstance !== this.props.viewInstance)
      || (prevProps.projectName && prevProps.projectName !== this.props.projectName)
      || (prevProps.mainAgentSessions !== this.props.mainAgentSessions
        && isSessionDividerBoundary(getLatestSessionByActivity(prevProps.mainAgentSessions || []),
          getLatestSessionByActivity(this.props.mainAgentSessions || [])))) {
      this._clearPendingQuotes(); this._hideSelectionPopup(); this._selQuoteText = '';
    }
    // currentFile 变（含切到 null）→ 上一文件的 scroll 快照失效，集中在 cdU 一处清，
    // 比在 8 个 setState({currentFile:...}) 站点各加一行更稳。fileVersion bump 走的是同
    // currentFile 的 remount 路径，currentFile 不变 → 快照保留 → 用于 restore，正合需求。
    if (prevState.currentFile !== this.state.currentFile) {
      this._fileScrollSnapshot = null;
    }
    // SettingsContext 异步 fetch 完成后,props.preferences 才到达;这里接力加载 AgentTeam 预置。
    if (prevProps.preferences !== this.props.preferences) {
      this._loadPresets();
    }
    // 扫描 messages 中所有 plan tool_use 的 input.planFilePath，按需异步拉取磁盘内容
    // 仅在 messages 引用变化时遍历（O(N) 低频），fetch 去重 + _unmounted 守卫
    if (prevProps.messages !== this.props.messages) {
      const messages = this.props.messages || [];
      const cache = this.state.planFileContents || {};
      for (const msg of messages) {
        if (!msg || msg.role !== 'assistant' || !Array.isArray(msg.content)) continue;
        for (const blk of msg.content) {
          if (!blk || blk.type !== 'tool_use' || !isPlanToolName(blk.name)) continue;
          const inp = blk.input || {};
          // 已有内联 plan 不需要读盘（input.plan 是首选）
          if (typeof inp.plan === 'string' && inp.plan.trim()) continue;
          const fp = inp.planFilePath;
          if (typeof fp !== 'string' || !fp) continue;
          if (cache[fp] !== undefined) continue;
          if (this._planFileFetches.has(fp)) continue;
          this._planFileFetches.add(fp);
          fetch(apiUrl(`/api/plan-file?path=${encodeURIComponent(fp)}`))
            .then(r => r.ok ? r.json() : null)
            .then(j => {
              if (this._unmounted) return;
              if (j && j.ok && typeof j.content === 'string') {
                this.setState(s => ({ planFileContents: { ...(s.planFileContents || {}), [fp]: j.content } }));
              }
            })
            .catch(() => { /* 文件不存在/拒绝 → 静默回退到其他源 */ });
        }
      }
    }
    // 派生 pendingPtyPlan from _currentLastPendingPlanId（与 inline 卡片同源）。
    // SDK approvals use their structured channel; PTY input has no SDK consumer.
    // _resolvedPlanIds 守用户已操作但 JSONL 还没回写 planApprovalMap 的短暂窗口（提交后到 tool_result 落盘之间），
    // 防 CDU 把 modal 重弹；过期项在 lpid 变化时（即旧 plan 真正 resolve）下面分支自动清出。
    {
      const lpid = this._currentLastPendingPlanId || null;
      const curPtyPlan = this.state.pendingPtyPlan;
      const skipped = lpid && this._resolvedPlanIds.has(lpid);
      if (this.props.cliMode && !this.props.sdkMode && lpid && !skipped) {
        if (!curPtyPlan || curPtyPlan.id !== lpid) {
          this.setState({ pendingPtyPlan: { id: lpid, prompt: null } });
        }
      } else if (curPtyPlan) {
        this.setState({ pendingPtyPlan: null });
      }
      // lpid 变化才更新 _lastObservedLpid + 清出过期项；不变时 no-op 节省每帧无谓写
      if (this._lastObservedLpid !== lpid) {
        if (this._lastObservedLpid) {
          this._resolvedPlanIds.delete(this._lastObservedLpid);
        }
        this._lastObservedLpid = lpid;
      }
    }
    // 通知父组件权限审批状态变化（用于移动端全局浮层）。模型身份可能晚于
    // permission 对象到达（初始 in-progress / pin hydrate），因此身份变化也要重发。
    const pendingPermissionModelName = this.state.pendingPermission
      ? this._resolveDisplayedModelName()
      : null;
    if ((prevState.pendingPermission !== this.state.pendingPermission
        || pendingPermissionModelName !== this._lastPendingPermissionModelName)
        && this.props.onPendingPermission) {
      if (this.state.pendingPermission) {
        this.props.onPendingPermission({
          permission: this.state.pendingPermission,
          modelName: pendingPermissionModelName,
          handlers: {
            allow: this.handlePermissionAllow,
            allowSession: this.props.sdkMode ? this.handlePermissionAllowSession : null,
            deny: this.handlePermissionDeny,
          },
        });
      } else {
        this.props.onPendingPermission(null);
      }
      this._lastPendingPermissionModelName = pendingPermissionModelName;
    }
    if (prevState.pendingPlanApproval !== this.state.pendingPlanApproval && this.props.onPendingPlanApproval) {
      if (this.state.pendingPlanApproval) {
        this.props.onPendingPlanApproval({
          plan: this.state.pendingPlanApproval,
          handlers: { approve: this.handlePlanApprove, reject: this.handlePlanReject },
        });
        // SDK plan approval lives in an inline card, not the global ApprovalModal, so
        // ApprovalModal's sound effect never fires for this path. Hook the voice pack
        // here directly( — SDK plan was silent before this).
        try {
          const vp = this.props.preferences?.approvalModal?.voicePack;
          if (vp && vp.enabled && vp.events && vp.events.planApproval) {
            playVoiceEvent('planApproval', vp, { dedupeKey: `planApproval:${this.state.pendingPlanApproval.id}` });
          }
        } catch { /* never throw from componentDidUpdate */ }
      } else {
        this.props.onPendingPlanApproval(null);
      }
    }
    if (prevState.pendingAsk !== this.state.pendingAsk
      || (prevState.askMetaMap !== this.state.askMetaMap && this.state.pendingAsk)) {
      if (this.props.onPendingAsk) {
        if (this.state.pendingAsk) {
          this.props.onPendingAsk({
            ask: this.state.pendingAsk,
            askAutoAnswerAt: this.state.askMetaMap?.[this.state.pendingAsk.id]?.autoAnswerAt ?? null,
            askAutoCancelled: this.state.askMetaMap?.[this.state.pendingAsk.id]?.autoCancelled === true,
            handlers: { submit: this.handleAskQuestionSubmit, cancel: this.handleAskCancel, cancelAutoHosting: this.handleAskAutoCancel },
          });
        } else {
          this.props.onPendingAsk(null);
        }
      }
      // ask transition 时显式通知 main 清聚合状态。覆盖两种迁移：
      //  (a) prev 有 → 当前 null（resolve / unmount / WS 断连 兜底）
      //  (b) prev 有 → 当前也有但 id 变了（head swap，promote 队列下一个 ask 上头时旧 id 必须先释放）
      // 正常 resolve 路径 server 已 process.send 过 (a)，(b) 是新增的多并发场景下 Electron pendingByTab
      // Map<id> 同步必需，否则 main 进程 dock badge / flashFrame 仍认为旧 ask 在挂着。
      try {
        if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved
            && prevState.pendingAsk
            && (this.state.pendingAsk == null
                || this.state.pendingAsk.id !== prevState.pendingAsk.id)) {
          window.tabBridge.notifyAskResolved({
            id: prevState.pendingAsk.id,
            tabId: this.props.ownTabId ?? null,
          });
        }
      } catch {}
    }
    // PTY plan transitions — bubble up so the global modal can render, AND notify the Electron main
    // process via tabBridge so it can flashFrame / setBadgeCount / fire OS Notification (parallel to
    // the server.js -> tab-worker process.send route used for ask).
    if (prevState.pendingPtyPlan !== this.state.pendingPtyPlan) {
      if (this.props.onPendingPtyPlan) {
        if (this.state.pendingPtyPlan) {
          this.props.onPendingPtyPlan({
            ptyPlan: this.state.pendingPtyPlan,
            handlers: {
              approve: this.handlePromptOptionClick,
              feedbackSubmit: this.handlePlanFeedbackSubmit,
            },
          });
        } else {
          this.props.onPendingPtyPlan(null);
        }
      }
      try {
        if (typeof window !== 'undefined' && window.tabBridge) {
          if (this.state.pendingPtyPlan) {
            window.tabBridge.notifyPtyPlanPending?.({
              id: this.state.pendingPtyPlan.id,
              payload: { projectName: this.props.projectName || '' },
              tabId: this.props.ownTabId ?? null,
            });
          } else if (prevState.pendingPtyPlan) {
            window.tabBridge.notifyPtyPlanResolved?.({
              id: prevState.pendingPtyPlan.id,
              tabId: this.props.ownTabId ?? null,
            });
          }
        }
      } catch {}
    }
    // 「Plan 自动审批」倒计时生命周期：新 plan 出现（id 变化）→ 启动倒计时；plan 消失/开关关闭 → 清理。
    // 守卫 planChanged||enableChanged 保证每次 CDU 只在相关变化时才介入，开销可忽略。
    {
      const curPlanId = this.state.pendingPtyPlan?.id ?? null;
      const prevPlanId = prevState.pendingPtyPlan?.id ?? null;
      const planChanged = prevPlanId !== curPlanId;
      const enableChanged = prevProps.planAutoApproveSeconds !== this.props.planAutoApproveSeconds;
      // plan 切换时清掉旧 id 的取消记录，避免 _planAutoCancelled 无界增长（同 _resolvedPlanIds 的清理思路）。
      if (planChanged && prevPlanId) this._planAutoCancelled.delete(prevPlanId);
      if (planChanged || enableChanged) {
        if (!curPlanId || !this.props.planAutoApproveSeconds) {
          this._clearPlanAutoApprove();
        } else if (planChanged) {
          this._clearPlanAutoApprove();
          this._startPlanAutoApprove(curPlanId);
        } else if (enableChanged && !this._planAutoTimer) {
          // 用户在 plan 已 pending 时把开关打开 → 补启动倒计时。
          this._startPlanAutoApprove(curPlanId);
        }
      }
    }
    // 同样：Live streaming overlay 变化时也要重新吸底（丝滑缓动，避免每个 chunk 画面硬跳）。
    // pin 锁在更早会话时（sessionUpperBoundTs != null），streaming 来自未展示的更新会话，不应抢滚动。
    if (prevProps.streamingLatest !== this.props.streamingLatest && this.state.stickyBottom
        && !this.props.isLocalLog && this.props.sessionUpperBoundTs == null) {
      const el = useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
      if (el) this._stickyController.startSmoothFollow(el);
    }
    if (prevState.sdkErrors !== this.state.sdkErrors && this.state.sdkErrors.length > 0 && this.state.stickyBottom) {
      const el = useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
      if (el) this._stickyController.startSmoothFollow(el);
    }
    // 真实停止落地或其他客户端开启新一轮时，清除乐观停止标志和兜底定时器。
    if (!!prevProps.isStreaming !== !!this.props.isStreaming && this.state.stopOptimistic) {
      this._clearStopOptimistic();
    }
    // Handle files dropped onto the app — add to pendingImages, send at submit time
    if (this.props.pendingUploadPaths && this.props.pendingUploadPaths.length > 0
      && this.props.pendingUploadPaths !== prevProps.pendingUploadPaths) {
      for (const p of this.props.pendingUploadPaths) {
        const raw = p.replace(/^"|"$/g, '');
        this._addPendingImage(raw, 'drop');
      }
      if (this.props.onUploadPathsConsumed) this.props.onUploadPathsConsumed();
    }
    // 拖拽上传在途占位:AppBase 在 _onDrop 里维护 uploadingDrop([{id,name,url}]),与 pendingUploadPaths
    // 同款 prop-diff 调谐进本端 uploadingItems(按 id 增删,移除时撤销 objectURL)。
    if (this.props.uploadingDrop !== prevProps.uploadingDrop) {
      const cur = this.props.uploadingDrop || [];
      const prevDrop = prevProps.uploadingDrop || [];
      const curIds = new Set(cur.map(d => d.id));
      for (const d of cur) {
        if (!this.state.uploadingItems.some(u => u.id === d.id)) {
          this._applyUploading({ type: 'add', item: { id: d.id, name: d.name, previewUrl: d.url } });
        }
      }
      for (const d of prevDrop) {
        if (!curIds.has(d.id)) this._applyUploading({ type: 'remove', id: d.id });
      }
    }
    // 缓发 drain:在途上传清零(且确为「从有到无」的下降沿)→ 自动重跑 handleInputSend(此时 pendingImages 已含路径)。
    // 超时已先把 _sendDeferred 置 false,故超时后才 resolve 不会触发偷偷重发。
    if (this._sendDeferred
      && this.state.uploadingItems.length === 0
      && prevState.uploadingItems.length > 0) {
      this._sendDeferred = false;
      clearTimeout(this._sendDeferTimer);
      this.setState({ sendDeferred: false }, () => {
        if (this._unmounted) return;
        this.handleInputSend();
      });
    }
    if (prevProps.mainAgentSessions !== this.props.mainAgentSessions) {
      // sessions 引用变化 → 仅在 session 对象真正变化时重置增量状态
      // Plan 1 的 push 模式下，外层数组是浅拷贝（新引用），但 session 对象不变 → 保留增量状态
      if (this.props.mainAgentSessions !== this._prevSessions) {
        const prev = this._prevSessions || [];
        const next = this.props.mainAgentSessions || [];
        const sessionsActuallyChanged = prev.length !== next.length ||
          prev.some((s, i) => s !== next[i]);
        if (sessionsActuallyChanged) {
          this._incToolState = null;
          this._incToolProcessedCount = 0;
          this._incToolSessionIdx = -1;
          this._reqScanCache = createRequestScanCache();
          this._sessionItemCache = [];
          this._toolFileMonitor.resetCursors();
          // 会话/工作区切换：清除乐观停止标志，避免陈旧 true 泄漏到新会话
          if (this.state.stopOptimistic) this._clearStopOptimistic();
        }
        this._prevSessions = this.props.mainAgentSessions;
      }
      // Request scanning is invalidated inside buildAllItems by object identity;
      // keeping the cache here allows append-only updates to remain per-session.
      // 会话/工作区切换：复位「加载更早」展开量，新会话从最近窗口开始（移动端+桌面端一致）
      // Codex rebuilds a cumulative session when loading older input, so its
      // first-message id changes. Cache the canonical tail's values instead;
      // an in-place live append in the same commit must not use the prepend skip.
      const tail = getLatestSessionByActivity(this.props.mainAgentSessions || []);
      const nextTail = [tail?.sessionKey || tail?.conversationId || tail?.sessionId, getSessionActivityTs(tail), tail?._lastV2Seq];
      const tailUnchanged = nextTail[0] != null && nextTail[1] != null && this._prevShardTail
        && nextTail.every((value, index) => value === this._prevShardTail[index]);
      const shardPrepended = (this.props.shardPrependCount || 0) > (prevProps.shardPrependCount || 0) && tailUnchanged;
      this._prevShardTail = nextTail;
      if (!shardPrepended) this._mobileExtraItems = 0;
      this.startRender();
      // A workspace draft belongs to the composer, not the replayed transcript.
      // Sending or removing an attachment clears it explicitly.
      if (!shardPrepended && !this._draftKey) this._clearPendingImages();
      this._updateSuggestion();
      this._toolFileMonitor.check();
    } else if (prevProps.requests !== this.props.requests) {
      // requests changed without a session-object change. buildAllItems uses
      // needsFullReqRescan for insert/replacement and otherwise scans only the
      // appended tail, preserving per-session model cache revisions.
      this.startRender();
      // subAgent / teammate 的 tool_result 只走 requests 路径（不进 mainAgentSessions），
      // 必须在这里也调一次刷新检查，否则它们的文件修改完全感知不到
      this._toolFileMonitor.check();
    } else if (prevProps.userProfile !== this.props.userProfile
            || prevProps.collapseToolResults !== this.props.collapseToolResults
            || prevProps.expandThinking !== this.props.expandThinking
            || prevProps.showFullToolContent !== this.props.showFullToolContent
            || prevProps.minimalChat !== this.props.minimalChat
            || prevProps.showThinkingSummaries !== this.props.showThinkingSummaries
            || prevProps.onlyCurrentSession !== this.props.onlyCurrentSession
            || prevProps.sessionUpperBoundTs !== this.props.sessionUpperBoundTs) {
      // 这些显示开关只改 buildAllItems 的输出，不改 mainAgentSessions/requests 引用，故上面两条增量
      // 分支不会触发。allItems 缓存在 state（render 读 state.allItems），必须在此显式重建，否则切换开关
      // 后 SCU 虽放行 re-render，画面仍是旧 allItems（[对话] 与派生它的 [用户 Prompt 导航] 都不刷新）。
      const rawItems = this.buildAllItems();
      const allItems = this._applyMobileSlice(rawItems);
      this.setState({ allItems, visibleCount: allItems.length });
    }
    // A page refresh loads the historical baseline asynchronously. The same
    // completion also advances the local session pin, so React may coalesce or
    // closely sequence two parent commits. The identity-based branches above
    // normally rebuild immediately; this one-shot next-frame reconciliation
    // guarantees that the settled hydrated sessions render even when an empty
    // mount render or the pin commit otherwise wins the race. Live updates do
    // not toggle fileLoading and therefore do not pay this extra rebuild.
    if (didFinishConversationHydration(
      prevProps.fileLoading,
      this.props.fileLoading,
      this.props.mainAgentSessions,
    )) {
      if (this._historyHydrationRafId) cancelAnimationFrame(this._historyHydrationRafId);
      this._historyHydrationRafId = requestAnimationFrame(() => {
        this._historyHydrationRafId = null;
        if (!this._unmounted) this.startRender();
      });
    }
    // localAskAnswers 变化时重建消息，使交互表单切换到已回答的静态视图
    if (prevState.localAskAnswers !== this.state.localAskAnswers &&
        prevProps.mainAgentSessions === this.props.mainAgentSessions &&
        prevProps.requests === this.props.requests) {
      this.startRender();
    }
    // scrollToTimestamp 变化时（如从 raw 模式切回 chat），重建 items 并滚动定位
    if (!prevProps.scrollToTimestamp && this.props.scrollToTimestamp) {
      if (this._stickyController.navigationTarget) this._stickyController.resetUserScrollState();
      // Include a requested older bubble before applying the render window.
      const rawItems = this.buildAllItems();
      const targetIdx = this._scrollTargetIdx;
      if (targetIdx != null) {
        if (this.props.isLocalLog) {
          this._mobileExtraItems = Math.max(this._mobileExtraItems, rawItems.length - targetIdx - ITEM_LIMIT);
        } else {
          const fold = this._ensureFoldAnchor(rawItems);
          fold.offset = Math.min(fold.offset, targetIdx);
        }
      }
      const allItems = this._applyMobileSlice(rawItems);
      this.setState({ allItems, visibleCount: allItems.length }, () => this.scrollToBottom());
    }
    // mobileChatVisible: scroll to bottom when becoming visible
    if (isMobile && this.props.mobileChatVisible && !prevProps.mobileChatVisible) {
      // 显式动作（面板切显示）：清除用户滚动窗口，贴底不被残留窗口抑制
      this._stickyController.resetUserScrollState();
      requestAnimationFrame(() => {
        if (this.virtuosoRef.current) {
          this.virtuosoRef.current.scrollToIndex({ index: 'LAST' });
        } else {
          const el = this.containerRef.current;
          if (el) this._stickyController.writeUnderLock(el, el.scrollHeight);
        }
      });
    }
    // 不再在此建立 ws — Provider 通过 props.open 派生(cliMode || terminalVisible)集中管理
    if (!useVirtuoso) this._stickyController.bind(this.containerRef.current);
    this._maybeScheduleLocalLogAutoFill();
  }

  // ── Slow-upstream toast helpers (review P2-1) ───────────────────────────
  // The toast shows the OLDEST pending wait. duration:90 is a bounded fallback
  // so a lost sdk-slow-upstream-resolved frame can never pin it forever (P1-1);
  // the tick re-opens it with fresh elapsed time (re-open resets duration).
  _renderSlowUpstreamToast() {
    if (this._slowUpstreamPending.size === 0) return;
    let oldest = Infinity;
    for (const { startedAt } of this._slowUpstreamPending.values()) oldest = Math.min(oldest, startedAt);
    const seconds = Math.max(0, Math.round((Date.now() - oldest) / 1000));
    try {
      message.open({
        key: 'sdk-slow-upstream',
        type: 'info',
        content: t('ui.sdkSlowUpstream', { seconds }),
        duration: 90,
      });
    } catch {}
  }

  _armSlowUpstreamTick() {
    if (this._slowUpstreamTickTimer) return;
    this._slowUpstreamTickTimer = setInterval(() => {
      if (this._slowUpstreamPending.size === 0) { this._stopSlowUpstreamTick(); return; }
      this._renderSlowUpstreamToast();
    }, 5000);
  }

  _stopSlowUpstreamTick() {
    if (this._slowUpstreamTickTimer) { clearInterval(this._slowUpstreamTickTimer); this._slowUpstreamTickTimer = null; }
  }

  // Single teardown for the slow-upstream toast (review P1-1): stop the tick,
  // clear pending requestIds, and destroy the toast. Called on every
  // project/instance transition AND on unmount, so a lost resolved frame can
  // never leave a toast (or a tick that revives it) behind.
  _clearSlowUpstreamToast() {
    this._stopSlowUpstreamTick();
    this._slowUpstreamPending.clear();
    try { message.destroy('sdk-slow-upstream'); } catch {}
  }

  componentWillUnmount() {
    if (this._draftKey) {
      window.removeEventListener('pagehide', this._saveDraft);
      this._saveDraft();
      parkUploads(this._draftKey, this.state.uploadingItems);
    }
    clearTimeout(this._queueEditTimer);
    this._unbindSelectionQuoteListeners();
    this._clearOptimisticQueueSweepTimer();
    this._clearSlowUpstreamToast();
    if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
    this._unmounted = true;
    this._slashSkillsSeq++;
    if (this._mdProbeObserver) { this._mdProbeObserver.disconnect(); this._mdProbeObserver = null; }
    this._mdProbeObservedEl = null;
    if (this._mdProbeRaf) { cancelAnimationFrame(this._mdProbeRaf); this._mdProbeRaf = 0; }
    this._failPendingSequentialInputs(false);
    this._splitDrag.dispose();
    if (this._planAutoTimer) { clearInterval(this._planAutoTimer); this._planAutoTimer = null; }
    // 缓发超时 timer + 残留上传占位的 objectURL 清扫(卸载中 drain/超时回调已各自 _unmounted 守卫)。
    clearTimeout(this._sendDeferTimer);
    for (const u of (this.state.uploadingItems || [])) { if (u.previewUrl) { try { URL.revokeObjectURL(u.previewUrl); } catch {} } }
    // 清理全局审批/通知 — 切 session/关 tab 时让 modal 同步消失，main 进程 badge 归零
    if (this.props.onPendingPermission) this.props.onPendingPermission(null);
    if (this.props.onPendingPlanApproval) this.props.onPendingPlanApproval(null);
    if (this.props.onPendingAsk) this.props.onPendingAsk(null);
    if (this.props.onPendingPtyPlan) this.props.onPendingPtyPlan(null);
    try {
      if (this.state.pendingPtyPlan && typeof window !== 'undefined' && window.tabBridge?.notifyPtyPlanResolved) {
        window.tabBridge.notifyPtyPlanResolved({
          id: this.state.pendingPtyPlan.id,
          tabId: this.props.ownTabId ?? null,
        });
      }
      if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved) {
        const tabId = this.props.ownTabId ?? null;
        if (this.state.pendingAsk) {
          try { window.tabBridge.notifyAskResolved({ id: this.state.pendingAsk.id, tabId }); } catch {}
        }
        // Drain queued asks too — Electron main keeps pendingByTab[tabId].ask as Map<id>,
        // so each must be removed individually or the badge / dock count goes stale.
        // Per-item try-catch：单条 IPC throw 不中断后续清理。
        for (const q of (this.state.askQueue || [])) {
          try { window.tabBridge.notifyAskResolved({ id: q.id, tabId }); } catch {}
        }
      }
    } catch {}
    if (this._queueTimer) clearTimeout(this._queueTimer);
    if (this._autoFillRafId) { cancelAnimationFrame(this._autoFillRafId); this._autoFillRafId = null; }
    this._cancelFoldExpansion();
    if (this._historyHydrationRafId) { cancelAnimationFrame(this._historyHydrationRafId); this._historyHydrationRafId = null; }
    this._ptyPrompt.dispose();
    this._toolFileMonitor.dispose();
    if (this._wsReconnectTimer) clearTimeout(this._wsReconnectTimer);
    if (this._planFeedbackTimer) clearTimeout(this._planFeedbackTimer);
    if (this._stopOptimisticTimer) clearTimeout(this._stopOptimisticTimer);
    // ask 流计时器 / _pendingHookAnswers / _pendingCancelIds 的清理收口到控制器 dispose()
    this._askFlow.dispose();
    // ask-cancel ack 协议清理：_pendingFlushQueue 留在 ChatView（生产者 handleInputSend），
    // clearTimeout 所有 in-flight 500ms 兜底 timer，否则 unmount 后还会 fire → 被新 session 收到
    if (this._pendingFlushQueue) {
      for (const entry of this._pendingFlushQueue) clearTimeout(entry.tid);
      this._pendingFlushQueue.length = 0;
    }
    this._scrollHighlight.dispose();
    // 流式吸底统一清理：dispose 内会卸 RO + scroll listener + document touch + cancel 全部 rAF
    if (this._stickyController) this._stickyController.dispose();
    if (this._inputStackRO) { this._inputStackRO.disconnect(); this._inputStackRO = null; }
    document.documentElement.style.removeProperty('--input-stack-height');
    if (this._chatScrollbarRO) { this._chatScrollbarRO.disconnect(); this._chatScrollbarRO = null; }
    this._chatScrollbarROEl = null;
    document.documentElement.style.removeProperty('--chat-scrollbar-width');
    if (this._unsubWsHandler) { try { this._unsubWsHandler(); } catch {} this._unsubWsHandler = null; }
    if (this._unsubWsState) { try { this._unsubWsState(); } catch {} this._unsubWsState = null; }
  }

  startRender() {
    if (this._queueTimer) clearTimeout(this._queueTimer);

    const rawItems = this.buildAllItems();
    const allItems = this._applyMobileSlice(rawItems);
    this._prevItemsLen = allItems.length;

    this.setState({ allItems, visibleCount: allItems.length, loading: false },
      () => {
        // (a) 跳转语义优先（scrollToTimestamp / _scrollTargetIdx）
        if (this._scrollTargetIdx != null || this.props.scrollToTimestamp) {
          this.scrollToBottom();
          return;
        }
        // (b) sticky 时同步写到底（避免 React 18 batched commit 后一帧"先看顶后瞬移"）
        // 先 refreshFollowTarget 复用一次 forced layout，writeUnderLock 直接用缓存值（修补 1）
        // 用户滚动窗口内不硬贴底（用户意志优先，停手终判会补追）
        if (this.state.stickyBottom && !this._stickyController.isUserScrolling()) {
          const el = useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
          if (el) {
            this._stickyController.refreshFollowTarget(el);
            this._stickyController.writeUnderLock(el, el.scrollHeight);
          }
        }
      });
  }

  queueNext(current, total) {
    if (current >= total) return;
    this._queueTimer = setTimeout(() => {
      this.setState({ visibleCount: current + 1 }, () => {
        this.scrollToBottom();
        this.queueNext(current + 1, total);
      });
    }, randomInterval());
  }

  _isNearBottom() {
    const el = this.containerRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 30;
  }

  // 保留方法名（queueNext L759 仍在调）；常规吸底与跳转分流，常规吸底走 controller.writeUnderLock
  scrollToBottom() {
    // 单点守卫：用户滚动窗口内常规吸底分支全部停摆（含 Virtuoso scrollToIndex 兜底），
    // 跳转分支（scrollToTimestamp）不受影响
    const shouldStick = this.state.stickyBottom && !this._stickyController.isUserScrolling();
    // scrollToTimestamp 的目标不在当前渲染集合内（典型：被「仅展示当前会话」隐藏到更早 session —
    // tsItemMap 不含该 ts → _scrollTargetIdx 为 null、目标 ref 也未绑定）：下面两个平台跳转分支都不会
    // 命中，父层 chatScrollToTs 便永远清不掉，后续对任意 ts 的跳转全部失效。这里兜底清除该请求
    // （不跳转，继续按常规吸底渲染当前会话）。
    if (this.props.scrollToTimestamp && this._scrollTargetIdx == null && !this._scrollTargetRef.current) {
      if (this.props.onScrollTsDone) this.props.onScrollTsDone();
    }
    // 移动端 Virtuoso：跳转分支
    if (useVirtuoso && this.virtuosoRef.current) {
      if (this._scrollTargetIdx != null) {
        this.virtuosoRef.current.scrollToIndex({ index: this._scrollTargetIdx, align: 'center' });
        const targetTs = this.props.scrollToTimestamp;
        this._scrollTargetRef = React.createRef();
        if (targetTs) {
          this.setState({ highlightTs: targetTs, highlightFading: false, highlightVisibleIdx: -1 });
          this._scrollHighlight.bind();
        }
        if (this.props.onScrollTsDone) this.props.onScrollTsDone();
        return;
      }
      if (shouldStick) {
        const scroller = this._virtuosoScrollerEl;
        if (scroller) {
          this._stickyController.writeUnderLock(scroller, scroller.scrollHeight);
        } else {
          this.virtuosoRef.current.scrollToIndex({ index: 'LAST', behavior: 'auto' });
        }
      }
      return;
    }
    // 桌面端/iPad/iPhone：scrollToTimestamp 跳转分支
    if (this._scrollTargetRef.current && this.props.scrollToTimestamp) {
      const targetEl = this._scrollTargetRef.current;
      const container = this.containerRef.current;
      if (container && targetEl.offsetHeight > container.clientHeight) {
        targetEl.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else {
        targetEl.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      const targetTs = this.props.scrollToTimestamp;
      this._scrollTargetRef = React.createRef();
      if (targetTs) {
        this.setState({ highlightTs: targetTs, highlightFading: false, highlightVisibleIdx: -1 });
        this._scrollHighlight.bind();
      }
      if (this.props.onScrollTsDone) this.props.onScrollTsDone();
      return;
    }
    // 常规吸底：走 controller writeUnderLock（lock 引用计数 + 防 onScroll 翻 sticky）
    if (shouldStick) {
      const el = this.containerRef.current;
      if (el) this._stickyController.writeUnderLock(el, el.scrollHeight);
    }
  }

  // 流式吸底状态机已收敛进 src/utils/stickyBottomController.js（StickyBottomController 实例）：
  //   - bind/unbind/dispose、scroll/RO 监听、引用计数 lock、双 rAF 缓动、用户滚动意图暂停窗口、决策去重
  //   - notifyAtBottom（Virtuoso 接管）、suppressOnce（handleLoadMore 用）、writeUnderLock（唯一写入）
  // 本类仅持 controller 实例（this._stickyController），所有 scrollTop 写入走 controller.writeUnderLock。

  // 稳定引用:传给被 AppHeader.renderTokenStats 缓存的 <ToolsHelp closeParent>,
  // 避免每次渲染新建闭包导致缓存子树持有过期引用(memo key 不含 closeParent)。
  _closeTokenStatsPopover = () => this.setState({ tokenStatsPopoverOpen: false });

  handleStickToBottom = () => {
    if (this._foldExpansion?.afterReveal) this._cancelFoldExpansion();
    // 显式动作清除用户滚动窗口：在 setState 之前同步调，让 userScrolling:false 与
    // stickyBottom:true 同一 React 批次 commit，followOutput 不出现中间帧
    this._stickyController.resetUserScrollState();
    this.setState({ stickyBottom: true }, () => {
      if (useVirtuoso && this.virtuosoRef.current) {
        this.virtuosoRef.current.scrollToIndex({ index: 'LAST', behavior: 'smooth' });
      } else {
        const el = this.containerRef.current;
        if (el) this._stickyController.writeUnderLock(el, el.scrollHeight);
      }
    });
  };

  _addPendingImage = (path, source, isDir = false) => {
    if (!isSafeAttachmentPath(path)) return;
    this.setState(prev => {
      if (prev.pendingImages.length >= 20) return null; // cap
      if (prev.pendingImages.some(img => img.path === path)) return null; // dedup
      return { pendingImages: [...prev.pendingImages, { path, source, isDir }] };
    });
  };

  _removePendingImage = (index) => {
    this.setState(prev => {
      const img = prev.pendingImages[index];
      if (!img) return null;
      const next = prev.pendingImages.filter((_, i) => i !== index);
      // Notify other clients to remove the same file
      if (img.path && this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
        this._inputWs.send(JSON.stringify({ type: 'image-remove-notify', path: img.path }));
      }
      return { pendingImages: next };
    });
  };

  // ── Selection → quote chips ─────────────────────────────────────────────────
  // A floating "add to chat" button (i18n key ui.chatQuote.addToChat) appears when the user
  // selects text inside a single assistant bubble's markdown. Clicking it pushes the selection
  // into pendingQuotes; the chips ride the composer attachment strip and are sent as a `> `
  // blockquote prefix.
  //
  // The mouse show path is `mouseup` (so the button does not dance mid-drag); touch and
  // keyboard selections never fire a list mouseup, so `selectionchange` (debounced) shows the
  // popup for them once the mouse-drag flag is clear. scroll/resize/pointerdown-outside hide it.

  _bindSelectionQuoteListeners = () => {
    if (this._selQuoteBound) return;
    this._selQuoteBound = true;
    this._onSelChange = () => this._handleSelectionChange();
    this._onSelScroll = (e) => this._handleSelScroll(e);
    this._onSelResize = () => this._hideSelectionPopup();
    // Reset the mouse-drag flag even when the button is released outside the message list.
    this._onSelDocMouseUp = () => { this._selMouseDown = false; };
    // Dismiss the popup when the user presses anywhere outside the floating button (e.g. opening
    // a sidebar file overlay, clicking the header/terminal). The button is portaled to body and
    // marked with data-ccv-selection-quote-btn so we can exclude it. This is pointerdown (not click)
    // because a text selection survives button clicks, so selectionchange alone won't dismiss.
    this._onSelDocPointerDown = (e) => {
      if (!this.state.selectionPopup) return;
      const t0 = e && e.target;
      if (t0 && t0 instanceof Element && t0.closest('[data-ccv-selection-quote-btn]')) return;
      this._hideSelectionPopup();
    };
    document.addEventListener('selectionchange', this._onSelChange);
    // capture phase so the inner Virtuoso / .container scroller's scroll reaches us.
    document.addEventListener('scroll', this._onSelScroll, true);
    document.addEventListener('mouseup', this._onSelDocMouseUp);
    document.addEventListener('pointerdown', this._onSelDocPointerDown, true);
    window.addEventListener('resize', this._onSelResize);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', this._onSelResize);
  };

  _unbindSelectionQuoteListeners = () => {
    if (!this._selQuoteBound) return;
    this._selQuoteBound = false;
    document.removeEventListener('selectionchange', this._onSelChange);
    document.removeEventListener('scroll', this._onSelScroll, true);
    document.removeEventListener('mouseup', this._onSelDocMouseUp);
    document.removeEventListener('pointerdown', this._onSelDocPointerDown, true);
    window.removeEventListener('resize', this._onSelResize);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', this._onSelResize);
    if (this._selQuoteRaf) { cancelAnimationFrame(this._selQuoteRaf); this._selQuoteRaf = 0; }
  };

  // selectionchange: keep an already-shown popup in sync (hide when the selection becomes
  // invalid), AND surface the popup for non-mouse selections (touch long-press + selection
  // handles, keyboard Shift+arrow) which never fire a list `mouseup`. The mouse path stays on
  // mouseup so a mid-drag selection doesn't make the button dance; this debounce (rAF + a
  // trailing validity re-check) only *shows* when no popup is up yet.
  _handleSelectionChange = () => {
    if (this._selQuoteRaf) cancelAnimationFrame(this._selQuoteRaf);
    this._selQuoteRaf = requestAnimationFrame(() => {
      this._selQuoteRaf = 0;
      if (this._unmounted) return;
      if (this.state.selectionPopup) {
        // Already shown: track the live selection (touch-handle drags / Shift+arrow change it
        // without any list mouseup). The rAF debounce absorbs per-move jitter.
        this._syncQuotePopup();
        return;
      }
      // Not shown: surface for keyboard/touch selections. Skip while a mouse drag is in
      // progress (mousedown tracked via _selMouseDown) so desktop drag stays on mouseup.
      if (this._selMouseDown) return;
      this._syncQuotePopup();
    });
  };

  // Single show/sync path: validate the selection against a single assistant bubble's markdown,
  // then write the ref-held text + popup position. Returns true when the popup is showing.
  // The click handler reads the ref-held text (not the live selection, which collapses on click),
  // so `_selQuoteText` always tracks the selection that the popup currently points at.
  _syncQuotePopup = () => {
    const sel = window.getSelection();
    if (selectionInSingleAssistantQuoteRegion(sel)) {
      const text = sel.toString();
      const pos = selectionPopupPosition(sel);
      if (text.trim() && pos) {
        this._selQuoteText = text;
        // Skip the setState when nothing moved, so a steady selection doesn't re-render ChatView.
        const cur = this.state.selectionPopup;
        if (!cur || cur.left !== pos.left || cur.top !== pos.top || cur.above !== pos.above || text !== this._selQuoteTextPrev) {
          this._selQuoteTextPrev = text;
          this.setState({ selectionPopup: { left: pos.left, top: pos.top, above: pos.above } });
        }
        return true;
      }
    }
    this._hideSelectionPopup();
    return false;
  };

  // The capture-phase scroll listener hears EVERY document scroll, including the xterm
  // viewport (terminal streaming) and unrelated panels. Only a scroll inside the chat message
  // list invalidates the selection's viewport rect, so ignore anything outside it — otherwise
  // the popup dies within a frame whenever the terminal or live answer is streaming.
  _handleSelScroll = (e) => {
    if (!this.state.selectionPopup) return;
    const wrap = this._mdProbeWrapRef && this._mdProbeWrapRef.current;
    const target = e && e.target;
    if (wrap && target && target instanceof Node && wrap.contains(target)) this._hideSelectionPopup();
  };

  _onMessageListMouseDown = () => {
    // Mark a mouse-driven selection drag; the selectionchange show path stays quiet until
    // mouseup so the button does not dance mid-drag. Reset on the next mouseup anywhere.
    this._selMouseDown = true;
  };

  _onMessageListMouseUp = () => {
    this._selMouseDown = false;
    this._syncQuotePopup();
  };

  _hideSelectionPopup = () => {
    if (this.state.selectionPopup) this.setState({ selectionPopup: null });
  };

  // Floating button click. The button uses onMouseDown preventDefault so the selection (and
  // this popup) survive until the click fires; we read the ref-held text, not the live
  // selection, which may already be collapsing.
  _handleAddQuoteFromPopup = () => {
    const text = this._selQuoteText;
    this._hideSelectionPopup();
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    if (text && text.trim()) this._addPendingQuote(text);
  };

  _addPendingQuote = (text) => {
    // Cap/truncate a single quote so selecting an entire long answer cannot produce a huge
    // bracketed paste / oversized optimistic bubble. No user feedback on cap/dedup, mirroring
    // pendingImages.
    const trimmed = truncateQuote(text);
    if (!trimmed) return;
    this.setState(prev => {
      if (prev.pendingQuotes.length >= 20) return null; // cap, mirrors pendingImages
      if (prev.pendingQuotes.some(q => q.text === trimmed)) return null; // dedup
      return { pendingQuotes: [...prev.pendingQuotes, { text: trimmed }] };
    });
  };

  _removePendingQuote = (index) => {
    this.setState(prev => ({ pendingQuotes: prev.pendingQuotes.filter((_, i) => i !== index) }));
  };

  _clearPendingQuotes = () => {
    if (this.state.pendingQuotes.length > 0) {
      this.setState({ pendingQuotes: [] });
    }
  };



  _clearPendingImages = () => {
    if (this.state.pendingImages.length > 0) {
      this.setState({ pendingImages: [] });
    }
  };

  // ===== 上传在途占位 + 缓发(defer) =====
  // 上传一开始(ChatInputBar 粘贴/选图、AppBase 拖拽)就登记占位,resolve/reject 时撤销;
  // 撤销 objectURL 的副作用由本方法执行(reduceUploading 只计算需 revoke 的 url 列表)。
  _applyUploading = (action) => {
    this.setState(prev => {
      const { next, revoke } = reduceUploading(prev.uploadingItems, action);
      if (next === prev.uploadingItems) return null;
      for (const url of revoke) { try { URL.revokeObjectURL(url); } catch {} }
      return { uploadingItems: next };
    });
  };

  // ChatInputBar 上传开始/结束回调(选图 + 粘贴)。onUploadEnd 的 path 仅用于配对结束,
  // 真正落 pendingImages 仍走既有 onUploadPath→handleUploadPath(保持广播 image-upload-notify)。
  handleUploadStart = (id, name, previewUrl) => this._applyUploading({ type: 'add', item: { id, name, previewUrl } });
  handleUploadEnd = (id, path) => {
    if (this._unmounted) return finishParkedUpload(id, path, 'chat');
    this._applyUploading({ type: 'remove', id });
  };

  // 缓发:有上传在途时被调用。幂等(挡双 Enter / IME 合成结束双触发);10s 超时兜底只提示、不发纯文字。
  _deferSend = () => {
    if (this._sendDeferred) return;
    this._sendDeferred = true;
    this.setState({ sendDeferred: true });
    clearTimeout(this._sendDeferTimer);
    this._sendDeferTimer = setTimeout(() => {
      if (this._unmounted || !this._sendDeferred) return;
      this._sendDeferred = false;
      this.setState({ sendDeferred: false });
      message.error(t('ui.chatInput.uploadTimeout'));
    }, UPLOAD_DEFER_TIMEOUT_MS);
  };

  _clearDeferSend = () => {
    if (!this._sendDeferred && !this.state.sendDeferred) return;
    this._sendDeferred = false;
    clearTimeout(this._sendDeferTimer);
    this.setState({ sendDeferred: false });
  };

  // logfile 只读模式（非虚拟化平台：桌面/iOS/iPad）自动渐进扩窗——替代手工点击「加载更多」。
  // 每个 rAF 帧执行一步 handleLoadMore（帧间让出主线程给绘制/输入，避免单次全量挂 DOM 的长任务卡死，
  // 见 DESKTOP_ITEM_LIMIT 注释），沿用其滚动补偿保持视口稳定；componentDidUpdate 接力续步直到全量渲染完成。
  _maybeScheduleLocalLogAutoFill() {
    if (!this.props.isLocalLog || useVirtuoso) return;
    if (this._mobileSliceOffset <= 0 || this._autoFillRafId || this._unmounted) return;
    this._autoFillRafId = requestAnimationFrame(() => {
      this._autoFillRafId = null;
      if (this._unmounted || this._mobileSliceOffset <= 0) return;
      this.handleLoadMore();
    });
  }

  _cancelFoldExpansion() {
    if (this._foldExpansion?.frame != null) cancelAnimationFrame(this._foldExpansion.frame);
    this._foldExpansion = null;
  }

  _expandFoldedHistory = (afterReveal = null) => {
    const fold = this._foldState();
    if (fold.offset <= 0) return;
    if (this._foldExpansion?.fold === fold) {
      if (afterReveal) this._foldExpansion.afterReveal = afterReveal;
      return;
    }
    this._cancelFoldExpansion();
    const expansion = { fold, frame: null, afterReveal };
    this._foldExpansion = expansion;
    const ownsView = () => !this._unmounted && this._foldExpansion === expansion
      && !this.props.isLocalLog && this._foldState() === fold;
    const step = () => {
      expansion.frame = null;
      if (!ownsView()) {
        if (this._foldExpansion === expansion) this._foldExpansion = null;
        return;
      }
      fold.offset = useVirtuoso ? 0 : Math.max(0, fold.offset - MOBILE_LOAD_MORE_STEP);
      this.handleLoadMore(() => {
        const current = ownsView();
        if (current && fold.offset > 0) {
          expansion.frame = requestAnimationFrame(step);
        } else if (this._foldExpansion === expansion) {
          this._foldExpansion = null;
          if (current) expansion.afterReveal?.();
        }
      }, ownsView);
    };
    this.forceUpdate();
    if (useVirtuoso) step();
    else expansion.frame = requestAnimationFrame(step);
  };

  handleLoadMore = (onCommit, ownsView) => {
    if (this.props.isLocalLog) this._mobileExtraItems += MOBILE_LOAD_MORE_STEP;
    this._commitHistoryPrepend(this._applyMobileSlice(this.buildAllItems()), onCommit, ownsView);
  };

  _commitHistoryPrepend(allItems, onCommit, ownsView) {
    const added = allItems.length - (this.state.allItems?.length || 0);
    const el = this.containerRef.current;
    const height = el?.scrollHeight;
    const top = el?.scrollTop;
    const highlighted = this._currentVisible?.[this.state.highlightVisibleIdx];
    const target = this._stickyController.navigationTarget;
    this.setState({ allItems, visibleCount: allItems.length }, () => {
      // A newer click, a manual scroll or a different view owns the viewport now.
      if (this._unmounted || (ownsView && !ownsView()) || el !== this.containerRef.current
          || target !== this._stickyController.navigationTarget) return onCommit?.();
      const delta = el ? el.scrollHeight - height : 0;
      const index = findPromptRowIndex(this._currentVisible, target?.row || highlighted);
      if (target && index >= 0 && (delta || added || index !== target.index)) {
        this._scrollToPromptNavItem(index, target.timestamp);
      } else {
        if (highlighted && index !== this.state.highlightVisibleIdx) {
          this.setState({ highlightVisibleIdx: index, ...(index < 0 && { highlightTs: null }) });
        }
        if (useVirtuoso && this.virtuosoRef.current && added > 0) {
          this.virtuosoRef.current.scrollToIndex({ index: added, align: 'start' });
        } else if (delta && el.scrollTop !== top + delta) {
          // Even assigning the current value cancels native smooth scrolling.
          this._stickyController.suppressOnce();
          el.scrollTop = top + delta;
        }
      }
      onCommit?.();
    });
  }

  _getScrollContainer() {
    return useVirtuoso ? this._virtuosoScrollerEl : this.containerRef.current;
  }


  // 派生 per-keyPrefix 的 _mergedAskAnswerMap：cached.askAnswerMap 是原地 mutate 的，引用永远不变；
  // 用 _askDirty + localAsk 引用 + 上一轮 cache 引用做三信号失效判断。
  // localAsk（用户乐观更新缓存）每次提交都换新引用，要并入失效信号，否则用户答题后到 server ack 之间 UI 会闪回 pending。
  // 永远 spread 创建新引用，让下游 ChatMessage SCU 检测到 askAnswerMap 变化（修老 bug：local 空时复用 cached 引用导致 SCU 不命中）。
  _getMergedAskAnswerMap(messages, keyPrefix, localAsk) {
    const cached = getToolResultCache(messages);
    const askMap = cached?.askAnswerMap || EMPTY_MAP;
    const askDirty = cached?._askDirty || 0;
    if (!this._mergedAskAnswerMapByKey) this._mergedAskAnswerMapByKey = {};
    if (!this._prevAskCacheByKey) this._prevAskCacheByKey = {};
    if (!this._prevAskDirtyByKey) this._prevAskDirtyByKey = {};
    if (!this._prevAskLocalByKey) this._prevAskLocalByKey = {};
    if (this._prevAskCacheByKey[keyPrefix] !== askMap
        || this._prevAskDirtyByKey[keyPrefix] !== askDirty
        || this._prevAskLocalByKey[keyPrefix] !== localAsk) {
      const hasLocal = localAsk && Object.keys(localAsk).length > 0;
      this._mergedAskAnswerMapByKey[keyPrefix] = hasLocal
        ? { ...askMap, ...localAsk }
        : { ...askMap };
      this._prevAskCacheByKey[keyPrefix] = askMap;
      this._prevAskDirtyByKey[keyPrefix] = askDirty;
      this._prevAskLocalByKey[keyPrefix] = localAsk;
    }
    return this._mergedAskAnswerMapByKey[keyPrefix];
  }

  // 派生 per-session 的 _mergedPlanApprovalMap：cached.planApprovalMap 是原地 mutate 的，引用永远不变；
  // 用 _planDirty + 上一轮 cache 引用做失效判断，每次内容变化时创建一个新引用 {} 覆盖。
  // keyPrefix 区分 main session（s${si}）vs sub-agent（tm${si}），避免互相覆盖。
  // FULL HIT 路径（_sessionItemCache 命中）和内部 renderSessionMessages 都调用此方法，引用保持一致。
  _getMergedPlanApprovalMap(messages, keyPrefix) {
    const cached = getToolResultCache(messages);
    if (!cached) return EMPTY_MAP;
    const planDirty = cached._planDirty || 0;
    if (!this._mergedPlanApprovalMapByKey) this._mergedPlanApprovalMapByKey = {};
    if (!this._prevPlanCacheByKey) this._prevPlanCacheByKey = {};
    if (!this._prevPlanDirtyByKey) this._prevPlanDirtyByKey = {};
    if (this._prevPlanCacheByKey[keyPrefix] !== cached.planApprovalMap
        || this._prevPlanDirtyByKey[keyPrefix] !== planDirty) {
      this._mergedPlanApprovalMapByKey[keyPrefix] = { ...cached.planApprovalMap };
      this._prevPlanCacheByKey[keyPrefix] = cached.planApprovalMap;
      this._prevPlanDirtyByKey[keyPrefix] = planDirty;
    }
    return this._mergedPlanApprovalMapByKey[keyPrefix];
  }

  // 浏览本地历史日志时为 true；CLI / SDK 实时会话为 false。
  // 用作 ChatMessage 的 isHistoryLog prop，控制时间戳 compact 显示。
  _getIsHistoryLog() {
    return !this.props.cliMode && !this.props.sdkMode;
  }

  _resolveDisplayedModelName() {
    const sessions = this.props.mainAgentSessions || [];
    const anchor = this.props.onlyCurrentSession && this.props.sessionUpperBoundTs != null
      ? sessions[sessions.length - 1]
      : getLatestSessionByActivity(sessions);
    return getDisplayedSessionModelName(sessions, anchor);
  }

  // teammateIdentity: only set by _buildTeammateFallbackItems (teammate session
  // logs). Assistant rows then carry the TEAMMATE's identity (label + portrait
  // via ChatMessage's teammate branch) instead of the model identity — a model
  // logo + model name on those rows reads as the MainAgent speaking in the
  // teammate's own log. animateAvatar:false keeps a long historic transcript
  // from mass-playing draw-ins (the fallback path returns before the
  // avatar-animation post-pass, and raw body.input carry no timestamps).
  renderSessionMessages(messages, keyPrefix, resolveModelInfo, tsToIndex, startIdx = 0, teammateIdentity = null) {
    const { userProfile, collapseToolResults, expandThinking, showFullToolContent, showThinkingSummaries, onViewRequest } = this.props;
    const isHistoryLog = this._getIsHistoryLog();
    // 增量 / WeakMap 缓存
    let cached = getToolResultCache(messages);
    if (cached && messages.length > this._incToolProcessedCount) {
      // WeakMap 命中但 messages 增长了（push 模式增量追加）→ 只处理新增消息的 tool 映射
      appendToolResultMap(cached, messages, this._incToolProcessedCount);
      this._incToolProcessedCount = messages.length;
    }
    if (!cached) {
      const si = parseInt(keyPrefix.slice(1), 10);
      if (this._incToolSessionIdx === si && messages.length >= this._incToolProcessedCount && this._incToolProcessedCount > 0) {
        appendToolResultMap(this._incToolState, messages, this._incToolProcessedCount);
      } else {
        this._incToolState = createEmptyToolState();
        appendToolResultMap(this._incToolState, messages, 0);
        this._incToolSessionIdx = si;
      }
      this._incToolProcessedCount = messages.length;
      cached = this._incToolState;
      setToolResultCache(messages, cached);
    }
    const { toolUseMap, toolResultMap, readContentMap, editSnapshotMap, askAnswerMap, latestPlanContent } = cached;
    // planApprovalMap 派生统一走 _getMergedPlanApprovalMap（per keyPrefix），保证 FULL HIT 路径与 cache miss 路径
    // 拿到同一引用，prop diff 才能正确触发 plan 卡片重渲。
    const planApprovalMap = this._getMergedPlanApprovalMap(messages, keyPrefix);

    const activePlanPrompt = this.props.cliMode
      ? this.state.ptyPromptHistory.slice().reverse().find(p => isPlanApprovalPrompt(p) && p.status === 'active') || null
      : null;
    const activeDangerousPrompt = this.props.cliMode && !(this.state.pendingPermission?.source === 'pty')
      ? this.state.ptyPromptHistory.slice().reverse().find(p => isDangerousOperationPrompt(p) && p.status === 'active') || null
      : null;

    // 合并 localAskAnswers 到历史 askAnswerMap，使提交后立即显示已回答。
    // 派生统一走 _getMergedAskAnswerMap（per keyPrefix），保证 FULL HIT 路径与 cache miss 路径
    // 拿到同一引用，prop diff 才能正确触发 request_user_input 卡片重渲。
    const _localAsk = this.state.localAskAnswers || {};
    const mergedAskAnswerMap = this._getMergedAskAnswerMap(messages, keyPrefix, _localAsk);
    // Pending ask/plan arbitration is centralized in interactionOwnership.js
    // (last-assistant-only rule + owner-index locking so exactly one bubble
    // gets the pending id). MERGED maps by design — see the module header.
    const _pending = computeMessagesPending({ messages, planApprovalMap, askAnswerMap: mergedAskAnswerMap });
    let lastPendingAskId = _pending.lastPendingAskId;
    let lastPendingPlanId = _pending.lastPendingPlanId;
    const lastPendingAskOwnerIdx = _pending.askOwnerIdx;
    const lastPendingPlanOwnerIdx = _pending.planOwnerIdx;

    const renderedMessages = [];

    for (let mi = startIdx; mi < messages.length; mi++) {
      const msg = messages[mi];
      if (msg._sdkFeedback === true || (msg.role === 'user' && typeof msg._sdkRetryOf === 'string')) continue;
      const content = msg.content;
      const ts = msg._timestamp || null;  // carrier ts —— timestamp prop / resolveModelInfo / SubAgent 时间排序用
      // lookupTs：assistant 用 _generatedTs（producer 的 request ts），其他 role 用 _timestamp（即 carrier）。
      // 让 "查看请求" 按钮跳到真正产出该 bubble 内容的 mainAgent request，而不是下一次 carrier。
      const lookupTs = resolveBubbleProducerTs(msg);
      const reqIdx = lookupTs ? tsToIndex[lookupTs] : undefined;
      const hasViewRequest = reqIdx != null && onViewRequest;
      const modelInfo = resolveModelInfo(ts, msg.role, msg);

      if (msg.role === 'context-compaction') {
        const compactionDescriptor = msg._contextCompaction;
        const compactionKey = compactionDescriptor?.sourceKey || msg.content || `marker-${mi}`;
        const conversationRecord = Array.isArray(compactionDescriptor?.prompts)
          ? compactionDescriptor
          : resolveContextCompactionRecordBySourceKey(this.props.requests, compactionKey);
        renderedMessages.push(
          <ContextCompactionDisclosure
            key={`${keyPrefix}-context-compaction-${mi}-${compactionKey}`}
            role="context-compaction"
            descriptor={compactionDescriptor}
            record={conversationRecord}
            inConversation
            timestamp={ts}
          />
        );
      } else if (msg.role === 'user') {
        if (Array.isArray(content)) {
          const suggestionText = content.find(b => b.type === 'text' && /^\[SUGGESTION MODE:/i.test((b.text || '').trim()));
          const toolResults = content.filter(b => b.type === 'tool_result');

          if (suggestionText && toolResults.length > 0) {
            // request_user_input 的用户回复：跳过渲染（答案已在 assistant 侧问卷卡片上显示）
          } else {
            const { commands, textBlocks: classifiedTextBlocks, skillBlocks, teammateBlocks, taskNotificationBlocks } = classifyUserContent(content);
            const projectedUserPrompt = projectUserPromptItem({ type: 'message', role: 'user', content });
            const userImages = (projectedUserPrompt?.segments || []).filter(segment => segment.type === 'image');
            // Codex image uploads wrap the real input_image block with textual
            // <image ...> / </image> transport markers. Once the structured
            // image is available, keep those markers out of the visible chat.
            const textBlocks = userImages.length > 0
              ? classifiedTextBlocks.filter(block => !/^\s*(?:<image\b[^>]*>|<\/image>)\s*$/i.test(block.text || ''))
              : classifiedTextBlocks;
            // 渲染 slash command 作为独立用户输入
            for (let ci = 0; ci < commands.length; ci++) {
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-cmd-${mi}-${ci}`} role="user" text={commands[ci]} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            // 渲染 skill 加载块
            for (const sb of skillBlocks) {
              const nameMatch = sb.text.match(/^#\s+(.+)$/m);
              const skillName = nameMatch ? nameMatch[1] : 'Skill';
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-skill-${mi}`} role="skill-loaded" text={sb.text} skillName={skillName} timestamp={ts} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            // 渲染普通用户文本块
            for (let ti = 0; ti < textBlocks.length; ti++) {
              const isUltraplan = textBlocks[ti].isUltraplan === true;
              const isPlan = !isUltraplan && /Implement the following plan:/i.test(textBlocks[ti].text || '');
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-user-${mi}-${ti}`} role={isPlan ? 'plan-prompt' : 'user'} text={textBlocks[ti].text} images={ti === textBlocks.length - 1 ? userImages : undefined} isUltraplan={isUltraplan} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            if (textBlocks.length === 0 && userImages.length > 0) {
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-user-image-${mi}`} role="user" text="" images={userImages} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
            // 渲染 teammate-message 块
            for (let tmi = 0; tmi < teammateBlocks.length; tmi++) {
              const tm = teammateBlocks[tmi];
              renderedMessages.push(
                <ChatMessage
                  key={`${keyPrefix}-teammate-${mi}-${tmi}`}
                  role={tm.status ? 'teammate-status' : 'teammate-message'}
                  text={tm.content}
                  label={tm.status ? (tm.statusFrom || tm.id) : tm.id}
                  toolName={tm.status || null}
                  timestamp={ts}
                  modelInfo={modelInfo}
                  requestIndex={hasViewRequest ? reqIdx : undefined}
                  onViewRequest={hasViewRequest ? onViewRequest : undefined}
                  isHistoryLog={isHistoryLog}
                />
              );
            }
            // 渲染 task-notification 块
            for (let tni = 0; tni < taskNotificationBlocks.length; tni++) {
              const tn = taskNotificationBlocks[tni];
              renderedMessages.push(
                <ChatMessage
                  key={`${keyPrefix}-tasknotif-${mi}-${tni}`}
                  role="task-notification"
                  taskNotification={tn}
                  timestamp={ts}
                  modelInfo={modelInfo}
                  requestIndex={hasViewRequest ? reqIdx : undefined}
                  onViewRequest={hasViewRequest ? onViewRequest : undefined}
                  isHistoryLog={isHistoryLog}
                />
              );
            }
          }
        } else if (typeof content === 'string') {
          // 复用 classifyUserContent 解析 task-notification（避免重复正则）
          if (/<task-notification>/i.test(content)) {
            const { taskNotificationBlocks: strTnBlocks } = classifyUserContent([{ type: 'text', text: content }]);
            for (let tni = 0; tni < strTnBlocks.length; tni++) {
              renderedMessages.push(
                <ChatMessage
                  key={`${keyPrefix}-tasknotif-str-${mi}-${tni}`}
                  role="task-notification"
                  taskNotification={strTnBlocks[tni]}
                  timestamp={ts}
                  modelInfo={modelInfo}
                  requestIndex={hasViewRequest ? reqIdx : undefined}
                  onViewRequest={hasViewRequest ? onViewRequest : undefined}
                  isHistoryLog={isHistoryLog}
                />
              );
            }
          } else {
            const parsedUltraplan = parseUltraplanPrompt(content);
            const dispText = parsedUltraplan?.displayText || extractDisplayText(content);
            if (dispText) {
              const isUltraplan = parsedUltraplan !== null;
              const isPlan = !isUltraplan && /Implement the following plan:/i.test(dispText);
              renderedMessages.push(
                <ChatMessage key={`${keyPrefix}-user-${mi}`} role={isPlan ? 'plan-prompt' : 'user'} text={dispText} isUltraplan={isUltraplan} lang={this.props.lang} timestamp={ts} userProfile={userProfile} modelInfo={modelInfo} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
              );
            }
          }
        }
      } else if (msg.role === 'assistant') {
        // 定向传递 lastPendingAskId/PlanId：只传给"owner message"（即 streaming 中最新一份），
        // 避免同 toolId 出现在多条 message 时让多个 ChatMessage 都进 isInteractive 路径并双重 portal
        const msgLastAskId = (mi === lastPendingAskOwnerIdx) ? lastPendingAskId : null;
        const msgLastPlanId = (mi === lastPendingPlanOwnerIdx) ? lastPendingPlanId : null;
        // Normalize the two content shapes into one block list (null → skip):
        // array content drops system-text blocks (e.g. SUGGESTION MODE); string
        // content renders only if text survives chrome-stripping.
        let asstContent = null;
        if (Array.isArray(content)) {
          const filteredContent = content.filter(block =>
            block.type !== 'text' || !isSystemText(block.text)
          );
          if (filteredContent.length > 0) asstContent = filteredContent;
        } else if (typeof content === 'string') {
          const dispText = extractDisplayText(content);
          if (dispText) asstContent = [{ type: 'text', text: dispText }];
        }
        if (asstContent) {
          renderedMessages.push(
            <ChatMessage key={`${keyPrefix}-asst-${mi}`} role="assistant" isTeammate={teammateIdentity ? true : undefined} label={teammateIdentity?.label} animateAvatar={teammateIdentity ? false : undefined} content={asstContent} toolResultMap={toolResultMap} readContentMap={readContentMap} editSnapshotMap={editSnapshotMap} askAnswerMap={mergedAskAnswerMap} planApprovalMap={planApprovalMap} latestPlanContent={latestPlanContent} planFileContents={this.state.planFileContents} timestamp={ts} displayTs={msg._generatedTs} modelInfo={modelInfo} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} showThinkingSummaries={showThinkingSummaries} ptyPrompt={this.state.ptyPrompt} activePlanPrompt={activePlanPrompt} activePtyPlanId={this.state.pendingPtyPlan?.id ?? null} planAutoApproveCountdown={this.state.planAutoApproveCountdown} onCancelPlanAutoApprove={this.cancelPlanAutoApprove} activeDangerousPrompt={activeDangerousPrompt} lastPendingPlanId={msgLastPlanId} lastPendingAskId={msgLastAskId} onPlanApprovalClick={this.handlePromptOptionClick} onPlanFeedbackSubmit={this.handlePlanFeedbackSubmit} onDangerousApprovalClick={this.handlePromptOptionClick} onAskQuestionSubmit={this.handleAskQuestionSubmit} onAskQuestionCancel={this.handleAskCancel} onAskQuestionAutoCancel={this.handleAskAutoCancel} pendingAsk={this.state.pendingAsk} askMetaMap={this.state.askMetaMap} cliMode={this.props.cliMode} onOpenFile={this.handleOpenToolFilePath} requestIndex={hasViewRequest ? reqIdx : undefined} onViewRequest={hasViewRequest ? onViewRequest : undefined} isHistoryLog={isHistoryLog} />
          );
        }
      }
    }

    // ownerInRange：owner-idx 是否落在本轮渲染的范围（>= startIdx）；
    // 增量路径上层据此判断旧 sc.items 里 stale 的 lastPendingAskId/PlanId 是否需要清空。
    const askOwnerInRange = lastPendingAskOwnerIdx >= startIdx;
    const planOwnerInRange = lastPendingPlanOwnerIdx >= startIdx;
    return { items: renderedMessages, lastPendingAskId, lastPendingPlanId, askOwnerInRange, planOwnerInRange };
  }

  /**
   * Fallback: 当 mainAgentSessions 为空时，从 requests 中提取 teammate entries 渲染。
   * 解决 JSONL 截断后只剩 teammate entries 导致界面空白的问题。
   */
  _buildTeammateFallbackItems() {
    const { requests } = this.props;
    if (!requests || requests.length === 0) return [];

    // Teammate 名称解析
    resolveTeammateNames(requests);
    // 按 teammate 名称分组，保持时间顺序，取最后一条（最完整）的 input
    const teammateMap = new Map(); // name → { messages, response, timestamp }
    for (const req of requests) {
      if (!isTeammate(req) || !req.body?.input?.length) continue;
      const name = req.teammate || 'teammate';
      const existing = teammateMap.get(name);
      // 同名 teammate 后到的 entry input 更完整（增量累积），取最后一条
      if (!existing || req.body.input.length >= existing.messages.length) {
        teammateMap.set(name, {
          messages: req.body.input,
          response: req.response,
          timestamp: req.timestamp,
          model: getEffectiveModel(req),
        });
      }
    }

    if (teammateMap.size === 0) return [];

    const allItems = [];
    let si = 0;
    for (const [name, session] of teammateMap) {
      allItems.push(
        <Divider key={`tm-div-${si}`} className={styles.sessionDivider}>
          <Text className={styles.sessionDividerText}>{name}</Text>
        </Divider>
      );
      // Assistant rows carry the TEAMMATE's identity: label (name + model
      // short-name via formatTeammateLabel) and teammate portrait, rendered by
      // ChatMessage's assistant teammate branch. modelInfo is supplied only as
      // the label fallback — rendering the model logo/name directly made these
      // rows read as the MainAgent speaking in the teammate's own log.
      // (Replaces both the v1.6.171 null resolver, which showed "MainAgent"
      // everywhere, and the first fix iteration, which showed model identity.)
      // Raw body.input carry no _timestamp, so the resolver ignores ts.
      const tmModelInfo = getModelInfo(session.model);
      const tmModelResolver = (ts, role) => (role === 'assistant' ? tmModelInfo : null);
      const tmLabel = formatTeammateLabel(name, session.model);
      const { items: msgs } = this.renderSessionMessages(session.messages, `tm${si}`, tmModelResolver, {}, 0, { label: tmLabel });
      for (const msg of msgs) {
        allItems.push(msg.props.role === 'user' ? React.cloneElement(msg, { animateAvatar: false }) : msg);
      }
      si++;
    }

    return allItems;
  }

  buildAllItems() {
    const { mainAgentSessions, requests, collapseToolResults, expandThinking, showFullToolContent, onlyCurrentSession, onViewRequest } = this.props;
    const isHistoryLog = this._getIsHistoryLog();
    if (!mainAgentSessions || mainAgentSessions.length === 0) {
      // Fallback: 无 MainAgent 时，从 requests 提取 teammate entries 渲染其对话历史，
      // 避免 JSONL 截断只剩 teammate 时界面完全空白。
      this._currentLastPendingPlanId = null;
      return this._buildTeammateFallbackItems();
    }

    // 增量扫描 requests（tsToIndex + modelName 增量，subAgentEntries 可按需全量重扫）
    const cache = this._reqScanCache;
    if (requests) {
      // Identity guard: a mid-array INSERTION (an in-flight producer turn
      // completing enters the filtered array below the cursor) shifts every
      // index after it — the incremental scan would then build stale
      // tsToIndex/modelNameByReqIdx and subAgentEntries with wrong
      // requestIndex values, and the inserted turn's own row would never be
      // built. Detect via object identity of the last-scanned request and
      // force a full rescan. Accepted residual: a mid-array REPLACEMENT with
      // an unchanged element at processedCount-1 does not fire the guard —
      // worst case a stale token badge, not the identity bug.
      const fullRescan = needsFullReqRescan(requests, cache.processedCount, cache.lastScannedReq);
      // tsToIndex / modelName: 只追加不修改，增量扫描
      const startIdx = (!fullRescan && requests.length >= cache.processedCount) ? cache.processedCount : 0;
      if (startIdx === 0) {
        cache.tsToIndex = {};
        cache.modelNameByReqIdx = [];
        cache.modelIndicesByTimestamp = {};
        cache.sessionIdentityCandidatesByReqIdx = [];
        cache.mainAgentByReqIdx = [];
        cache.lastModelNameBySession = new Map();
        cache.modelRevisionBySession = new Map();
        cache.subAgentEntries = [];
        cache.subAgentProcessedCount = 0;
        cache.globalIndexState = createEmptyGlobalIndexState();
        cache.globalIndexProcessedCount = 0;
      }
      for (let i = startIdx; i < requests.length; i++) {
        const req = requests[i];
        const ma = isMainAgent(req);
        const sessionCandidates = getSessionIdentityCandidates(req);
        // Strongest candidate is the internal logical epoch when present. A
        // sparse frame may inherit only within that epoch; never from the
        // previous visible conversation just because it is adjacent.
        const sessionCarryKey = sessionCandidates[0] || null;
        cache.sessionIdentityCandidatesByReqIdx[i] = sessionCandidates;
        cache.mainAgentByReqIdx[i] = ma;
        if (ma && req.timestamp) {
          cache.tsToIndex[req.timestamp] = i;
          const candidates = cache.modelIndicesByTimestamp[req.timestamp];
          if (candidates === undefined) cache.modelIndicesByTimestamp[req.timestamp] = i;
          else if (Array.isArray(candidates)) candidates.push(i);
          else cache.modelIndicesByTimestamp[req.timestamp] = [candidates, i];
        }
        const effectiveModel = getEffectiveModel(req);
        if (ma && effectiveModel) {
          if (sessionCarryKey) {
            const previousModel = cache.lastModelNameBySession.get(sessionCarryKey) || null;
            if (fullRescan || previousModel !== effectiveModel) {
              cache.modelRevisionBySession.set(sessionCarryKey, ++this._modelResolutionRevision);
            }
            cache.lastModelNameBySession.set(sessionCarryKey, effectiveModel);
          }
        }
        cache.modelNameByReqIdx[i] = effectiveModel
          || (sessionCarryKey ? cache.lastModelNameBySession.get(sessionCarryKey) : null)
          || null;
      }
      cache.processedCount = requests.length;
      cache.lastScannedReq = requests.length > 0 ? requests[requests.length - 1] : null;

      // Teammate 名称解析：在 classifyRequest 之前注入 req.teammate（prompt 内容匹配）
      resolveTeammateNames(requests);
      // Heal labels baked into surviving entries before the registry resolved
      // (or baked from a raw id) — entries carry the request object reference,
      // which survives filtered-array rebuilds and insertions.
      healUnresolvedTeammateEntries(cache.subAgentEntries);

      // subAgentEntries: response 可能被原地更新，从 subAgentProcessedCount 开始扫描
      // 回退一位重扫尾项：上一轮尾项的 classifyRequest(req, undefined) 可能因缺少 nextReq 而误判
      let subStart = cache.subAgentProcessedCount || 0;
      if (subStart > 0 && subStart < requests.length) {
        subStart--;
        // 移除上一轮尾项可能已推入的错误条目
        while (cache.subAgentEntries.length > 0 && cache.subAgentEntries[cache.subAgentEntries.length - 1].requestIndex >= subStart) {
          cache.subAgentEntries.pop();
        }
      }
      // 全局 tool_result 索引:并行 SubAgent / Teammate 的请求互相穿插,K+1 不可
      // 预测,需 id → result 全局映射。增量追加新请求,避免每次 setState 全量重扫。
      // 与 subStart 同样回退一位:上轮尾项的 response 可能刚到达,需补扫其 response.content。
      // `!(id in index)` 守卫保证幂等。
      let globalIndexStart = cache.globalIndexProcessedCount || 0;
      if (globalIndexStart > 0 && globalIndexStart < requests.length) globalIndexStart--;
      if (globalIndexStart < requests.length) {
        appendToGlobalToolResultIndex(cache.globalIndexState, requests, globalIndexStart);
        cache.globalIndexProcessedCount = requests.length;
      }
      const globalToolResultIndex = cache.globalIndexState.index;
      for (let i = subStart; i < requests.length; i++) {
        const req = requests[i];
        if (!req.timestamp) continue;
        // Direct OpenAI Responses transport entries remain inspectable in the
        // request list, but must not re-enter the transcript through this
        // auxiliary SubAgent/Teammate rendering path. The main-session ingest
        // applies the same predicate in AppBase; without this guard a slimmed
        // transport entry can be reclassified as `SubAgent: OpenAI Responses`
        // and render the completed answer a second time.
        if (shouldExcludeFromConversation(req)) continue;
        const cls = classifyRequest(req, requests[i + 1]);
        if (cls.type === 'SubAgent' || cls.type === 'Teammate') {
          const respContent = req.response?.body?.content;
          if (Array.isArray(respContent) && respContent.length > 0) {
            const subToolResultMap = buildSubAgentResultMap(req, globalToolResultIndex);
            const isTeammateEntry = cls.type === 'Teammate';
            cache.subAgentEntries.push({
              timestamp: req.timestamp,
              content: respContent,
              toolResultMap: subToolResultMap,
              label: isTeammateEntry
                ? formatTeammateLabel(cls.subType, req.body?.model)
                : formatRequestTag(cls.type, cls.subType),
              isTeammate: isTeammateEntry,
              avatarType: isTeammateEntry ? 'teammate' : subAgentAvatarType(req.body?.metadata?.agent_role || cls.subType),
              requestIndex: i,
              // All teammate entries stay healable: a truthy cls.subType can
              // be a raw id upgraded to a real name later. Object reference,
              // not index — indices shift on mid-array insertion.
              unresolved: isTeammateEntry,
              req,
            });
          }
        }
      }
      cache.subAgentProcessedCount = requests.length;
    }
    const tsToIndex = cache.tsToIndex;
    const subAgentEntries = cache.subAgentEntries;

    const rawAllItems = [];
    const tsItemMap = {};

    // === session item 缓存：toggle 签名检查 ===
    const { showThinkingSummaries } = this.props;
    const activePromptIds = (this.state.ptyPromptHistory || []).filter(p => p.status === 'active').map(p => p.id).join(',');
    const toggleSig = `${collapseToolResults}|${expandThinking}|${showFullToolContent}|${this.props.minimalChat}|${showThinkingSummaries}|${this.props.cliMode}|${this.state.ptyPrompt?.id || ''}|${activePromptIds}|${this.props.userProfile?.name || ''}|${this.props.lang || ''}|${Object.keys(this.state.localAskAnswers || {}).join(',')}|${this.state.pendingAsk?.id || ''}`;
    if (toggleSig !== this._itemCacheToggleSig || this._itemCacheAvatar !== this.props.userProfile?.avatar) {
      this._itemCacheAvatar = this.props.userProfile?.avatar;
      this._sessionItemCache = [];
      this._itemCacheToggleSig = toggleSig;
    }
    if (this._sessionItemCache.length > mainAgentSessions.length) {
      this._sessionItemCache.length = mainAgentSessions.length;
    }
    // 清理 _getMergedXxxMap 的 byKey 字典中已不存在的 main session 条目（s${si}），
    // 否则用户切换/删除 session 后旧 keyPrefix 永不释放（每条 entry 占 ~8 引用，重 session 用户累积可见内存）。
    // tm${si} (sub-agent) 的清理由各自 render 周期短，不在此处处理。
    const _validS = mainAgentSessions.length;
    const _byKeyDicts = [
      this._mergedPlanApprovalMapByKey, this._prevPlanCacheByKey, this._prevPlanDirtyByKey,
      this._mergedAskAnswerMapByKey, this._prevAskCacheByKey, this._prevAskDirtyByKey, this._prevAskLocalByKey,
    ];
    for (const dict of _byKeyDicts) {
      if (!dict) continue;
      for (const k of Object.keys(dict)) {
        if (!k.startsWith('s')) continue;
        const idx = parseInt(k.slice(1), 10);
        if (Number.isFinite(idx) && idx >= _validS) delete dict[k];
      }
    }

    // Server-side pagination: "load earlier conversations" button
    // 仅展示当前会话时隐藏跨会话的「加载更早」按钮（更早内容本就不展示）。
    if (!this.props.shards && !onlyCurrentSession && this.props.hasMoreHistory) {
      rawAllItems.push(
        <div key="load-more-history" className={styles.loadMoreWrap}>
          {this.props.loadingMore ? (
            <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
              <span className={styles.loadMoreSpinner} />
              {t('ui.loadingMoreHistory')}
            </div>
          ) : (
            <button className={styles.loadMoreBtn} onClick={() => this.props.onLoadMoreHistory && this.props.onLoadMoreHistory()}>
              {t('ui.loadEarlierConversations')}
            </button>
          )}
        </div>
      );
    }

    let subIdx = 0;
    // 紧凑模式默认保留“上一轮 + 当前轮”。先把 SubAgent 游标快进到这个两轮窗口的起点，
    // 避免更早会话的条目渗入上一轮顶部。
    const currentOnlyAnchor = onlyCurrentSession
      ? (this.props.sessionUpperBoundTs != null
        ? mainAgentSessions[mainAgentSessions.length - 1]
        : getLatestSessionByActivity(mainAgentSessions))
      : null;
    const currentSi = onlyCurrentSession
      ? getCurrentConversationStartIndex(mainAgentSessions, currentOnlyAnchor)
      : 0;
    const startSi = onlyCurrentSession
      ? getCurrentConversationWindowStartIndex(mainAgentSessions, currentOnlyAnchor)
      : 0;
    if (onlyCurrentSession && startSi > 0) {
      // A visible conversation may begin with a cold placeholder followed by a
      // hot fragment. Use firstTs/messages[0] from the earliest usable fragment
      // so older SubAgent rows cannot bleed into the current-only view.
      const shownStart = getConversationGroupStartTs(mainAgentSessions, startSi);
      if (shownStart) {
        while (subIdx < subAgentEntries.length && subAgentEntries[subIdx].timestamp < shownStart) subIdx++;
      }
    }
    // 跨 session 跟踪当前活跃的 plan tool_use id（最末非 null 即为当前 pending）。
    // 写入 this._currentLastPendingPlanId 供 componentDidUpdate 派生 pendingPtyPlan 用。
    let buildLpid = null;

    mainAgentSessions.forEach((session, si) => {
      // 紧凑模式只展示上一轮和当前轮；传入列表已由 pin 截到当前轮结尾。
      if (si < startSi || (onlyCurrentSession && si > currentSi)) return;
      if (si > startSi && isSessionDividerBoundary(mainAgentSessions[si - 1], session)) {
        rawAllItems.push(
          <Divider key={`session-div-${si}`} className={styles.sessionDivider}>
            <Text className={styles.sessionDividerText}>{t('ui.session')}</Text>
          </Divider>
        );
      }

      // 冷 session 占位符
      if (session._cold) {
        const isLoading = this.props.loadingSessionId === session.sessionId;
        rawAllItems.push(
          <div key={`cold-session-${si}`} className={styles.loadMoreWrap}>
            {isLoading ? (
              <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
                <span className={styles.loadMoreSpinner} />
                {t('ui.loadingMoreHistory')}
              </div>
            ) : (
              <button className={styles.loadMoreBtn}
                onClick={() => this.props.onLoadSession && this.props.onLoadSession(session.sessionId)}>
                {t('ui.loadSessionPlaceholder', { count: session.msgCount })}
              </button>
            )}
          </div>
        );
        return; // 跳过 renderSessionMessages
      }

      // Resolve against the session currently being rendered. `_generatedTs`
      // is the exact producer when present; old logs may use the previous
      // MainAgent only when it belongs to this same logical session. The final
      // fallback is the model owned by this session, never the global tail.
      const sessionIdentityCandidates = getSessionIdentityCandidates(session);
      const sessionModelRevision = sessionIdentityCandidates.reduce(
        (revision, candidate) => Math.max(revision, cache.modelRevisionBySession.get(candidate) || 0),
        0,
      );
      const resolveModelInfo = (timestamp, role, message = null) => resolveProducerModelInfo({
        message: message || { role, _timestamp: timestamp },
        timestamp,
        role,
        tsToIndex: cache.modelIndicesByTimestamp,
        modelNameByReqIdx: cache.modelNameByReqIdx,
        sessionIdentityCandidatesByReqIdx: cache.sessionIdentityCandidatesByReqIdx,
        mainAgentByReqIdx: cache.mainAgentByReqIdx,
        sessionIdentityCandidates,
        sessionModelName: session.modelName,
      });

      // === session 级缓存判断 ===
      const sc = this._sessionItemCache[si];
      let msgs, lastPendingAskId, lastPendingPlanId;
      // hoist 当前 session 的 planApprovalMap，供下方增量 cache 合并守卫使用。
      // renderSessionMessages 内 L906 也基于 cached 派生 planApprovalMap，但其作用域只在 renderSessionMessages，
      // 这里的引用必须独立从 toolResultCache 取，供 healStalePendingIds 检查旧 pending plan。
      const sessionPlanApprovalMap = (getToolResultCache(session.messages) || {}).planApprovalMap || {};
      // FULL HIT / INCREMENTAL 路径下用本派生 map 做 prop diff，与 renderSessionMessages 内 L955 同源（同一 keyPrefix）。
      const mergedPlanApprovalMap = this._getMergedPlanApprovalMap(session.messages, `s${si}`);
      const _localAskForSession = this.state.localAskAnswers || {};
      const mergedAskAnswerMap = this._getMergedAskAnswerMap(session.messages, `s${si}`, _localAskForSession);

      if (sc && sc.session === session && sc.messagesRef === session.messages
          && sc.msgsLen === session.messages.length) {
        // 完全命中：session 对象不变且消息数不变 → 直接复用。
        // 但 planApprovalMap / askAnswerMap 引用变化时（plan 审批落盘 / request_user_input 答完），
        // 刷新持有相应 tool_use 的旧 element 的 prop，避免 React 因 element 引用未变跳过 SCU 让卡片永远停在 pending 视图。
        msgs = refreshCachedItemProp(sc.items, sc.planApprovalMap, mergedPlanApprovalMap, PLAN_TOOL_NAMES, 'planApprovalMap');
        msgs = refreshCachedItemProp(msgs, sc.askAnswerMap, mergedAskAnswerMap, ASK_TOOL_NAMES, 'askAnswerMap');
        msgs = refreshCachedItemProp(msgs, sc.askMetaMap, this.state.askMetaMap, ASK_TOOL_NAMES, 'askMetaMap');
        msgs = refreshCachedItemProp(msgs, sc.pendingAsk, this.state.pendingAsk, ASK_TOOL_NAMES, 'pendingAsk');
        // Heal rows whose modelInfo was baked null before the request scan
        // could resolve the producer (post-refresh race). The resolver closes
        // over caches rebuilt earlier in THIS call; the write-back below
        // persists healed elements, so later FULL HITs are same-ref and free.
        if (sc.modelRevision !== sessionModelRevision || sc.sessionModelName !== session.modelName) {
          msgs = refreshResolvedModelInfo(msgs, resolveModelInfo);
        }
        lastPendingAskId = sc.lastPendingAskId;
        lastPendingPlanId = sc.lastPendingPlanId;
      } else if (sc && sc.session === session && sc.messagesRef === session.messages
          && session.messages.length > sc.msgsLen) {
        // 增量：session 对象不变但消息增长 → 只渲染新消息，拼接到缓存
        const result = this.renderSessionMessages(session.messages, `s${si}`, resolveModelInfo, tsToIndex, sc.msgsLen);
        // 旧段同样要刷新 planApprovalMap / askAnswerMap prop（同 FULL HIT 理由）
        msgs = refreshCachedItemProp(sc.items, sc.planApprovalMap, mergedPlanApprovalMap, PLAN_TOOL_NAMES, 'planApprovalMap').slice();
        msgs = refreshCachedItemProp(msgs, sc.askAnswerMap, mergedAskAnswerMap, ASK_TOOL_NAMES, 'askAnswerMap');
        msgs = refreshCachedItemProp(msgs, sc.askMetaMap, this.state.askMetaMap, ASK_TOOL_NAMES, 'askMetaMap');
        msgs = refreshCachedItemProp(msgs, sc.pendingAsk, this.state.pendingAsk, ASK_TOOL_NAMES, 'pendingAsk');
        // Same modelInfo healing for the reused old segment (see FULL HIT above).
        if (sc.modelRevision !== sessionModelRevision || sc.sessionModelName !== session.modelName) {
          msgs = refreshResolvedModelInfo(msgs, resolveModelInfo);
        }
        // 增量 result 范围内若无新 pending plan/ask，但 sc 旧值仍未 resolved → 保留 sc 值，
        // 否则会让 modal 在 streaming 间隙短暂关闭再重弹（闪烁）。Heal logic shared
        // via interactionOwnership.healStalePendingIds (plan checks the RAW map,
        // ask checks the MERGED map — deliberate asymmetry).
        ({ lastPendingAskId, lastPendingPlanId } = healStalePendingIds({
          resultAskId: result.lastPendingAskId,
          resultPlanId: result.lastPendingPlanId,
          prevAskId: sc.lastPendingAskId,
          prevPlanId: sc.lastPendingPlanId,
          sessionPlanApprovalMap,
          mergedAskAnswerMap,
        }));
        // 如果 lastPendingAskId 迁移了，修补旧缓存中持有旧 id 的 ChatMessage
        if (sc.lastPendingAskId && sc.lastPendingAskId !== lastPendingAskId) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingAskId === sc.lastPendingAskId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingAskId: null });
              break;
            }
          }
        }
        if (sc.lastPendingPlanId && sc.lastPendingPlanId !== lastPendingPlanId) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingPlanId === sc.lastPendingPlanId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingPlanId: null });
              break;
            }
          }
        }
        // streaming 期间同一 toolId 可能在多条 message 里出现（增量 push 而非 mutate）。
        // owner-idx 算法保证 result.items 内只有一条 ChatMessage 拿到 lastPendingAskId。
        // 但 sc.items 里上一轮赋的 owner 可能 stale —— 当本轮 owner 落在 result 范围内时，
        // 必须清掉 sc.items 中所有持同一 id 的 ChatMessage，否则会出现两份 portal 到 modal askSlot。
        if (result.lastPendingAskId && result.askOwnerInRange) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingAskId === result.lastPendingAskId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingAskId: null });
            }
          }
        }
        if (result.lastPendingPlanId && result.planOwnerInRange) {
          for (let i = 0; i < msgs.length; i++) {
            if (msgs[i].props.lastPendingPlanId === result.lastPendingPlanId) {
              msgs[i] = React.cloneElement(msgs[i], { lastPendingPlanId: null });
            }
          }
        }
        msgs = msgs.concat(result.items);
      } else {
        // 缓存未命中 → 全量渲染
        const result = this.renderSessionMessages(session.messages, `s${si}`, resolveModelInfo, tsToIndex);
        msgs = result.items;
        lastPendingAskId = result.lastPendingAskId;
        lastPendingPlanId = result.lastPendingPlanId;
      }

      // 更新缓存。planApprovalMap / askAnswerMap 引用用于下轮 FULL HIT / INCREMENTAL prop 刷新判断。
      this._sessionItemCache[si] = {
        session, messagesRef: session.messages, msgsLen: session.messages.length,
        items: msgs, lastPendingAskId, lastPendingPlanId,
        // 记下本轮 planApprovalMap / askAnswerMap 引用，下轮 FULL HIT / INCREMENTAL 据此判断是否要刷新旧 element 的 prop。
        planApprovalMap: mergedPlanApprovalMap,
        askAnswerMap: mergedAskAnswerMap,
        askMetaMap: this.state.askMetaMap,
        pendingAsk: this.state.pendingAsk,
        modelRevision: sessionModelRevision,
        sessionModelName: session.modelName || null,
      };
      if (lastPendingPlanId) buildLpid = lastPendingPlanId;

      // 将 SubAgent entries 按时间戳插入到 session 消息之间
      for (const m of msgs) {
        // 拆两个 ts 语义：
        //   msgWallTs = m.props.timestamp (carrier) —— SubAgent 按 wall-clock 顺序穿插用
        //   msgLookupTs = m.props.displayTs || m.props.timestamp —— tsItemMap 反向跳转 key
        //     （assistant 已经收 displayTs={msg._generatedTs}，自动走 generation ts；
        //      其他 role displayTs=undefined 自动 fallback 到 carrier）
        const msgWallTs = m.props.timestamp;
        const msgLookupTs = m.props.displayTs || m.props.timestamp;
        // 插入时间戳 <= 当前消息时间戳的 SubAgent entries
        while (subIdx < subAgentEntries.length && msgWallTs && subAgentEntries[subIdx].timestamp <= msgWallTs) {
          const sa = subAgentEntries[subIdx];
          if (sa.timestamp) tsItemMap[sa.timestamp] = rawAllItems.length;
          rawAllItems.push(
            <ChatMessage key={`sub-${sa.requestIndex}-${sa.timestamp}`} role="sub-agent-chat" {...subAgentIdentity(sa.req)} content={sa.content} toolResultMap={sa.toolResultMap} label={sa.label} avatarType={sa.avatarType} isTeammate={sa.isTeammate} timestamp={sa.timestamp} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} requestIndex={sa.requestIndex} onViewRequest={onViewRequest} onOpenFile={this.handleOpenToolFilePath} isHistoryLog={isHistoryLog} />
          );
          subIdx++;
        }
        if (msgLookupTs) tsItemMap[msgLookupTs] = rawAllItems.length;
        rawAllItems.push(m);
      }
      // 插入剩余的 SubAgent entries（时间戳在最后一条消息之后）
      while (subIdx < subAgentEntries.length) {
        const sa = subAgentEntries[subIdx];
        // Chronology follows the immediate internal fragment boundary. Visible
        // divider identity is deliberately separate: same-conversation
        // fragments hide the divider but must not pull later SubAgent rows
        // ahead of the next fragment's MainAgent messages.
        const nextSessionStart = onlyCurrentSession
          ? (si < currentSi ? getImmediateFragmentUpperBound(mainAgentSessions, si) : null)
          : getImmediateFragmentUpperBound(mainAgentSessions, si);
        // pin 锁在更早会话时，传入的会话已被切到「以 pin 会话结尾」，nextSessionStart 失效（无 si+1），
        // 改用 sessionUpperBoundTs（= 下一个未展示会话的起点）截断，避免更晚会话的 sub-agent 渗入。
        const bound = nextSessionStart || this.props.sessionUpperBoundTs;
        if (bound && sa.timestamp > bound) break;
        if (sa.timestamp) tsItemMap[sa.timestamp] = rawAllItems.length;
        rawAllItems.push(
          <ChatMessage key={`sub-${sa.requestIndex}-${sa.timestamp}`} role="sub-agent-chat" {...subAgentIdentity(sa.req)} content={sa.content} toolResultMap={sa.toolResultMap} label={sa.label} avatarType={sa.avatarType} isTeammate={sa.isTeammate} timestamp={sa.timestamp} collapseToolResults={collapseToolResults} expandThinking={expandThinking} showFullToolContent={showFullToolContent} minimalChat={this.props.minimalChat} requestIndex={sa.requestIndex} onViewRequest={onViewRequest} onOpenFile={this.handleOpenToolFilePath} isHistoryLog={isHistoryLog} />
        );
        subIdx++;
      }

    });

    // Minimal chat: merge each agent's consecutive tool-only turns into one
    // bubble (utils/toolRunMerge.js). Runs on the built element array, so the
    // per-session cache above stays raw; indices in tsItemMap are remapped and
    // everything index-based below (_scrollTargetIdx, avatar pass, mobile
    // slice) sees the merged array. Only meaningful in pill mode.
    let allItems = rawAllItems;
    if (this.props.minimalChat && !showFullToolContent) {
      const merged = mergeToolRuns(rawAllItems, this._toolRunCache);
      for (const k of Object.keys(tsItemMap)) tsItemMap[k] = merged.indexMap[tsItemMap[k]];
      allItems = merged.items;
    } else if (this._toolRunCache.size) {
      this._toolRunCache.clear();
    }

    // 记录滚动目标 item index
    const { scrollToTimestamp } = this.props;
    this._scrollTargetIdx = scrollToTimestamp && tsItemMap[scrollToTimestamp] != null
      ? tsItemMap[scrollToTimestamp] : null;
    this._tsItemMap = tsItemMap;
    // 镜像本轮最末活跃 lpid 给 componentDidUpdate 派生 pendingPtyPlan 用
    this._currentLastPendingPlanId = buildLpid;

    // Avatar animation loading strategy: stale portrait rows are cloned to
    // static so a refresh of a long session does not start hundreds of SMIL
    // timelines at once (see avatarAnimationPostPass.js for the policy).
    applyAvatarAnimationTargets(allItems);

    return allItems;
  }

  _foldState() {
    const { mainAgentSessions, viewInstance, viewProject, projectName, attachedSid } = this.props;
    const tail = getLatestSessionByActivity(mainAgentSessions || []);
    const identity = tail?.sessionKey || tail?.conversationId || tail?.sessionId || tail?.messages?.[0]?._timestamp;
    const key = JSON.stringify([viewInstance, viewProject || projectName, attachedSid, identity]);
    let fold = this._foldBySession.get(key);
    if (!fold) {
      fold = { initialized: false, offset: 0 };
      this._foldBySession.set(key, fold);
      if (this._foldBySession.size > FOLD_STATE_MAX) {
        this._foldBySession.delete(this._foldBySession.keys().next().value);
      }
    }
    return fold;
  }

  _ensureFoldAnchor(allItems) {
    const fold = this._foldState();
    if (!this.props.fileLoading && allItems.length > 0
        && (!fold.initialized || fold.offset >= allItems.length)) {
      fold.offset = Math.max(0, allItems.length - FOLD_THRESHOLD);
      fold.initialized = true;
    }
    return fold;
  }

  _applyMobileSlice(allItems) {
    this._totalItemCount = allItems.length;
    let offset;
    if (this.props.isLocalLog) {
      // Read-only views progressively mount their bounded DOM window.
      const limit = ITEM_LIMIT + this._mobileExtraItems;
      offset = useVirtuoso || allItems.length <= limit ? 0 : allItems.length - limit;
    } else {
      const fold = this._ensureFoldAnchor(allItems);
      offset = fold.initialized ? Math.min(fold.offset, allItems.length)
        : Math.max(0, allItems.length - FOLD_THRESHOLD);
    }
    this._foldedPromptRows = null;
    if (offset === 0) {
      this._mobileSliceOffset = 0;
      return allItems;
    }
    this._mobileSliceOffset = offset;
    // Adjust scroll target index
    if (this._scrollTargetIdx != null) {
      this._scrollTargetIdx -= offset;
      if (this._scrollTargetIdx < 0) this._scrollTargetIdx = null;
    }
    // Adjust tsItemMap
    if (this._tsItemMap) {
      const newMap = {};
      for (const [ts, idx] of Object.entries(this._tsItemMap)) {
        const adjusted = idx - offset;
        if (adjusted >= 0) newMap[ts] = adjusted;
      }
      this._tsItemMap = newMap;
    }
    const window = allItems.slice(offset);
    this._foldedPromptRows = { source: allItems, window };
    return window;
  }

  _extractSuggestion() {
    const { mainAgentSessions } = this.props;
    if (!mainAgentSessions?.length) return null;
    const lastSession = mainAgentSessions[mainAgentSessions.length - 1];
    const msgs = lastSession?.messages;
    if (!Array.isArray(msgs) || msgs.length === 0) return null;
    // 只有 SUGGESTION MODE 请求的响应才是有效建议
    const lastUserMsg = msgs[msgs.length - 1];
    if (lastUserMsg?.role !== 'user') return null;
    const userContent = lastUserMsg.content;
    const hasSuggestionMode = Array.isArray(userContent)
      ? userContent.some(b => b.type === 'text' && /^\[SUGGESTION MODE:/i.test((b.text || '').trim()))
      : typeof userContent === 'string' && /^\[SUGGESTION MODE:/im.test(userContent.trim());
    if (!hasSuggestionMode) return null;
    const resp = lastSession?.response;
    if (!resp) return null;
    const body = resp.body;
    if (!body) return null;
    const stop = body.stop_reason;
    if (stop !== 'end_turn' && stop !== 'max_tokens') return null;
    const content = body.content;
    if (!Array.isArray(content)) return null;
    for (let i = content.length - 1; i >= 0; i--) {
      if (content[i].type === 'text' && content[i].text?.trim()) {
        return content[i].text.trim();
      }
    }
    return null;
  }

  _updateSuggestion() {
    const text = this._extractSuggestion();
    this.setState({ inputSuggestion: text || null });
  }

  _loadPresets() {
    // 数据从 props 派生 (SettingsContext 集中 fetch);未 ready 时静默返回,
    // componentDidUpdate 监听 props.preferences 后重试。
    const data = this.props.preferences;
    if (!data) return;
    const dismissed = Array.isArray(data.dismissedBuiltinPresets) ? new Set(data.dismissedBuiltinPresets) : new Set();
    let items = [];
    if (Array.isArray(data.presetShortcuts)) {
      items = data.presetShortcuts.map((item, i) => {
        if (typeof item === 'string') return { id: Date.now() + i, teamName: '', description: item };
        return { id: Date.now() + i, teamName: item.teamName || '', description: item.description || '',
          ...(item.builtinId ? { builtinId: item.builtinId } : {}), ...(item.modified ? { modified: true } : {}) };
      });
    }
    const existingBuiltinIds = new Set(items.filter(i => i.builtinId).map(i => i.builtinId));
    for (const bp of BUILTIN_PRESETS) {
      if (dismissed.has(bp.builtinId) || existingBuiltinIds.has(bp.builtinId)) continue;
      items.unshift({ id: Date.now() + Math.random(), builtinId: bp.builtinId, teamName: bp.teamName, description: bp.description });
    }
    const customExperts = Array.isArray(data.customUltraplanExperts) ? data.customUltraplanExperts : [];
    const expertOrder = Array.isArray(data.ultraplanExpertOrder) ? data.ultraplanExpertOrder : [];
    const expertHidden = Array.isArray(data.ultraplanExpertHidden) ? data.ultraplanExpertHidden : [];
    const next = {
      presetItems: items,
      customUltraplanExperts: customExperts,
      ultraplanExpertOrder: expertOrder,
      ultraplanExpertHidden: expertHidden,
    };
    // 若当前选中的变体已不可见（被另一端删除 / 隐藏），回退到首个可见专家（无可见则 codeExpert）。
    // 与 TerminalPanel._loadPresetShortcuts 同款语义。
    const current = this.state.ultraplanVariant;
    const visible = visibleExpertKeys(customExperts, expertOrder, expertHidden);
    if (typeof current === 'string' && !visible.includes(current)) {
      next.ultraplanVariant = visible[0] || 'codeExpert';
    }
    this.setState(next);
  }

  // 清空上下文的直接执行体（无确认弹层）：移动端菜单项经 Modal.confirm 包装调用；
  // 桌面输入栏独立按钮由 ChatInputBar 的 Popconfirm（与终端工具栏同款气泡）确认后调用。
  _doClearContext = () => {
    const textarea = this._inputRef.current;
    if (!textarea) return;
    textarea.value = '/clear';
    // /clear 不应被「上传缓发」卡住:先撤销缓发 + 清空上传占位(并 revoke url),
    // setState 提交后再发 → handleInputSend 守卫看到 uploadingItems 为空,不会 defer。
    this._clearDeferSend();
    for (const u of this.state.uploadingItems) { if (u.previewUrl) { try { URL.revokeObjectURL(u.previewUrl); } catch {} } }
    this.setState({ inputEmpty: false, pendingImages: [], pendingQuotes: [], uploadingItems: [] }, () => this.handleInputSend());
    this.props.onClearContextOptimistic?.();
  };

  handlePresetSend = (description) => {
    if (!description) return;
    const textarea = this._inputRef.current;
    if (textarea) {
      textarea.value = description;
      resizeChatTextarea(textarea, { focused: true });
      this.setState({ inputEmpty: false });
      textarea.focus();
    } else if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      // 终端模式下没有 textarea，直接通过 PTY 发送。
      // 用 bracket-paste 包裹避免 description 含 `/` `!` `\t` 等被 Ink TUI 当特殊键解析。
      this._sendBracketPasteSequential(description, {
        onFailure: () => message.error(t('ui.sendFailed')),
      });
    }
  };

  // ─── UltraPlan handlers ─────────────────────────────────
  _handleUltraplanSend = () => {
    const originalPrompt = this.state.ultraplanPrompt;
    const originalFiles = this.state.ultraplanFiles;
    const originalModalOpen = this.state.ultraplanModalOpen;
    const originalPopoverOpen = this.state.ultraplanPopoverOpen;
    const trimmed = this.state.ultraplanPrompt.trim();
    if (!trimmed && this.state.ultraplanFiles.length === 0) return;
    const filePaths = this.state.ultraplanFiles.map(f => `"${f.path}"`).join(' ');
    const userInput = filePaths ? (trimmed ? `${filePaths} ${trimmed}` : filePaths) : trimmed;
    const variant = this.state.ultraplanVariant;
    let assembled;
    if (typeof variant === 'string' && variant.startsWith('custom:')) {
      const id = variant.slice('custom:'.length);
      const item = this.state.customUltraplanExperts.find(e => e.id === id);
      if (!item) return;
      assembled = buildLocalUltraplan(userInput, 'custom', undefined, item.content);
    } else {
      assembled = buildLocalUltraplan(userInput, variant);
    }
    if (!assembled) return;

    // WS 断开时不直接丢消息：把 assembled 写回 textarea 作草稿，让用户能手动重试。
    // 不设 pendingInput（没真发出去，不该显示 optimistic bubble）。
    const wsOpen = this._inputWs && this._inputWs.readyState === WebSocket.OPEN;
    if (!wsOpen) {
      const ta = this._inputRef.current;
      if (ta) {
        ta.value = assembled;
        resizeChatTextarea(ta, { focused: document.activeElement === ta });
      }
      this.setState({
        ultraplanModalOpen: false,
        ultraplanPopoverOpen: false,
        ultraplanPrompt: '',
        ultraplanVariant: 'codeExpert',
        ultraplanFiles: [],
        inputEmpty: ta ? !assembled : true,
      }, () => {
        if (ta) ta.focus();
      });
      return;
    }

    const pendingRecord = this._createPendingInputRecord(assembled, userInput, 'ultraplan');
    this.setState(prev => ({
      ultraplanModalOpen: false,
      ultraplanPopoverOpen: false,
      ultraplanPrompt: '',
      ultraplanVariant: 'codeExpert',
      ultraplanFiles: [],
      pendingInputs: [...prev.pendingInputs, pendingRecord],
      inputSuggestion: null,
    }), () => {
      if (this.props.sdkMode) {
        if (!sendTerminalSocketMessage(this._inputWs, { type: 'sdk-user-message', text: assembled, requestId: pendingRecord.id })) {
          this.setState(prev => ({
            ultraplanModalOpen: originalModalOpen,
            ultraplanPopoverOpen: originalPopoverOpen,
            ultraplanPrompt: originalPrompt,
            ultraplanVariant: variant,
            ultraplanFiles: originalFiles,
            pendingInputs: removePendingInputsById(prev.pendingInputs, [pendingRecord.id]),
          }));
          message.error(t('ui.sendFailed'));
        } else this._clearSdkErrors();
      } else {
        this._sendBracketPasteSequential(assembled, {
          onFailure: () => {
            this.setState(prev => ({
              ultraplanModalOpen: originalModalOpen,
              ultraplanPopoverOpen: originalPopoverOpen,
              ultraplanPrompt: originalPrompt,
              ultraplanVariant: variant,
              ultraplanFiles: originalFiles,
              pendingInputs: removePendingInputsById(prev.pendingInputs, [pendingRecord.id]),
            }));
            message.error(t('ui.sendFailed'));
          },
        });
      }
      this.scrollToBottom();
    });
  };

  // UltraPlan 文件 / 专家逻辑委托给共享控制器（见 ../utils/ultraplanController）。方法名保持不变，render 零改动。
  _handleUltraplanUpload = (...a) => this._ultraplan.handleUpload(...a);

  _handleUltraplanPaste = (...a) => this._ultraplan.handlePaste(...a);

  _handleUltraplanRemoveFile = (...a) => this._ultraplan.handleRemoveFile(...a);

  // UltraPlanModal pointerup 时回调 —— 一次性 setState + 写双 localStorage key。
  // 拖拽期 UltraPlanModal 已直接改 DOM style,这里只负责落盘 + 下次打开恢复。
  _handleUltraplanModalSizeChange = (size) => {
    if (!size) return;
    this.setState({ ultraplanModalSize: size });
    _writeUltraplanModalSize(size);
  };

  _openCustomUltraplanEditor = (item) => {
    if (isMobile) {
      // 移动端：打开专家编辑器时关闭父 UltraPlan 弹窗，避免两层 modal 叠加遮挡。
      // 用快照记录原本的打开状态，close 时按实际状态恢复——防御未来非 UltraPlan 路径调用。
      this.setState(prev => ({
        customUltraplanEditOpen: true,
        customUltraplanEditing: item || null,
        _ultraplanWasOpenBeforeEdit: prev.ultraplanModalOpen,
        ultraplanModalOpen: false,
      }));
      return;
    }
    // 桌面 popover 路径与终端逐字一致：编辑器打开不收面板，
    // 靠 _ultraplanPopoverOnOpenChange 守卫拦编辑器 mask 的外部点击
    this.setState({ customUltraplanEditOpen: true, customUltraplanEditing: item || null });
  };

  _closeCustomUltraplanEditor = () => {
    if (isMobile) {
      this.setState(prev => ({
        customUltraplanEditOpen: false,
        customUltraplanEditing: null,
        ultraplanModalOpen: !!prev._ultraplanWasOpenBeforeEdit,
        _ultraplanWasOpenBeforeEdit: false,
      }));
      return;
    }
    this.setState({ customUltraplanEditOpen: false, customUltraplanEditing: null });
  };

  // 桌面输入栏 UltraPlan 弹层的关闭守卫（与 TerminalPanel 的 onOpenChange 同机制）：
  // 编辑器/管理弹窗是 portal Modal，其 mask 对本 Popover 而言是「外部点击」——rc-trigger
  // 的 capture-phase mousedown 早于 rc-dialog 的 bubble click，守卫读到的状态仍为 true，
  // 直接拦掉本次关闭；lightbox / ConfirmRemoveButton 气泡同理。
  _ultraplanPopoverOnOpenChange = (v) => {
    if (!v && (this.state.ultraplanLightbox || this.state.ultraplanConfirming
      || this.state.customUltraplanEditOpen || this.state.ultraplanManagerOpen)) return;
    if (!v) this.setState({ ultraplanPopoverOpen: false });
  };

  _saveCustomUltraplanExpert = (...a) => this._ultraplan.saveExpert(...a);

  _deleteCustomUltraplanExpert = (...a) => this._ultraplan.deleteExpert(...a);

  // 通过 TerminalWsContext 共享单条 ws,本方法接收消息派发。
  // 注:`data` 分支不能省 — _ptyPrompt.appendData → detectPrompt 解析出的 ptyPrompt state 被多处引用
  // (renderDangerApproval / SubAgent 兜底权限面板路由 / handlePlanFeedbackSubmit isDanger 检查 /
  //  _submitViaSequentialQueue 非 danger 类型自检 等)。合并 ws 后 ChatView 仍需要这条解析路径,
  // CPU 开销保留,但网络层 1 条 ws 是仍有收益(改前 2 条同时收同一份 PTY 流)。
  _onTerminalWsMessage = (msg) => {
    try {
      if (msg.type === 'sdk-agent-snapshot') {
        if (this._unmounted || !Array.isArray(msg.agents)) return;
        const instance = new URLSearchParams(window.location.search).get('instance');
        if (instance !== null && msg.instanceKey !== instance) return;
        const agents = msg.available === false ? [] : msg.agents.filter(agent => agent
          && typeof agent.taskId === 'string' && ['pending', 'in_progress'].includes(agent.status)
          && (agent.createdAt == null || Number.isFinite(agent.createdAt)));
        this.setState({ sdkAgentSnapshot: { sessionId: msg.sessionId || null, agents } });
        return;
      }
      if (typeof msg.id === 'string' && msg.id.startsWith('native_')) {
        if (this._unmounted) return;
        const instance = new URLSearchParams(window.location.search).get('instance');
        if (instance !== null && msg.instanceKey !== instance) return;
      }
      if (msg.type === 'sdk-task-snapshot') {
        if (this._unmounted || !Array.isArray(msg.tasks)) return;
        const instance = new URLSearchParams(window.location.search).get('instance');
        if (instance !== null && msg.instanceKey !== instance) return;
        const tasks = msg.tasks.filter(task => task && typeof task.taskId === 'string'
          && typeof task.subject === 'string'
          && ['pending', 'in_progress', 'completed', 'failed'].includes(task.status));
        this.setState({ sdkTaskSnapshot: { sessionId: msg.sessionId || null, tasks } });
        return;
      }
      if (msg.type === 'queue-edit-result') {
        const instance = new URLSearchParams(window.location.search).get('instance');
        if (this._unmounted || (instance !== null && msg.instanceKey !== instance)
          || !this._queueEditRequest || msg.requestId !== this._queueEditRequest || msg.id !== this.state.queueEdit?.id) return;
        if (msg.ok) this._closeQueueEdit();
        else this._rejectQueueEdit();
        return;
      }
      if ((msg.type === 'queue-state' && msg.transport === 'pty')
        || ['queue-message-accepted', 'queue-rejected'].includes(msg.type)) {
        const instance = new URLSearchParams(window.location.search).get('instance');
        if (instance !== null && msg.instanceKey !== instance) return;
        if (msg.type === 'queue-state') {
          if (!Array.isArray(msg.items)) return;
          this._sdkCompactingThreadId = msg.operation === 'compact' && typeof msg.sessionId === 'string' ? msg.sessionId : null;
          const items = msg.items.filter(item => typeof item?.id === 'string' && typeof item.text === 'string'
            && Number.isFinite(Number(item.ts)) && ['queued', 'dispatching'].includes(item.status));
          this.setState(prev => ({ ptyQueuedInputs: items,
            pendingInputs: prev.pendingInputs.filter(record => !items.some(item => item.requestId === record.id)) }));
        } else if (msg.type === 'queue-message-accepted') {
          this.setState(prev => ({ pendingInputs: removePendingInputsById(prev.pendingInputs, [msg.requestId]) }));
        } else {
          if (!msg.requestId && !msg.id) return;
          this._restoreRejectedPtyQueue(msg);
          if (msg.reason === 'full' || msg.reason === 'target-gone' || msg.reason === 'storage' || msg.requestId) {
            message.warning(t(msg.reason === 'full' ? 'ui.chatInput.queueFull'
              : msg.reason === 'target-gone' ? 'ui.chatInput.queueTargetGone' : 'ui.sendFailed'));
          }
        }
        return;
      }
      // The socket may attach before /api/cli-mode finishes. Retain its scoped
      // SDK snapshot now so cold loading cannot discard a parked queue.
      if (['sdk-compact', 'sdk-error', 'sdk-retry-state', 'sdk-slow-upstream', 'sdk-slow-upstream-resolved', 'sdk-message-accepted', 'queue-state'].includes(msg.type)) {
        const instance = new URLSearchParams(window.location.search).get('instance');
        if (instance !== null && msg.instanceKey !== instance) return;
        if (msg.type === 'sdk-message-accepted') {
          if (msg.control === 'compact') {
            this.setState(prev => ({ pendingInputs: prev.pendingInputs.filter(record => record.id !== msg.requestId) }));
            return;
          }
          if (msg.queued && typeof msg.queueId === 'string') this.setState(prev => ({
            pendingInputs: prev.pendingInputs.map(record => record.id === msg.requestId
              ? { ...record, queueId: msg.queueId } : record),
          }));
          return;
        }
        if (msg.type === 'queue-state') {
          if (!Array.isArray(msg.items)) return;
          this._sdkCompactingThreadId = msg.operation === 'compact' && typeof msg.sessionId === 'string' ? msg.sessionId : null;
          const items = msg.items.filter(item => typeof item?.id === 'string' && typeof item.text === 'string'
            && Number.isFinite(new Date(item.ts).getTime()) && ['queued', 'dispatching'].includes(item.status));
          const epoch = typeof msg.epoch === 'string' ? msg.epoch : null;
          const active = msg.activeInput;
          const validActive = epoch && active && typeof active.id === 'string' && typeof active.text === 'string'
            && typeof active.timestamp === 'string' && Number.isFinite(Date.parse(active.timestamp));
          this.setState(prev => {
            let pendingInputs = prev.pendingInputs.filter(record =>
              (!record.sdkActiveEpoch || record.sdkActiveEpoch === epoch)
              && (!record.sdkActiveId || (validActive && record.sdkActiveId === active.id))
              && !items.some(item => item.id === record.queueId || item.requestId === record.id)
              && !(validActive && active.requestId === record.id));
            if (validActive && epoch && !active.retryOf && !pendingInputs.some(record => record.sdkActiveId === active.id)) {
              const parsed = parseUltraplanPrompt(active.text);
              pendingInputs = [...pendingInputs, { ...createPendingInputRecord({
                id: `sdk-active-${epoch}-${active.id}`, wireText: active.text,
                displayText: parsed?.displayText ?? active.text, kind: parsed ? 'ultraplan' : null,
                createdAt: active.timestamp,
              }), sdkActiveId: active.id, sdkActiveEpoch: epoch, serverTimestamp: active.timestamp }];
            }
            const optimisticQueueMessages = reconcileOptimisticQueueMessages(
              prev.optimisticQueueMessages.filter(item => item.epoch === epoch).map(pending =>
                items.some(item => item.id === pending.id && item.status === 'dispatching') ? { ...pending, dispatchingSeen: true } : pending),
              this.props.mainAgentSessions, items, this._queueViewScope(),
              { allowTextAck: this.props.sessionUpperBoundTs == null });
            // An ordinary turn has a durable queue-active identity. Replayed frames
            // for that same turn must leave a later compaction notice visible.
            const activeTurn = validActive ? JSON.stringify([epoch, active.id]) : prev.sdkCompactNoticeTurn;
            return { sdkQueuedInputs: items, sdkQueuePaused: msg.paused === true, sdkCompacting: msg.operation === 'compact',
              sdkQueueEpoch: epoch, pendingInputs, optimisticQueueMessages, sdkCompactNoticeTurn: activeTurn,
              sdkCompactNotices: activeTurn !== prev.sdkCompactNoticeTurn ? [] : prev.sdkCompactNotices };
          }, () => { if (!this.state.optimisticQueueMessages.length) this._clearOptimisticQueueSweepTimer(); });
          return;
        }
        const rejected = this.state.pendingInputs.find(record => record.id === msg.requestId);
        if (rejected) this._restoreUnsentInput(rejected.wireText, rejected.id);
      }
      if (msg.type === 'sdk-compact') {
        if (this._unmounted) return;
        this.setState(prev => ({
          sdkCompactNotices: [...(prev.sdkCompactNotices || []), {
            ts: Date.now(), trigger: msg.trigger || null,
            preTokens: msg.preTokens ?? null, postTokens: msg.postTokens ?? null,
          }].slice(-10),
        }));
        return;
      }
      if (msg.type === 'sdk-error') {
        if (this._unmounted) return;
        if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
        const detail = String(msg.message || '');
        message.error(t('ui.sdkError', { detail }));
        const ts = Date.now();
        this.setState(prev => {
          const kept = (prev.sdkErrors || []).filter(e => e.message !== detail);
          const prevEntry = (prev.sdkErrors || []).find(e => e.message === detail);
          return { sdkRetry: null, sdkErrors: [...kept.map(e => e.recovering ? { ...e, recovering: false } : e), {
            message: detail, ts, count: (prevEntry?.count || 0) + 1,
            turnId: typeof msg.turnId === 'string' ? msg.turnId : null, retryable: msg.retryable === true,
            apiStatus: typeof msg.apiStatus === 'number' ? msg.apiStatus : null, code: msg.code || null,
          }].slice(-3) };
        });
        return;
      }
      if (msg.type === 'sdk-slow-upstream') {
        // Proxy-side advisory: a non-utility LLM request has been waiting past
        // the slow threshold for ANY upstream byte. Both retry layers are
        // legitimately idle here (CLI retries a settled failure; the proxy
        // retries a settled response) — without this frame the user only sees a
        // bare spinner for minutes (review: the 164s ECONNRESET turn).
        if (this._unmounted) return;
        // Track by requestId (fallback to a synthetic key when absent) so
        // concurrent slow requests don't clobber a single shared toast and a
        // resolve only clears its own (review P2-1).
        const rid = msg.requestId || `anon-${msg.cwd || ''}`;
        const startedAt = Date.now() - Math.max(0, Number.isFinite(msg.waitingMs) ? msg.waitingMs : 0);
        this._slowUpstreamPending.set(rid, { startedAt });
        this._renderSlowUpstreamToast();
        this._armSlowUpstreamTick();
        return;
      } else if (msg.type === 'sdk-slow-upstream-resolved') {
        if (this._unmounted) return;
        const rid = msg.requestId || `anon-${msg.cwd || ''}`;
        this._slowUpstreamPending.delete(rid);
        if (this._slowUpstreamPending.size === 0) {
          this._stopSlowUpstreamTick();
          try { message.destroy('sdk-slow-upstream'); } catch {}
        } else {
          this._renderSlowUpstreamToast();
        }

        return;
      }
      if (msg.type === 'sdk-retry-state') {
        // 502/retry lifecycle: the CLI's own retry (retrying) → manual [retry] click
        // (recovering) → success (recovered) or a refusal (rejected). Cleanup matches by
        // retryOf = the FAILED turn's id (never the new turn's id), so a retry's success
        // clears the failed row's progress/button.
        if (this._unmounted) return;
        if (msg.phase === 'retrying') {
          if (typeof msg.error !== 'string' || !msg.error || typeof msg.turnId !== 'string') return;
          this.setState({ sdkRetry: { phase: 'retrying', turnId: msg.turnId, retryOf: msg.retryOf || null, error: msg.error } });
          // Re-arm the fallback so a retried turn that never resolves can't leave the
          // progress line up forever (and a fresh window can't be wiped by an OLD timer).
          this._armSdkRetryReset();
        } else if (msg.phase === 'recovering') {
          this.setState(prev => ({
            sdkRetry: { phase: 'recovering', retryOf: msg.retryOf || null, turnId: msg.turnId || null },
            sdkErrors: (prev.sdkErrors || []).map(e => (msg.retryOf && e.turnId === msg.retryOf) ? { ...e, recovering: true } : e),
          }));
          this._armSdkRetryReset();
        } else if (msg.phase === 'recovered') {
          const current = this.state.sdkRetry;
          if (current && ![current.turnId, current.retryOf].some(id => id && (id === msg.turnId || id === msg.retryOf))) return;
          if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
          this.setState(prev => ({
            sdkRetry: null,
            // Clear ONLY the failed turn's row (retryOf). A missing retryOf must NOT
            // wipe every retryable row.
            sdkErrors: (prev.sdkErrors || []).filter(e => !(msg.retryOf && e.retryable && e.turnId === msg.retryOf)),
          }));
        } else if (msg.phase === 'rejected') {
          const current = this.state.sdkRetry;
          if (current && ![current.turnId, current.retryOf].some(id => id && (id === msg.turnId || id === msg.retryOf))) return;
          if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
          this.setState(prev => ({
            sdkRetry: null,
            sdkErrors: (prev.sdkErrors || []).map(e => e.recovering ? { ...e, recovering: false } : e),
          }));
          message.warning(_sdkRetryReasonText(msg.reason));
        }

        return;
      }
      // ask / sdk-ask 类消息交给 AskFlowController；返回 true 表示已处理 → 短路。
      if (this._askFlow.handleWsMessage(msg)) return;
      if (msg.type === 'input-sequential-done') {
        this._settleBracketPasteSequential(msg.seq, msg.ok === true);
      } else if (msg.type === 'data') {
        this._ptyProtocol.acceptData(msg);
      } else if (msg.type === 'stream-sync') {
        this._ptyProtocol.acceptSync(msg);
      } else if (msg.type === 'screen-snapshot') {
        if (this._ptyProtocol.acceptSync(msg) === 'applied') {
          this._ptyPrompt.replaceSnapshot(msg.data || '');
        }
      } else if (msg.type === 'geometry') {
        this._ptyProtocol.acceptGeometry(msg);
      } else if (msg.type === 'transport-gap') {
        if (msg.syncRequested) this._ptyProtocol.expectSync();
        else this._ptyProtocol.requestSync(msg.reason || 'transport-gap');
      } else if (msg.type === 'state') {
        this._ptyProtocol.acceptSync(msg);
      } else if (msg.type === 'exit') {
          this._ptyPrompt.clearPrompt();
        } else if (msg.type === 'sdk-plan-pending') {
          // SDK mode: show plan approval UI
          this.setState({ pendingPlanApproval: { id: msg.id, input: msg.input } });
        } else if (msg.type === 'approval-reviewer-changed') {
          this.props.onApprovalsReviewerSynced?.(msg.approvalsReviewer);
        } else if (msg.type === 'perm-hook-pending') {
          // Queue support: if a permission panel is already showing, queue the new one.
          // Codex auto_review requests are deferred by perm-bridge and never arrive here.
          this.setState(state => {
            if (state.pendingPermission?.id === msg.id || state.permissionQueue.some(item => item.id === msg.id)) return null;
            if (state.pendingPermission) {
              return { permissionQueue: [...state.permissionQueue, { id: msg.id, toolName: msg.toolName, input: msg.input }] };
            }
            return { pendingPermission: { id: msg.id, toolName: msg.toolName, input: msg.input } };
          });
        } else if (msg.type === 'perm-hook-timeout') {
          // No-id legacy timeouts clear this scoped view; addressed terminals
          // match the latest React state, including an uncommitted pending.
          if (msg.id == null) {
            this.setState({ pendingPermission: null, permissionQueue: [] });
            return;
          }
          const permId = String(msg.id);
          this.setState(state => {
            if (state.pendingPermission != null && String(state.pendingPermission.id) === permId) {
              const next = state.permissionQueue[0] || null;
              return { pendingPermission: next, permissionQueue: state.permissionQueue.slice(1) };
            }
            const nextQueue = state.permissionQueue.filter(p => String(p.id) !== permId);
            return nextQueue.length === state.permissionQueue.length ? null : { permissionQueue: nextQueue };
          });
        } else if (msg.type === 'perm-hook-resolved') {
          // 另一端已审批，清除本端面板 or remove from queue
          if (msg.id == null) return;
          const permId = String(msg.id);
          this.setState(state => {
            if (state.pendingPermission != null && String(state.pendingPermission.id) === permId) {
              const next = state.permissionQueue[0] || null;
              return { pendingPermission: next, permissionQueue: state.permissionQueue.slice(1) };
            }
            const nextQueue = state.permissionQueue.filter(p => String(p.id) !== permId);
            return nextQueue.length === state.permissionQueue.length ? null : { permissionQueue: nextQueue };
          });
        } else if (msg.type === 'sdk-plan-resolved') {
          if (msg.id == null) return;
          const planId = String(msg.id);
          this.setState(state => (
            state.pendingPlanApproval != null && String(state.pendingPlanApproval.id) === planId
              ? { pendingPlanApproval: null }
              : null
          ));
        } else if (msg.type === 'image-upload-notify') {
          // 另一个视图/设备上传了图片，同步到本端 pendingImages
          this._addPendingImage(msg.path, msg.source);
        } else if (msg.type === 'image-remove-notify') {
          // 另一端删除了预览中的文件，同步移除
          if (msg.path) {
            this.setState(prev => {
              const next = prev.pendingImages.filter(img => img.path !== msg.path);
              if (next.length === prev.pendingImages.length) return null;
              return { pendingImages: next };
            });
          }
        }
    } catch (e) { reportSwallowed('ws.terminal-msg', e, { msgType: msg?.type }); }
  };

  // ws 状态变更监听:close 时清残留审批面板(原 _inputWs.onclose 行为);Provider 内部已自动 2s 重连。
  // 'open' 的 ask 相关恢复逻辑（重发 _pendingCancelIds + 拉 /api/pending-asks）已搬到 AskFlowController.onWsOpen。
  _onTerminalWsState = (state) => {
    if (state === 'open') {
      this._clearSlowUpstreamToast();
      this._askFlow.onWsOpen();
      return;
    }
    if (state !== 'close') return;
    this._clearSlowUpstreamToast();
    this._lastPtyQueueAction = null;
    this._clearOptimisticQueueSweepTimer();
    this.setState(prev => ({ optimisticQueueMessages: [], ptyQueuedInputs: [], pendingInputs: prev.pendingInputs.map(record => record.queuePending ? { ...record, queuePending: false } : record) }));
    this.setState({ sdkTaskSnapshot: { sessionId: null, tasks: [] },
      sdkAgentSnapshot: { sessionId: null, agents: [] }, activeAgentsBarVisible: false });
    this._failPendingSequentialInputs();
    this._ptyProtocol.resetConnection();
    this._ptyPrompt.resetStream();
    if (this.state.pendingPtyPlan?.id) {
      this._resolvedPlanIds.add(this.state.pendingPtyPlan.id);
    }
    // Drain Electron pendingByTab[tabId].ask Map：清 askQueue 时每条都得逐条 notifyAskResolved，
    // 否则 dock badge / flashFrame 状态不归零。镜像 componentWillUnmount drain 模式 +
    // per-item try-catch 防单条 IPC throw 中断后续。
    try {
      if (typeof window !== 'undefined' && window.tabBridge?.notifyAskResolved) {
        const tabId = this.props.ownTabId ?? null;
        if (this.state.pendingAsk) {
          try { window.tabBridge.notifyAskResolved({ id: this.state.pendingAsk.id, tabId }); } catch {}
        }
        for (const q of (this.state.askQueue || [])) {
          try { window.tabBridge.notifyAskResolved({ id: q.id, tabId }); } catch {}
        }
      }
    } catch {}
    if (this.state.pendingPermission || this.state.pendingPlanApproval || this.state.pendingAsk
        || this.state.pendingPtyPlan || this.state.askQueue?.length) {
      this.setState({ pendingPermission: null, permissionQueue: [], pendingPlanApproval: null, pendingAsk: null, askQueue: [], askMetaMap: {}, pendingPtyPlan: null });
    }
    // ask 实例 flag 由控制器 reset（state 键已在上面那条合并 setState 里清）
    this._askFlow.resetAskFlagsOnClose();
  };

  // ── 「Plan 自动审批」：plan 提交后短倒计时，到点自动选中批准项；期间可取消 ──────────────
  // 倒计时跑在 ChatView（稳定单例，持有 ws / _promptSubmitting / _resolvedPlanIds 守卫与批准入口），
  // 仅把剩余秒数与取消回调下发给 inline 卡片显示。仅 cliMode(PTY) 路径，SDK 模式不接入。
  _startPlanAutoApprove = (planId) => {
    if (this._planAutoTimer) return;                                   // 已在倒计时
    const seconds = this.props.planAutoApproveSeconds;                 // 0=关 / N=N 秒倒计时 / -1=立即
    if (!this.props.cliMode || !seconds) return;                       // 0/undefined → 关闭
    if (!planId || this._planAutoCancelled.has(planId)) return;        // 已被用户取消的 plan 不再重启
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;               // ws 未就绪 → 不启动（避免空发）
    if (seconds === AUTO_APPROVE_INSTANT) { this._firePlanAutoApprove(planId); return; } // 立即批准，无倒计时
    let remaining = seconds;
    this.setState({ planAutoApproveCountdown: remaining });
    this._planAutoTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        this._clearPlanAutoApprove();
        this._firePlanAutoApprove(planId);
      } else {
        this.setState({ planAutoApproveCountdown: remaining });
      }
    }, 1000);
  };

  _clearPlanAutoApprove = () => {
    if (this._planAutoTimer) { clearInterval(this._planAutoTimer); this._planAutoTimer = null; }
    if (!this._unmounted && this.state.planAutoApproveCountdown != null) {
      this.setState({ planAutoApproveCountdown: null });
    }
  };

  _firePlanAutoApprove = (planId) => {
    // 到点再校验一次：仍是同一个 pending plan、未被取消、ws 仍开。
    if (this.state.pendingPtyPlan?.id !== planId) return;
    if (this._planAutoCancelled.has(planId)) return;
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // 选批准项：优先用检测到的 plan prompt 选项做文本匹配，否则回退 option 1（与卡片按钮判定一致）。
    const planPrompt = this.state.ptyPromptHistory.slice().reverse().find(p => isPlanApprovalPrompt(p) && p.status === 'active');
    const approveNum = pickPlanApproveOptionNumber(planPrompt?.options || []);
    this.handlePromptOptionClick(approveNum);  // 复用同一入口：自带 _promptSubmitting / ws / _resolvedPlanIds 守卫
  };

  // 用户在倒计时期间点「取消」：记下该 plan id 不再重启，并停掉倒计时（保持待手动审批）。
  cancelPlanAutoApprove = () => {
    const id = this.state.pendingPtyPlan?.id;
    if (id) this._planAutoCancelled.add(id);
    this._clearPlanAutoApprove();
  };

  handlePromptOptionClick = (number) => {
    if (this._promptSubmitting) return;
    if (this.props.sdkMode) return;
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // ptyPrompt 可能为 null（plan 卡片渲染后 PTY prompt 尚未检测到），
    // 回退到 ptyPromptHistory 中最近的 active prompt，或构造默认 prompt（光标在第1项）
    let prompt = this.state.ptyPrompt;
    if (!prompt) {
      prompt = this.state.ptyPromptHistory.slice().reverse().find(p => p.status === 'active')
        || { options: Array.from({ length: Math.max(number, 3) }, (_, i) => ({ number: i + 1, selected: i === 0 })) };
    }
    this._promptSubmitting = true;

    // Codex TUI 使用 Ink SelectInput，需要用箭头键移动光标再回车
    const options = prompt.options;
    const targetIdx = options.findIndex(o => o.number === number);
    let currentIdx = options.findIndex(o => o.selected);
    if (currentIdx < 0) currentIdx = 0;

    const diff = targetIdx - currentIdx;
    const arrowKey = diff > 0 ? '\x1b[B' : '\x1b[A';
    const steps = Math.abs(diff);

    const sendStep = (i) => {
      if (i < steps) {
        ws.send(JSON.stringify({ type: 'input', data: arrowKey }));
        setTimeout(() => sendStep(i + 1), 30);
      } else {
        setTimeout(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'input', data: '\r' }));
          }
        }, 50);
      }
    };
    sendStep(0);

    // 标记历史中最后一个 active 为 answered
    this._ptyPrompt.setCurrent(null);
    // 用户已提交本轮 plan：把当前 pendingPtyPlan.id 加入 _resolvedPlanIds，
    // 防 PTY 答案到 JSONL 之间的窗口期 CDU 把 modal 重弹（lpid 仍指向同一 id 直到 tool_result 写入 planApprovalMap）。
    if (this.state.pendingPtyPlan?.id) {
      this._resolvedPlanIds.add(this.state.pendingPtyPlan.id);
    }
    this.setState(state => {
      const history = state.ptyPromptHistory.slice();
      const last = history[history.length - 1];
      if (last && last.status === 'active') {
        history[history.length - 1] = { ...last, status: 'answered', selectedNumber: number };
      }
      // Atomic clear of pendingPtyPlan so the global modal closes in lockstep with the inline state.
      return { ptyPrompt: null, ptyPromptHistory: history, pendingPtyPlan: null };
    });
    this._ptyPrompt.resetBufferAfterSubmit();
    setTimeout(() => { this._promptSubmitting = false; }, 500);
  };

  // Shift the next queued permission request into active position
  // 权限审批委托给 PermissionController（见 ./controllers/permissionController）。方法名不变，render/cDU 引用不动。
  handlePermissionAllow = (id) => this._permission.allow(id);
  handlePermissionAllowSession = (id) => this._permission.allowSession(id);
  handlePermissionDeny = (id) => this._permission.deny(id);

  handlePlanApprove = (id) => {
    const ws = this._inputWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'sdk-plan-answer', id, approve: true }));
    }
    this.setState({ pendingPlanApproval: null });
  };

  handlePlanReject = (id, feedback) => {
    const ws = this._inputWs;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'sdk-plan-answer', id, approve: false, feedback: feedback || '' }));
    }
    this.setState({ pendingPlanApproval: null });
  };

  handlePlanFeedbackSubmit = (number, text) => {
    if (this.props.sdkMode) return;
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    let prompt = this.state.ptyPrompt;
    if (!prompt) {
      prompt = this.state.ptyPromptHistory.slice().reverse().find(p => p.status === 'active')
        || { options: Array.from({ length: Math.max(number, 3) }, (_, i) => ({ number: i + 1, selected: i === 0 })) };
    }

    const options = prompt.options;
    const targetIdx = options.findIndex(o => o.number === number);
    let currentIdx = options.findIndex(o => o.selected);
    if (currentIdx < 0) currentIdx = 0;
    const diff = targetIdx - currentIdx;
    const arrowKey = diff > 0 ? '\x1b[B' : '\x1b[A';
    const steps = Math.abs(diff);

    const sendStep = (i) => {
      if (i < steps) {
        ws.send(JSON.stringify({ type: 'input', data: arrowKey }));
        setTimeout(() => sendStep(i + 1), 30);
      } else {
        // 回车选中选项
        setTimeout(() => {
          ws.send(JSON.stringify({ type: 'input', data: '\r' }));
          // 轮询等待 CLI 进入文本输入模式（buffer 变化说明已响应）
          const startBuf = this._ptyPrompt.getBuffer();
          let attempts = 0;
          const poll = () => {
            attempts++;
            if (attempts > 20 || this._ptyPrompt.getBuffer() !== startBuf) {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'input', data: text }));
                setTimeout(() => {
                  ws.send(JSON.stringify({ type: 'input', data: '\r' }));
                }, 50);
              }
              return;
            }
            setTimeout(poll, 100);
          };
          setTimeout(poll, 100);
        }, 50);
      }
    };
    sendStep(0);

    this._ptyPrompt.setCurrent(null);
    // 用户已提交 plan + feedback：守 modal 不被 CDU 重弹（同 handlePromptOptionClick 注释）
    if (this.state.pendingPtyPlan?.id) {
      this._resolvedPlanIds.add(this.state.pendingPtyPlan.id);
    }
    this.setState(state => {
      const history = state.ptyPromptHistory.slice();
      const last = history[history.length - 1];
      if (last && last.status === 'active') {
        history[history.length - 1] = { ...last, status: 'answered', selectedNumber: number };
      }
      // Atomic clear of pendingPtyPlan — modal closes together with inline state.
      return { ptyPrompt: null, ptyPromptHistory: history, pendingPtyPlan: null };
    });
    this._ptyPrompt.resetBufferAfterSubmit();
  };

  // 委托 → AskFlowController（handleAskCancel 是 public 入口：bubble handlers + ChatMessage props 引用）
  handleAskCancel = (askId, reason, sdkRequestId) => this._askFlow.handleAskCancel(askId, reason, sdkRequestId);
  handleAskAutoCancel = (askId, sdkRequestId) => this._askFlow.handleAskAutoCancel(askId, sdkRequestId);

  /**
   * Send queued user message after ack received (or 500ms timeout best effort).
   * Extracted from handleInputSend so handleInputSend can short-circuit with ack-wait
   * when there's a pending ask to cancel first.
   *
   * skipUiState=true 用于 typed-interrupt 路径 — handleInputSend 已经先 setState pendingInput
   * 给用户即时反馈，flush 时不再重复 setState 浪费一次 commit + scrollToBottom 双触发。
   */
  _restoreUnsentInput = (text, pendingId) => {
    if (this._unmounted || !pendingId || !this.state.pendingInputs.some(record => record.id === pendingId)) return;
    const textarea = this._inputRef.current;
    if (!textarea) return; // The pending bubble retains the full unsent text.
    textarea.value = textarea.value ? `${text}\n\n${textarea.value}` : text;
    resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
    this.setState(prev => ({ inputEmpty: false,
      pendingInputs: removePendingInputsById(prev.pendingInputs, [pendingId]) }));
  };

  _queueInputs = () => this.props.sdkMode ? this.state.sdkQueuedInputs : this.state.ptyQueuedInputs;

  _restoreRejectedPtyQueue = (msg) => {
    const action = this._lastPtyQueueAction?.id === msg.id ? this._lastPtyQueueAction : null;
    const ownRequest = typeof msg.requestId === 'string' && msg.requestId.startsWith(`pending-${this._pendingInputPrefix}-`);
    const candidate = this._createPendingInputRecord('');
    let restore = null;
    this.setState(prev => {
      const pending = prev.pendingInputs.find(record => record.id === msg.requestId && record.queuePending);
      const text = pending?.wireText || ((action || ownRequest) && (msg.text || action?.text));
      if (!text) return null;
      const record = pending || { ...candidate, wireText: text, displayText: text };
      restore = { text, record };
      return { pendingInputs: pending
        ? prev.pendingInputs.map(item => item.id === record.id ? { ...item, queuePending: false } : item)
        : [...prev.pendingInputs, record] };
    }, () => { if (restore) this._restoreUnsentInput(restore.text, restore.record.id); });
    if (action) this._lastPtyQueueAction = null;
  };

  _openQueueEdit = item => {
    if (item.status === 'dispatching' || this._queueEditRequest) return;
    const parsed = parseQueuedPromptForEdit(item.text, { customExperts: this.state.customUltraplanExperts });
    this.setState({ queueEdit: { id: item.id, previousText: item.text, parsed }, queueEditSaving: false });
  };

  _closeQueueEdit = () => {
    clearTimeout(this._queueEditTimer);
    this._queueEditRequest = null;
    this.setState({ queueEdit: null, queueEditSaving: false });
  };

  _rejectQueueEdit = () => {
    clearTimeout(this._queueEditTimer);
    this._queueEditRequest = null;
    this.setState({ queueEditSaving: false });
    message.warning(t('ui.chatInput.queueEditFailed'));
  };

  _saveQueueEdit = draft => {
    const edit = this.state.queueEdit;
    if (!edit || this._queueEditRequest) return;
    const text = buildEditedQueueText(draft);
    if (!text) { message.warning(t('ui.chatInput.queueEditEmpty')); return; }
    if (text.length > QUEUE_EDIT_MAX_LEN) {
      message.warning(t('ui.chatInput.queueEditTooLong', { max: QUEUE_EDIT_MAX_LEN }));
      return;
    }
    const requestId = this._nextSequentialInputSeq();
    if (!sendTerminalSocketMessage(this._inputWs, { type: 'queue-edit', id: edit.id, text,
      previousText: edit.previousText, requestId })) {
      this._rejectQueueEdit();
      return;
    }
    this._queueEditRequest = requestId;
    this._queueEditTimer = setTimeout(this._rejectQueueEdit, 5000);
    this.setState({ queueEditSaving: true });
  };

  _renderQueueBubbles = () => this._queueInputs().map(item => {
    const summary = summarizeQueuedPromptForDisplay(item.text, { customExperts: this.state.customUltraplanExperts });
    const fileSrc = path => apiUrl(`/api/file-raw?path=${encodeURIComponent(path)}`);
    return (
      <div className={`${styles.queueBubble} ${item.status === 'dispatching' ? styles.queueBubbleDispatching : ''} ${item.restored ? styles.queueBubbleRestored : ''}`}
        key={item.id} aria-busy={item.status === 'dispatching'}>
        {item.restored && (
          <span
            className={`${styles.queueBubbleRestoredChip} ${item.restoredUncertain ? styles.queueBubbleRestoredUncertain : ''}`}
            title={t(item.restoredUncertain ? 'ui.chatInput.queueRestoredUncertain' : 'ui.chatInput.queueRestored')}
          >{t(item.restoredUncertain ? 'ui.chatInput.queueRestoredUncertain' : 'ui.chatInput.queueRestored')}</span>
        )}
        {summary.isUltraplan && (
          <span className={styles.queueBubbleTypeTagUltraplan}>[{t('ui.ultraplan')}]</span>
        )}
        {summary.attachments.length > 0 && (
          <>
            <span className={styles.queueBubbleAttachments}>
              {summary.attachments.slice(0, QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS).map((att, idx) => att.isImage ? (
                <QueueBubbleThumb key={`${item.id}-att-${idx}`} src={fileSrc(att.path)} name={att.name} path={att.path} />
              ) : (
                <span key={`${item.id}-att-${idx}`} className={styles.queueBubbleFileChip} title={att.path}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                  </svg>
                  <span className={styles.queueBubbleFileName}>{att.name}</span>
                </span>
              ))}
            </span>
            {/* The +k chip is a row-level sibling (not inside the clipped strip),
                so it stays visible exactly when the strip overflows. */}
            {summary.attachments.length > QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS && (
              <span
                className={styles.queueBubbleMoreChip}
                title={summary.attachments.slice(QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS).map((a) => a.name).join('\n')}
              >+{summary.attachments.length - QUEUE_BUBBLE_MAX_VISIBLE_ATTACHMENTS}</span>
            )}
          </>
        )}
        <span className={styles.queueBubbleText} title={summary.body || undefined}>{summary.body}</span>
        <button
          type="button"
          className={styles.queueBubbleEdit}
          aria-label={t('ui.chatInput.queueEdit')}
          title={t('ui.chatInput.queueEdit')}
          disabled={item.status === 'dispatching'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => this._openQueueEdit(item)}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
          </svg>
        </button>
        <button type="button" className={styles.queueBubbleRemove}
          aria-label={t('ui.chatInput.queueRemove')} title={t('ui.chatInput.queueRemove')}
          disabled={item.status === 'dispatching'} onMouseDown={event => event.preventDefault()}
          onClick={() => {
            if (item.status === 'dispatching') return;
            if (this.props.sdkMode) this._removeSdkQueuedInput(item.id);
            else if (!sendTerminalSocketMessage(this._inputWs, { type: 'queue-remove', id: item.id })) message.error(t('ui.sendFailed'));
          }}>&times;</button>
        <button type="button" className={styles.queueBubbleSendNow}
          title={this.props.sdkMode ? t('ui.sdkQueue.sendNowHint') : t('ui.chatInput.queueSendNow')}
          disabled={this.props.sdkMode ? this.state.sdkQueuedInputs.some(row => row.status === 'dispatching') : item.status === 'dispatching'}
          onMouseDown={event => event.preventDefault()} onClick={() => {
            if (this.props.sdkMode ? this.state.sdkQueuedInputs.some(row => row.status === 'dispatching') : item.status === 'dispatching') return;
            if (this.props.sdkMode) this._sendSdkQueuedNow(item.id);
            else {
              this._lastPtyQueueAction = { id: item.id, text: item.text };
              if (!sendTerminalSocketMessage(this._inputWs, { type: 'queue-send-now', id: item.id })) message.error(t('ui.sendFailed'));
            }
          }}>
          {t(item.status === 'dispatching' ? 'ui.chatInput.queueDispatching' : 'ui.chatInput.queueSendNow')}
        </button>
      </div>
    );
  });

  // An explicit user send starts a fresh turn: drop the pinned error rows (a retry's
  // own failure re-posts a row). Cleared here — NOT on sdk-session-state 'running' —
  // because the server's queue auto-drain announces running right after the error
  // frame, which would wipe the row before the user ever sees it.
  _clearSdkErrors = () => {
    if (this._sdkRetryResetTimer) { clearTimeout(this._sdkRetryResetTimer); this._sdkRetryResetTimer = null; }
    if ((this.state.sdkErrors || []).length || this.state.sdkRetry) this.setState({ sdkErrors: [], sdkRetry: null });
  };

  // Manual [retry] of a retryable failed turn. Sends sdk-retry-turn to the server; a
  // rejected phase / 15s fallback restores the row's button if the server never answers.
  _handleSdkRetry = (row) => {
    const ws = this._inputWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      try { message.warning(t('ui.sendFailed')); } catch {}
      return;
    }
    this.setState(prev => ({
      sdkRetry: { phase: 'recovering', retryOf: row.turnId || null, turnId: null },
      sdkErrors: (prev.sdkErrors || []).map(e => (e === row || (row.turnId && e.turnId === row.turnId)) ? { ...e, recovering: true } : e),
    }));
    if (!sendTerminalSocketMessage(ws, { type: 'sdk-retry-turn', project: this.props.viewProject || this.props.projectName || undefined, instanceKey: this.props.viewInstance || undefined, turnId: row.turnId || null })) {
      // Roll back ONLY the clicked row (a broadcast 'recovering' on a sibling row must
      // not be un-locked by this send failure).
      try { message.warning(t('ui.sendFailed')); } catch {}
      this.setState(prev => ({ sdkRetry: null, sdkErrors: (prev.sdkErrors || []).map(e => (row.turnId && e.turnId === row.turnId) ? { ...e, recovering: false } : e) }));
      return;
    }
    this._armSdkRetryReset();
  };

  _armSdkRetryReset = () => {
    if (this._sdkRetryResetTimer) clearTimeout(this._sdkRetryResetTimer);
    this._sdkRetryResetTimer = setTimeout(() => {
      this._sdkRetryResetTimer = null;
      if (this._unmounted) return;
      this.setState(prev => ({
        sdkRetry: null,
        sdkErrors: (prev.sdkErrors || []).map(e => e.recovering ? { ...e, recovering: false } : e),
      }));
    }, 15000);
  };

  // Persistent sdk-error rows pinned at the dialogue tail (all three messageList
  // branches render them). One live region for the stack; rows are plain divs.
  // P2-5 a11y: a visually-hidden live region carries a one-line announcement of the
  // LATEST error (always mounted, so the first error is reliably announced; the visible
  // stack itself is not a live region, so recurrences never re-read 3 stack traces).
  _renderSdkErrorAnnouncer = () => {
    const rows = this.state.sdkErrors || [];
    if (!this.props.sdkMode) return null;
    const latest = rows.length ? rows[rows.length - 1] : null;
    return (
      <div className={styles.srOnly} role="status">
        {latest ? t('ui.sdkError', { detail: latest.message }) : ''}
      </div>
    );
  };

  _renderSdkErrors = (emptyState = false) => {
    const rows = this.state.sdkErrors || [];
    const retry = this.state.sdkRetry;
    if (rows.length === 0 && !retry) return null;
    // Codex has no structured retry counters. Display its own notice verbatim in
    // the original progress row; manual continuation uses the original localized label.
    const retryRow = retry ? (
      <div key="sdk-retry" className={styles.sdkRetryRow} role="status">
        {retry.phase === 'recovering'
          ? t('ui.sdkRetry.recovering')
          : retry.error}
      </div>
    ) : null;
    return (
      <div className={emptyState ? `${styles.sdkErrorStack} ${styles.sdkErrorStackEmpty}` : styles.sdkErrorStack}>
        {retryRow}
        {rows.map((row) => {
          const { message: detail, ts, count, turnId, retryable, code, recovering } = row;
          // A row whose retry is in progress is hidden ENTIRELY (error text, [retry]
          // button, timestamp) — only the top recovering/retrying progress line shows.
          // Showing the error beside a "recovering" tag reads as two parallel states.
          // The row reappears only when the retry settles to a failure (recovering reset
          // to false) or is cleared on success.
          if (recovering) return null;
          // A localized code label replaces the raw detail in the visible text, but the
          // raw detail is preserved on title/aria-label for diagnosis.
          const codeKey = code ? `ui.sdkErrorCode.${code}` : null;
          const codeLabel = codeKey && t(codeKey) !== codeKey ? t(codeKey) : null;
          const label = codeLabel || t('ui.sdkError', { detail });
          const showRetry = retryable && turnId;
          return (
            <div key={detail} className={styles.sdkErrorRow} title={detail} aria-label={detail}>
              {label}
              {count > 1 ? <span className={styles.sdkErrorCount}>×{count}</span> : null}
              {showRetry ? (
                <button type="button" className={styles.sdkRetryBtn} onClick={() => this._handleSdkRetry(row)}>
                  {t('ui.sdkRetry.retry')}
                </button>
              ) : null}
              <span className={styles.sdkErrorTs}>{formatHms(new Date(ts))}</span>
            </div>
          );
        })}
      </div>
    );
  };

  _removeSdkQueuedInput = id => {
    if (!sendTerminalSocketMessage(this._inputWs, { type: 'sdk-queue-remove', id })) message.error(t('ui.sendFailed'));
  };

  _sendSdkQueuedNow = id => {
    const item = this.state.sdkQueuedInputs.find(row => row.id === id);
    if (!item || item.status === 'dispatching' || !this.props.sdkMode || this.props.isLocalLog || this.props.sessionUpperBoundTs != null) return;
    if (!sendTerminalSocketMessage(this._inputWs, { type: 'sdk-queue-send-now', id })) { message.error(t('ui.sendFailed')); return; }
    this._clearSdkErrors();
    if (item.restored) return;
    const counts = captureOptimisticQueueTextCounts(this.props.mainAgentSessions || []);
    const optimistic = { id, text: item.text, ts: item.ts || Date.now(), sentAt: Date.now(),
      baselineTextCount: counts[item.text] || 0, epoch: this.state.sdkQueueEpoch, ...this._queueViewScope() };
    this.setState(prev => ({ optimisticQueueMessages: [...prev.optimisticQueueMessages.filter(row => row.id !== id), optimistic] }), () => {
      this.scrollToBottom(); this._scheduleOptimisticQueueSweep();
    });
  };

  _queueViewScope = () => ({ project: this.props.projectName || null,
    instanceKey: new URLSearchParams(window.location.search).get('instance'), attachedSid: this.props.sdkResumeId || null });

  _reconcileOptimisticQueueMessages = () => {
    this.setState(prev => {
      if (!prev.optimisticQueueMessages.length) return null;
      const items = reconcileOptimisticQueueMessages(prev.optimisticQueueMessages, this.props.mainAgentSessions,
        this.state.sdkQueuedInputs, this._queueViewScope(), { allowTextAck: this.props.sessionUpperBoundTs == null });
      return items.length === prev.optimisticQueueMessages.length ? null : { optimisticQueueMessages: items };
    }, () => { if (!this.state.optimisticQueueMessages.length) this._clearOptimisticQueueSweepTimer(); });
  };

  _scheduleOptimisticQueueSweep = () => {
    if (this._unmounted) return;
    if (this._optimisticQueueSweepTimer) return;
    const pending = this.state.optimisticQueueMessages;
    if (!pending || pending.length === 0) return;
    const now = Date.now();
    const earliest = pending.reduce((min, item) => {
      const sentAt = typeof item.sentAt === 'number' ? item.sentAt : now;
      return Math.min(min, sentAt);
    }, now);
    const delay = Math.max(0, earliest + OPTIMISTIC_QUEUE_ACK_TIMEOUT_MS - now);
    this._optimisticQueueSweepTimer = setTimeout(() => {
      this._optimisticQueueSweepTimer = null;
      if (this._unmounted) return;
      this._sweepExpiredOptimisticQueueMessages();
    }, delay);
    if (typeof this._optimisticQueueSweepTimer.unref === 'function') this._optimisticQueueSweepTimer.unref();
  };

  _sweepExpiredOptimisticQueueMessages = (now = Date.now()) => {
    if (this._unmounted) return;
    this.setState((prev) => {
      if (prev.optimisticQueueMessages.length === 0) return null;
      const kept = prev.optimisticQueueMessages.filter((item) => {
        const sentAt = typeof item.sentAt === 'number' ? item.sentAt : now;
        return now - sentAt < OPTIMISTIC_QUEUE_ACK_TIMEOUT_MS;
      });
      if (kept.length === prev.optimisticQueueMessages.length) return null;
      return { optimisticQueueMessages: kept };
    }, () => {
      if (this.state.optimisticQueueMessages.length > 0) this._scheduleOptimisticQueueSweep();
    });
  };

  _clearOptimisticQueueSweepTimer = () => {
    if (this._optimisticQueueSweepTimer) {
      clearTimeout(this._optimisticQueueSweepTimer);
      this._optimisticQueueSweepTimer = null;
    }
  };

  _closeSlashMenu = () => {
    if (this.state.slashMenu.open) this.setState({ slashMenu: { ...CLOSED_SLASH_MENU } });
  };

  _resetSlashMenuSurface = () => {
    this._slashSkillsSeq++; // invalidate any in-flight /api/skills pull
    // Clear the in-flight gate too — the stale request's .finally won't (seq no longer
    // matches), so without this the latch stays true and the menu never reloads.
    this._slashSkillsLoading = false;
    this._slashSkillsFailedAt = 0;
    this.setState({
      slashMenu: { ...CLOSED_SLASH_MENU },
      sdkSkillCommands: [],
      sdkSkillsReady: false,
      slashMenuFsSkills: null,
    });
  };

  _buildSlashMenuModel = () => buildSlashMenuModel({
    sdkReady: !!(this.props.sdkMode && this.state.sdkSkillsReady),
    sdkCommands: this.state.sdkSkillCommands,
    fsSkills: Array.isArray(this.state.slashMenuFsSkills) ? this.state.slashMenuFsSkills : null,
    query: this.state.slashMenu.query,
  });

  // Lazily read this workspace's actual native catalog, with existing filesystem fallback.
  // Reopening refreshes metadata; sequence guards discard retired view results.
  // Failure is retryable: `slashMenuFsSkills=false` + a timestamp, so a later menu open
  // re-arms the pull after a short cooldown instead of pinning "no skills" for the view's life.
  _ensureSlashSkillsLoaded = (refresh = false) => {
    if (this.props.isLocalLog) return;
    if (this._slashSkillsLoading || (this.state.slashMenuFsSkills !== null && !refresh)) return;
    // Retry window after a failed pull.
    if (this._slashSkillsFailedAt && Date.now() - this._slashSkillsFailedAt < 5000) return;
    const seq = ++this._slashSkillsSeq;
    this._slashSkillsLoading = true;
    const read = async () => {
      if (this.props.sdkMode) {
        const native = await fetch(apiUrl('/api/skill-commands')).then(r => r.ok ? r.json() : null);
        if (native?.ok === true && Array.isArray(native.skills)) return { native: normalizeSdkCommands(native.skills), skills: [] };
      }
      const response = await fetch(apiUrl('/api/skills'));
      if (!response.ok) throw new Error(`http:${response.status}`);
      const data = await response.json();
      if (!Array.isArray(data?.skills)) throw new Error('Invalid skill catalog');
      return { native: null, skills: data.skills };
    };
    read()
      .then(data => {
        if (this._unmounted || seq !== this._slashSkillsSeq) return;
        const skills = data.skills;
        this._slashSkillsFailedAt = 0;
        this.setState({ slashMenuFsSkills: skills, sdkSkillsReady: data.native !== null, sdkSkillCommands: data.native || [] });
      })
      .catch((err) => {
        if (this._unmounted || seq !== this._slashSkillsSeq) return;
        if (this._unmounted) return;
        this._slashSkillsFailedAt = Date.now();
        this.setState({ slashMenuFsSkills: false, sdkSkillsReady: false, sdkSkillCommands: [] });
      })
      .finally(() => {
        if (seq === this._slashSkillsSeq) this._slashSkillsLoading = false;
      });
  };

  // 打开菜单时若上次失败且已过冷却，允许重试（清回 null 重新拉）。
  _retrySlashSkillsIfFailed = () => {
    if (this.state.slashMenuFsSkills === false
      && (!this._slashSkillsFailedAt || Date.now() - this._slashSkillsFailedAt >= 5000)) {
      this.setState({ slashMenuFsSkills: null }, () => this._ensureSlashSkillsLoaded());
    }
  };

  _sendUserMessageImmediate = (text, textareaToReset, skipUiState, pendingId, clearQuotes = true) => {
    if (!text) return;
    this._closeSlashMenu();
    const ws = this._inputWs;
    const pendingRecord = skipUiState ? null : this._createPendingInputRecord(text);
    // Native Codex also batches long single-line input as a paste. Its 50ms
    // raw Enter can become a draft newline; reuse the settled atomic paste path
    // for ordinary text while preserving native slash-command interaction.
    const sequential = !this.props.sdkMode && (text.includes('\n') || !/^\s*\//.test(text));
    const sent = sequential ? this._sendBracketPasteSequential(text, {
      onFailure: () => {
        this._restoreUnsentInput(text, pendingId || pendingRecord?.id);
        message.error(t('ui.sendFailed'));
      },
    }) : sendTerminalSocketMessage(ws, this.props.sdkMode
      ? { type: /^\s*\/compact(?:\s|$)/.test(text) ? 'sdk-compact-start' : 'sdk-user-message', text, requestId: pendingId || pendingRecord?.id } : { type: 'input', data: text });
    if (!sent) {
      if (skipUiState) this._restoreUnsentInput(text, pendingId);
      if (!sequential) message.error(t('ui.sendFailed'));
      return false;
    }
    // Only a successful send unlocks the optimistic context-bar state.
    if (this.props.sdkMode) this._clearSdkErrors();
    if (!/^\s*\/(?:clear|compact)(\s|$)/.test(text)) this.props.onUserMessageSent?.();
    if (!this.props.sdkMode && !sequential) {
      setTimeout(() => {
        if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
          this._inputWs.send(JSON.stringify({ type: 'input', data: '\r' }));
        }
      }, 50);
    }
    if (textareaToReset) {
      textareaToReset.value = '';
      resizeChatTextarea(textareaToReset, { focused: document.activeElement === textareaToReset });
    }
    if (!skipUiState) {
      this._clearPendingImages();
      if (clearQuotes) this._clearPendingQuotes();
      this.setState(prev => ({
        inputEmpty: true,
        pendingInputs: [...prev.pendingInputs, pendingRecord],
        inputSuggestion: null,
      }), () => this.scrollToBottom());
    }
  };

  // 委托 → AskFlowController
  handleAskQuestionSubmit = (answers, askId, questions, sdkRequestId) => this._askFlow.handleAskQuestionSubmit(answers, askId, questions, sdkRequestId);

  // 清除乐观停止标志 + 兜底定时器。收口 4 处重复（流式下降沿/上升沿、会话切换、发起新一轮）；
  // 各调用点自带触发条件，这里只统一做 timer + state 清理。
  _clearStopOptimistic = () => {
    clearTimeout(this._stopOptimisticTimer);
    this.setState({ stopOptimistic: false });
  };

  handleInputStop = () => {
    // Stop 取消所有尚未真正发出的输入必须在 ws 早返之前——断线时这些 timer / optimistic
    // bubbles 同样需要撤销，不能把「未发送」继续显示成已发送。
    // 上传本身(HTTP)继续 resolve 进 pendingImages,无害,用户可稍后再发。
    this._clearDeferSend();
    // Stop 应 halt 所有待发：清掉 typed-interrupt 武装的 pending-flush 队列（含 500ms 兜底 timer）。
    // 否则随后到达的 ask-hook-cancelled ack（本端 handleAskCancel 或服务端 interruptTurn 广播）会
    // takePendingFlush 把它发出去 —— 等于点了"停止"又自动发消息。
    // These local sends have not been accepted. The SDK's accepted queue is parked on the server.
    if (this._pendingFlushQueue && this._pendingFlushQueue.length) {
      const cancelledPendingIds = new Set();
      for (const entry of this._pendingFlushQueue) {
        clearTimeout(entry.tid);
        if (entry.pendingId) cancelledPendingIds.add(entry.pendingId);
      }
      this._pendingFlushQueue.length = 0;
      if (cancelledPendingIds.size > 0) {
        this.setState(prev => ({
          pendingInputs: removePendingInputsById(prev.pendingInputs, cancelledPendingIds),
        }));
      }
    }
    if (!this._inputWs || this._inputWs.readyState !== WebSocket.OPEN) return;
    // 按模式分流中断（与 _sendUserMessageImmediate 的 sdkMode 分流同源）：
    // SDK 模式模型不在 PTY 里，ESC 无效 → 发 sdk-interrupt 让服务端 close 当前 query（保留会话）；
    // CLI/PTY 模式 → ESC 打断 Codex TUI 当前生成。
    if (this.props.sdkMode) {
      this._clearSlowUpstreamToast();
      this._inputWs.send(JSON.stringify({ type: 'sdk-interrupt' }));
    } else {
      if (this.props.ptyQueueAvailable) this._inputWs.send(JSON.stringify({ type: 'queue-suppress' }));
      // CLI/PTY 模式：ESC 打断 Codex TUI 当前生成。
      // 关键修复：点击 HTML 停止按钮会让隐藏的 xterm 失焦，向 codex 上报 focus-out (\x1b[O)，
      // 之后 codex(Ink) 会忽略 ESC（仅在「聚焦」时把 ESC 当中断）。所以先补一个 focus-in (\x1b[I)
      // 让 codex 认为终端已聚焦，再发 ESC —— 等价于在聚焦的终端里按 Esc（终端里按 Esc 本就有效）。
      this._inputWs.send(JSON.stringify({ type: 'input', data: '\x1b[I' }));
      setTimeout(() => {
        if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
          this._inputWs.send(JSON.stringify({ type: 'input', data: '\x1b' }));
        }
      }, STOP_FOCUS_IN_ESC_DELAY_MS);
    }
    // 乐观即时切非运行态：中断已即时发出，按钮无需等 AppBase 的 SSE+2s 才翻 false。
    this.setState({ stopOptimistic: true });
    clearTimeout(this._stopOptimisticTimer);
    // 兜底清除（见 STOP_OPTIMISTIC_FALLBACK_MS 注释）。正常路径由 isStreaming 下降沿/上升沿先清除。
    this._stopOptimisticTimer = setTimeout(() => this.setState({ stopOptimistic: false }), STOP_OPTIMISTIC_FALLBACK_MS);
  };

  handleInputSend = () => {
    const textarea = this._inputRef.current;
    if (!textarea) return;
    // 图片上传仍在途 → 不丢图:进入缓发态,等 uploadingItems 清零后由 componentDidUpdate 自动重跑本方法。
    // _deferSend 自身幂等(已 deferred 不重复武装),故第二次 Enter 也走这里 return,不会落到立即发送丢图。
    if (shouldDeferSend({ uploadingCount: this.state.uploadingItems.length })) {
      this._deferSend();
      return;
    }
    const userText = textarea.value.trim();
    // 拼接 pendingImages 路径到消息前面（发送时才注入，支持用户删除后不发）
    const imagePaths = this.state.pendingImages.map(img => `"${img.path.replace(/"/g, '')}"`).join(' ');
    const isSlash = isSlashCommandText(userText);
    const quotePrefix = isSlash ? '' : buildQuotePrefix(this.state.pendingQuotes);
    const text = quotePrefix + composeOutgoingText(userText, imagePaths);
    if (!text) return;

    // 发起新一轮：清除可能仍挂着的乐观停止标志，确保新 run 的按钮正确显示为停止态。
    if (this.state.stopOptimistic) this._clearStopOptimistic();

    // Native control commands are not follow-up answers: let the server
    // reject a busy compact without cancelling the current approval/question.
    if (this.props.sdkMode && /^\/compact(?:\s|$)/.test(userText)) {
      this._sendUserMessageImmediate(text, textarea, false, undefined, false);
      return;
    }

    // 打字打断（typed-interrupt）：检测到当前有 pending request_user_input 时，先发 ask-cancel
    // + 等 server ack（ask-hook-cancelled，SDK + Hook 双路统一）后再发 user message。
    // 等价 terminal Codex 的 screens/REPL.tsx:2137-2141 + handlePromptSubmit 的 abort+enqueue。
    // ack 协议防 race：cancel 必须在 user message 之前到 server，否则模型可能把 user message
    // 当 follow-up answer 处理。500ms 超时兜底（best effort，不卡死用户）。
    if (this.state.pendingAsk?.id && this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      const askId = this.state.pendingAsk.id;
      // 先把 textarea 清空 + 收 pending images（与正常路径一致的视觉反馈）
      textarea.value = '';
      resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
      this._clearPendingImages();
      if (!isSlash) this._clearPendingQuotes();
      const pendingRecord = this._createPendingInputRecord(text);
      this.setState(prev => ({
        inputEmpty: true,
        pendingInputs: [...prev.pendingInputs, pendingRecord],
        inputSuggestion: null,
      }), () => this.scrollToBottom());
      this.handleAskCancel(askId, 'Interrupted by user');
      // 数组队列代替 Map[askId] 索引：连续两次 typed-interrupt < 500ms 时（handleAskCancel 内
      // setState 还没 commit，第二次 handleInputSend 仍读到旧 askId），避免 Map.set(askId, ...)
      // 把第一条 prompt 静默覆盖。每个 entry 自带 tid 用于精确 clear / 配对 ack。
      if (!this._pendingFlushQueue) this._pendingFlushQueue = [];
      const tid = setTimeout(() => {
        if (this._unmounted) return;
        // 500ms 兜底：按 tid 找到自己 entry，flush 后移除（不用 askId 因可能已重复）
        const idx = this._pendingFlushQueue.findIndex(e => e.tid === tid);
        if (idx >= 0) {
          const entry = this._pendingFlushQueue.splice(idx, 1)[0];
          this._sendUserMessageImmediate(entry.text, null, true, entry.pendingId);
        }
      }, 500);
      this._pendingFlushQueue.push({ askId, text, tid, pendingId: pendingRecord.id });
      return;
    }

    // Native PTY busy follow-ups stay on the authoritative server queue. Keep
    // a correlated local record until its snapshot/ack so rejection cannot lose text.
    if (!this.props.sdkMode && this.props.ptyQueueAvailable && this.props.isStreaming && !this.state.stopOptimistic) {
      const record = { ...this._createPendingInputRecord(text), queuePending: true };
      if (!sendTerminalSocketMessage(this._inputWs, { type: 'queue-message', text, requestId: record.id })) {
        message.error(t('ui.sendFailed')); return;
      }
      textarea.value = ''; resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
      this._clearPendingImages(); if (!isSlash) this._clearPendingQuotes(); this._closeSlashMenu();
      if (!/^\s*\/clear\s*$/.test(text)) this.props.onUserMessageSent?.();
      this.setState(prev => ({ inputEmpty: true, inputSuggestion: null, pendingInputs: [...prev.pendingInputs, record] }));
      return;
    }

    this._sendUserMessageImmediate(text, textarea, false, undefined, !isSlash);
  };

  handleInputKeyDown = (e) => {
    // `/` skill menu takes precedence while open AND actually visible (same condition the
    // render uses) — an open-but-hidden menu (terminal shown / local-log) must not intercept.
    // `/compact` is a native control, even when a personal skill has the
    // same display name in the existing skills-only menu.
    if (this.props.sdkMode && e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
        && !e.isComposing && e.keyCode !== 229 && this._inputRef.current?.value.trim() === '/compact') {
      e.preventDefault(); this.handleInputSend(); return;
    }
    const slashMenuLive = this.state.slashMenu.open && (!this.props.terminalVisible || this.props.sdkMode) && !this.props.isLocalLog;
    if (slashMenuLive && !e.isComposing && e.keyCode !== 229) {
      const model = this._buildSlashMenuModel();
      const count = model.flatItems.length;
      const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (e.key === 'Escape') {
        e.preventDefault();
        this._closeSlashMenu();
        return;
      }
      if (count > 0 && plain && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const cur = Math.min(this.state.slashMenu.activeIndex, count - 1);
        const next = e.key === 'ArrowDown' ? Math.min(count - 1, cur + 1) : Math.max(0, cur - 1);
        this.setState(prev => ({ slashMenu: { ...prev.slashMenu, activeIndex: next } }));
        return;
      }
      if (count > 0 && plain && e.key === 'Tab') {
        e.preventDefault();
        this.handleSlashMenuSelect(this.state.slashMenu.activeIndex);
        return;
      }
      if (count > 0 && plain && e.key === 'Enter') {
        e.preventDefault();
        this.handleSlashMenuSelect(this.state.slashMenu.activeIndex);
        return;
      }
      // count === 0: fall through so Enter still sends the typed `/xyz` text.
    }

    if (e.key === 'Tab' && this.state.inputSuggestion) {
      e.preventDefault();
      const textarea = this._inputRef.current;
      if (textarea) {
        textarea.value = this.state.inputSuggestion;
        resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
      }
      this.setState({ inputSuggestion: null, inputEmpty: false });
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      this.handleInputSend();
    }
  };

  _handleActiveAgentsVisibility = (visible) => {
    if (visible !== this.state.activeAgentsBarVisible) this.setState({ activeAgentsBarVisible: visible });
  };

  // Insert the picked skill as native `$name ` (never auto-send) so the user can add args.
  handleSlashMenuSelect = (index) => {
    const model = this._buildSlashMenuModel();
    const item = model.flatItems[index];
    if (!item) { this._closeSlashMenu(); return; }
    const ta = this._inputRef.current;
    if (!ta) { this._closeSlashMenu(); return; }
    const nextValue = `$${item.name} `;
    ta.value = nextValue;
    resizeChatTextarea(ta, { focused: true });
    this.setState({ inputEmpty: false, inputSuggestion: null, slashMenu: { ...CLOSED_SLASH_MENU } }, () => {
      ta.focus();
      try { ta.setSelectionRange(nextValue.length, nextValue.length); } catch { /* caret best-effort */ }
    });
  };

  handleSlashMenuHover = (index) => {
    if (index === this.state.slashMenu.activeIndex) return;
    this.setState(prev => ({ slashMenu: { ...prev.slashMenu, activeIndex: index } }));
  };

  handleInputChange = (e) => {
    if (this._draftKey) {
      clearTimeout(this._draftTimer);
      this._draftTimer = setTimeout(this._saveDraft, 250);
    }
    const textarea = e.target;
    resizeChatTextarea(textarea, { focused: document.activeElement === textarea });
    const empty = !textarea.value.trim();
    // IME composition mid-gesture: don't recompute the menu (avoids flicker); close it.
    const composing = !!(e.nativeEvent && e.nativeEvent.isComposing);
    const ctx = (!this.props.isLocalLog && !composing)
      ? getSlashMenuContext(textarea.value, textarea.selectionStart)
      : null;
    if (ctx) this._retrySlashSkillsIfFailed();
    if (ctx) this._ensureSlashSkillsLoaded(!this.state.slashMenu.open);
    this.setState(prev => {
      // The textarea owns the text. Most keystrokes change none of the controls.
      const inputSuggestion = empty ? prev.inputSuggestion : null;
      if (!ctx && !prev.slashMenu.open && prev.inputEmpty === empty && prev.inputSuggestion === inputSuggestion) return null;
      return {
        inputEmpty: empty,
        inputSuggestion,
        slashMenu: ctx
          ? { open: true, query: ctx.query, activeIndex: ctx.query === prev.slashMenu.query ? prev.slashMenu.activeIndex : 0 }
          : CLOSED_SLASH_MENU,
      };
    });
  };

  handleSuggestionToTerminal = () => {
    const text = this.state.inputSuggestion;
    if (!text || !this._inputWs || this._inputWs.readyState !== WebSocket.OPEN) return;
    this._inputWs.send(JSON.stringify({ type: 'input', data: text }));
    setTimeout(() => {
      if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
        this._inputWs.send(JSON.stringify({ type: 'input', data: '\r' }));
      }
    }, 50);
    const pendingRecord = this._createPendingInputRecord(text);
    this.setState(prev => ({
      inputSuggestion: null,
      pendingInputs: [...prev.pendingInputs, pendingRecord],
    }), () => this.scrollToBottom());
  };

  handleUploadPath = (path) => {
    if (this._unmounted) return;
    // 不插入 textarea，不立即注入 PTY — 仅添加到预览条，发送时再拼接路径
    this._addPendingImage(path, 'chat');
    if (this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      this._inputWs.send(JSON.stringify({ type: 'image-upload-notify', path, source: 'chat' }));
    }
  };

  handleSplitMouseDown = (e) => this._splitDrag.onTerminalHandleDown(e);

  handleSidebarMouseDown = (e) => this._splitDrag.onSidebarHandleDown(e);

  // 文件详情 scroll 快照：FileContentView 内部 onScroll throttle 后调用；写 instance ref 不触发 re-render。
  // path 守卫：throttle 100ms 内用户切文件 / unmount cleanup flush 时旧实例可能发来旧 path 的 snap，
  // 这里单点拦下，独立于 React 生命周期时序（cdU vs effect cleanup 顺序），消除"跨文件污染"整类风险。
  handleUpdateFileScroll = (snap) => {
    if (snap && snap.path !== this.state.currentFile) return;
    this._fileScrollSnapshot = snap || null;
  };

  // FileContentView 消费一次后清空，避免下次 mount 又恢复。
  handleConsumeFileScroll = () => {
    this._fileScrollSnapshot = null;
  };

  // 给 FileContentView 拿快照的稳定闭包，避免每次 render 创建新引用。
  getFileScrollSnapshot = () => this._fileScrollSnapshot;

  handleFileDirtyChange = (isDirty, path) => {
    if (isDirty) this._openFileDirty = normalizeProjectPath(path);
    else if (this._openFileDirty === normalizeProjectPath(path)) this._openFileDirty = null;
  };

  getOpenFileDirtyPath = () => this._openFileDirty || null;

  // These callbacks reach every expanded file row and its context menu.
  handleExplorerFileClick = (path) => {
    if (tryOpenWithSystem(path, 'file-explorer')) return;
    this.setState({ currentFile: path, currentGitDiff: null, scrollToLine: null, scrollToMatch: null });
  };

  handleExplorerAttach = (filePath) => this._addPendingImage(filePath, 'explorer');

  isExplorerViewActive = () => !this._unmounted;

  handleExplorerRename = (oldPath, newPath) => {
    if (oldPath && newPath === null) {
      const projectName = this.props.projectName;
      const removed = path => path === oldPath || path?.startsWith(oldPath + '/');
      this.setState(prev => {
        const current = normalizeProjectPath(prev.currentFile);
        const close = removed(current) && !prev.editorSessionId && this.getOpenFileDirtyPath() !== current;
        return {
          ...(close && { currentFile: null, fileVersion: 0, scrollToLine: null, scrollToMatch: null }),
          fileExplorerExpandedPaths: new Set([...prev.fileExplorerExpandedPaths].filter(path => !removed(path))),
          fileExplorerRefresh: prev.fileExplorerRefresh + 1,
        };
      }, () => saveExpandedPaths(projectName, this.state.fileExplorerExpandedPaths));
      return;
    }
    this.setState(prev => ({
      currentFile: prev.currentFile === oldPath ? newPath : prev.currentFile,
      fileExplorerRefresh: prev.fileExplorerRefresh + 1,
    }));
  };

  handleToggleExpandPath = (path) => {
    // capture projectName 到闭包：用户毫秒内切 workspace 时，callback 触发的写盘
    // 应该落到"toggle 发生时"那个项目的 key，不要被切换后的 props 牵走。
    const projectName = this.props.projectName;
    this.setState(state => {
      const newSet = new Set(state.fileExplorerExpandedPaths);
      if (newSet.has(path)) {
        newSet.delete(path);
      } else {
        newSet.add(path);
      }
      return { fileExplorerExpandedPaths: newSet };
    }, () => {
      saveExpandedPaths(projectName, this.state.fileExplorerExpandedPaths);
    });
  };

  // 点击工具调用中的文件路径，打开文件查看器
  // 绝对路径需要转为项目相对路径，以便与 FileExplorer 的 TreeNode 匹配
  // Reuse the exact native WorkspaceRoot identity, including instance/history.
  _mdProbeScope = () => JSON.stringify([sdkWorkspaceScope(window.location.href, window.history?.state), this.props.projectName || '']);

  handleChatMdClick = (e) => {
    const img = e.target.closest('.chat-md img');
    if (img && img.src) {
      e.preventDefault();
      this.setState({ mdLightboxSrc: img.src });
      return;
    }
    const fileLink = e.target.closest('.chat-md a[data-md-file]');
    // 仅拦截裸左键；中键/修饰键放行默认行为（对仍有 href 的相对路径链接是导航,
    // 对 file:// 链接 href 已被 DOMPurify 剥掉、无任何行为）
    if (fileLink && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      this.handleOpenToolFilePath(fileLink.getAttribute('data-md-file'));
      return;
    }
    // 验证过的 codespan 没有 href,所有点击都得在这里拦;同样只响应裸左键。
    // 守卫: codespan 嵌在任意 <a> 里(外链/锚点/文件链接)都让位给链接语义,
    // 否则 [见 `x.md`](https://a.com) 会开文件查看器而不是跳外链。
    const verifiedCode = e.target.closest('.chat-md code[data-md-file-verified]');
    if (verifiedCode && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey
        && !verifiedCode.closest('.chat-md a')) {
      e.preventDefault();
      const line = parseInt(verifiedCode.getAttribute('data-md-file-line'), 10) || null;
      this.handleOpenToolFilePath(verifiedCode.getAttribute('data-md-path-candidate'), line);
    }
  };

  // 键盘可达性: 升级后的 codespan 带 tabindex=0,Enter/Space 等价于点击
  // (Space 默认滚动页面,必须 preventDefault); 嵌在链接里的 codespan 同样让位。
  handleChatMdKeydown = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.repeat) return; // 长按 repeat 会反复打开同一文件
    const img = e.target.closest('.chat-md img[data-md-image]');
    if (img?.src) {
      e.preventDefault();
      this.setState({ mdLightboxSrc: img.src });
      return;
    }
    const fileLink = e.target.closest('.chat-md a[data-md-file]');
    if (fileLink) {
      e.preventDefault();
      this.handleOpenToolFilePath(fileLink.getAttribute('data-md-file'));
      return;
    }
    const verifiedCode = e.target.closest('.chat-md code[data-md-file-verified]');
    if (verifiedCode && !verifiedCode.closest('.chat-md a')) {
      e.preventDefault();
      const line = parseInt(verifiedCode.getAttribute('data-md-file-line'), 10) || null;
      this.handleOpenToolFilePath(verifiedCode.getAttribute('data-md-path-candidate'), line);
    }
  };

  // Intercept copy events whose selection sits entirely inside one assistant bubble's
  // .chat-md markdown body, and write both markdown source (text/plain) and the original
  // rendered HTML (text/html) to the clipboard. Selections outside .chat-md (user bubbles,
  // diff cards, cross-bubble selections) fall through to the native copy behavior.
  handleMessageListCopy = (e) => {
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!selectionInSingleAssistantMarkdown(sel)) return;
    const cd = e.clipboardData;
    if (!cd) return;
    let markdown, html;
    try {
      // Restore local paths in inert markup so copying never requests /tmp/... as a URL.
      const template = document.createElement('template');
      template.content.appendChild(sel.getRangeAt(0).cloneContents());
      for (const img of template.content.querySelectorAll('img[data-md-image]')) {
        const path = img.dataset.mdImage;
        if (isChatImagePath(path)) img.setAttribute('src', encodeURI(path));
      }
      html = template.innerHTML;
      markdown = htmlToMarkdown(html);
    } catch (err) {
      reportSwallowed('chat.copy-markdown', err);
      return;
    }
    if (!markdown.trim()) return;
    e.preventDefault();
    cd.setData('text/plain', markdown);
    try { cd.setData('text/html', html); } catch { /* some browsers restrict text/html */ }
  };

  // ── markdown codespan 路径探测(渲染期打标 data-md-path-candidate → 异步验证) ──
  // 渲染管线是纯同步+按原文缓存的,存在性检查不能进去;这里挂载后扫描 DOM,
  // 批量 POST /api/files-exists,存在则补 data-md-file-verified(点击/CSS 的锚点)。
  // 观察 childList+subtree: dangerouslySetInnerHTML 替换是 childList 突变,
  // 我们自己的 setAttribute 是属性突变不被观察 → 无反馈环。

  _attachMdCodeProbe = () => {
    if (typeof MutationObserver === 'undefined') return;
    const wrap = this._mdProbeWrapRef.current;
    if (!wrap) {
      // 无数据/加载分支没有 ref —— 观察器必须断开,否则会一直扫描已 detach 的旧树
      if (this._mdProbeObserver) { this._mdProbeObserver.disconnect(); this._mdProbeObserver = null; }
      this._mdProbeObservedEl = null;
      return;
    }
    if (wrap === this._mdProbeObservedEl) return;
    if (this._mdProbeObserver) this._mdProbeObserver.disconnect();
    this._mdProbeObserver = new MutationObserver(() => this._scheduleMdCodeVerify());
    this._mdProbeObserver.observe(wrap, { childList: true, subtree: true });
    this._mdProbeObservedEl = wrap;
    // 初始扫描: observer 只对后续 mutation 触发,挂载前的历史消息要补一次
    this._scheduleMdCodeVerify();
  };

  _scheduleMdCodeVerify = () => {
    if (this._mdProbeRaf) return; // 本帧已排过,合并
    this._mdProbeRaf = requestAnimationFrame(() => {
      this._mdProbeRaf = 0;
      this._verifyMdCodePaths();
    });
  };

  _verifyMdCodePaths = async () => {
    const wrap = this._mdProbeObservedEl;
    if (!wrap || this._unmounted) return;
    // Multi-project (2026-10)：路径存在性判定按 viewed 项目 key 缓存与校验
    //（viewProject = viewedProject || projectName），否则绑定项目的判定会被复用到并行视图。
    const projectKey = this._mdProbeScope();
    const selector = 'code[data-md-path-candidate]:not([data-md-file-verified])';
    const els = wrap.querySelectorAll(selector);
    if (els.length === 0) return;
    const candidates = [];
    for (const el of els) {
      const p = el.getAttribute(MD_PATH_CANDIDATE_ATTR);
      if (p) candidates.push(p);
    }
    // 单次 flush 上限 200。批次只取【未探测过】的路径(peek 不到缓存值)——
    // 否则 >200 候选且前 200 全部不存在时,选择器永远命中同一批已缓存元素,
    // truncated 恒 true → 每帧自旋(drain 死循环)。剩余未探测项 >0 时才续排。
    const unique = dedupePaths(candidates);
    const unprobed = [];
    for (const p of unique) {
      if (peekPathExists(p, projectKey) === undefined) unprobed.push(p);
    }
    // 无未探测项:可能全是缓存的 false —— apply 一遍(覆盖重渲染丢标记的元素)后停
    const batch = (unprobed.length > 0 ? unprobed : unique).slice(0, 200);
    if (batch.length === 0) return;
    const results = await checkPathsExist(batch, { projectKey });
    // apply 双守卫: ① 项目切换后旧项目的判定不得盖到新 DOM; ② 按候选属性值
    // 精确匹配——流式重渲染可能已在 fetch 期间换掉候选内容
    if (this._unmounted || this._mdProbeObservedEl !== wrap || this._mdProbeScope() !== projectKey) return;
    const fresh = wrap.querySelectorAll(selector);
    for (const el of fresh) {
      const p = el.getAttribute(MD_PATH_CANDIDATE_ATTR);
      if (p && results.get(p) === true) {
        el.setAttribute(MD_FILE_VERIFIED_ATTR, '');
        el.setAttribute('title', p);
        // 键盘可达: <code> 默认不可聚焦,升级后补上(tab 序列 + Enter/Space 见
        // handleChatMdKeydown)
        el.setAttribute('tabindex', '0');
      }
    }
    if (unprobed.length > 200) this._scheduleMdCodeVerify();
  };

  _handleEditorOpen = (sessionId, filePath) => {
    this.setState(prev => prev.editorSessionId === sessionId ? null : {
      editorSessionId: sessionId, editorFilePath: filePath, currentFile: filePath,
      currentGitDiff: null, scrollToLine: null, scrollToMatch: null,
      fileVersion: (prev.fileVersion || 0) + 1,
    });
  };

  handleOpenToolFilePath = async (filePath, line) => {
    const viewScope = sdkWorkspaceScope(window.location.href, window.history?.state);
    if (!filePath) return;
    if (tryOpenWithSystem(filePath, 'chat-message')) return;
    let resolved = filePath;
    if (filePath.startsWith('/')) {
      // 懒加载项目目录（只请求一次，后续用缓存）
      if (!this._projectDirCache) {
        try {
          const r = await fetch(apiUrl('/api/project-dir'));
          if (r.ok) {
            const data = await r.json();
            if (this._unmounted || sdkWorkspaceScope(window.location.href, window.history?.state) !== viewScope) return;
            if (data && data.dir) this._projectDirCache = data.dir;
          }
        } catch { /* ignore */ }
      }
      if (this._projectDirCache && filePath.startsWith(this._projectDirCache + '/')) {
        resolved = filePath.slice(this._projectDirCache.length + 1);
      }
    }
    if (this._unmounted || sdkWorkspaceScope(window.location.href, window.history?.state) !== viewScope) return;
    // 计算所有祖先目录路径，加入 expandedPaths 以展开目录树
    const parts = resolved.split('/');
    const ancestors = [];
    for (let i = 1; i < parts.length; i++) {
      ancestors.push(parts.slice(0, i).join('/'));
    }
    // 移动端：通过回调打开 MobileFileExplorer
    if (this.props.onMobileOpenFile) {
      this.props.onMobileOpenFile(resolved, ancestors);
      return;
    }
    if (getPreviewKind(resolved) === 'html') {
      this.setState({ htmlPreviewFile: { path: resolved, scope: this._mdProbeScope() } });
      return;
    }
    this._setFileExplorerOpen(true);
    this.setState(prev => {
      const newSet = new Set(prev.fileExplorerExpandedPaths);
      ancestors.forEach(p => newSet.add(p));
      return {
        currentFile: resolved,
        currentGitDiff: null,
        scrollToLine: line || null,
        scrollToMatch: null,
        gitChangesOpen: false,
        fileExplorerExpandedPaths: newSet,
      };
    });
  };

  _handleInsertPathToChat = (filePath) => {
    const quoted = `"${filePath}"`;
    // 终端开启时写入终端，否则写入对话输入框
    if (this.props.terminalVisible && !this.props.sdkMode && this._inputWs && this._inputWs.readyState === WebSocket.OPEN) {
      this._inputWs.send(JSON.stringify({ type: 'input', data: quoted }));
      return;
    }
    const textarea = this._inputRef.current;
    if (!textarea) return;
    const cur = textarea.value;
    textarea.value = cur ? `${cur} ${quoted}` : quoted;
    resizeChatTextarea(textarea, { focused: true });
    this.setState({ inputEmpty: false });
    textarea.focus();
  };

  // Guarded width persistence shared by the drag-controller host and _snapToInitialPosition.
  _persistWidth(key, px) {
    try { localStorage.setItem(key, String(px)); } catch {}
  }

  _snapToInitialPosition() {
    // 初始化时吸附到 60cols
    const targetCols = 60;
    const terminalPx = targetCols * TERMINAL_CHAR_WIDTH; // 468px

    this.setState({ terminalWidth: terminalPx, needsInitialSnap: false });
    this._persistWidth(TERMINAL_WIDTH_STORAGE_KEY, terminalPx);
  }

  _renderNavSidebar(showFileExplorerAndGit) {
    return (
      <div className={styles.navSidebar}>
        <button
          className={this.state.roleFilterOpen ? styles.navBtnActive : styles.navBtn}
          onClick={() => this.setState(prev => prev.roleFilterOpen ? { roleFilterOpen: false, roleFilterSelected: new Set() } : { roleFilterOpen: true })}
          title={t('ui.roleFilter')}
          aria-pressed={!!this.state.roleFilterOpen}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill={this.state.roleFilterOpen ? 'currentColor' : 'none'} fillOpacity="0.35" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
          </svg>
        </button>
        {showFileExplorerAndGit && (
          <button
            className={this.state.fileExplorerOpen ? styles.navBtnActive : styles.navBtn}
            onClick={() => { this._setFileExplorerOpen(!this.state.fileExplorerOpen); this._setGitChangesOpen(false); this._setSearchOpen(false); }}
            title={t('ui.fileExplorer')}
            aria-pressed={!!this.state.fileExplorerOpen}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill={this.state.fileExplorerOpen ? 'currentColor' : 'none'} fillOpacity="0.35" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2z"/>
            </svg>
          </button>
        )}
        {showFileExplorerAndGit && this.state.hasGit && (
          <button
            className={this.state.gitChangesOpen ? styles.navBtnActive : styles.navBtn}
            onClick={() => {
              this._setFileExplorerOpen(false);
              this._setSearchOpen(false);
              this._setGitChangesOpen(!this.state.gitChangesOpen);
            }}
            title={t('ui.gitChanges')}
            aria-pressed={!!this.state.gitChangesOpen}
          >
            <svg width="24" height="24" viewBox="0 0 1024 1024" fill="currentColor">
              <path d="M759.53332137 326.35000897c0-48.26899766-39.4506231-87.33284994-87.87432908-86.6366625-46.95397689 0.69618746-85.08957923 39.14120645-85.39899588 86.09518335-0.23206249 40.68828971 27.53808201 74.87882971 65.13220519 84.47074592 10.82958281 2.78474987 18.41029078 12.37666607 18.64235327 23.51566553 0.38677082 21.11768647-3.40358317 44.40128953-17.24997834 63.81718442-22.20064476 31.17372767-62.42480948 42.46743545-97.93037026 52.44612248-22.43270724 6.26568719-38.75443563 7.89012462-53.14230994 9.28249954-20.42149901 2.01120825-39.76003975 3.94506233-63.89453858 17.79145747-5.10537475 2.93945818-10.13339535 6.18833303-14.85199928 9.74662453-4.09977063 3.09416652-9.90133285 0.15470833-9.90133286-4.95066641V302.60228095c0-9.43720788 5.26008307-18.17822829 13.69168683-22.3553531 28.69839444-14.23316598 48.42370599-43.93716454 48.19164353-78.20505872-0.38677082-48.57841433-41.15241468-87.71962076-89.730829-86.01782918C338.80402918 117.57112321 301.59667683 155.70672553 301.59667683 202.58334827c0 34.03583169 19.64795738 63.50776777 48.1916435 77.66357958 8.43160375 4.17712479 13.69168685 12.76343689 13.69168684 22.12329062v419.02750058c0 9.43720788-5.26008307 18.17822829-13.69168684 22.3553531-28.69839444 14.23316598-48.42370599 43.93716454-48.1916435 78.20505872 0.30941665 48.57841433 41.07506052 87.6422666 89.65347484 86.01782918C437.74000359 906.42887679 474.87000179 868.2159203 474.87000179 821.41665173c0-34.03583169-19.64795738-63.50776777-48.1916435-77.66357958-8.43160375-4.17712479-13.69168685-12.76343689-13.69168684-22.12329062v-14.85199926c0-32.48874844 15.39347842-63.27570528 42.00331048-81.91805854 2.39797906-1.70179159 4.95066642-3.32622901 7.50335379-4.79595812 14.92935344-8.58631209 25.91364457-9.66927037 44.09187287-11.4484161 15.62554091-1.54708326 35.04143581-3.48093734 61.65126786-10.90693699 39.06385228-10.98429114 92.51557887-25.91364457 124.84961898-71.39789238 18.56499911-26.06835292 27.38337367-58.01562219 26.37776956-95.14562041-0.15470833-5.33743724-0.54147915-10.67487447-1.08295828-16.16702004-0.85089578-8.27689543 2.70739569-16.24437421 9.12779121-21.50445729 19.57060322-15.78024923 32.02462345-39.99210223 32.02462345-67.14341343zM351.1033411 202.58334827c0-20.49885317 16.63114503-37.12999821 37.1299982-37.1299982s37.12999821 16.63114503 37.12999821 37.1299982-16.63114503 37.12999821-37.12999821 37.1299982-37.12999821-16.63114503-37.1299982-37.1299982z m74.25999641 618.83330346c0 20.49885317-16.63114503 37.12999821-37.12999821 37.1299982s-37.12999821-16.63114503-37.1299982-37.1299982 16.63114503-37.12999821 37.1299982-37.1299982 37.12999821 16.63114503 37.12999821 37.1299982z m247.53332139-457.93664456c-20.49885317 0-37.12999821-16.63114503-37.1299982-37.1299982s16.63114503-37.12999821 37.1299982-37.12999821 37.12999821 16.63114503 37.1299982 37.12999821-16.63114503 37.12999821-37.1299982 37.1299982z"/>
              {this.state.gitChangesOpen && (
                // Node centers derived from the glyph's three hole subpaths
                // (verified by rasterizing the glyph): (388.23, 202.58),
                // (388.23, 821.42), (672.90, 326.35). r=39 is a touch larger than
                // the 37.13 hole so the fill covers the ring seam.
                <g fillOpacity="0.8">
                  <circle cx="388.2333393" cy="202.58334827" r="39"/>
                  <circle cx="388.2333393" cy="821.41665173" r="39"/>
                  <circle cx="672.8966589" cy="326.35000897" r="39"/>
                </g>
              )}
            </svg>
          </button>
        )}
        <div className={styles.navDivider} aria-hidden="true" />
        <Popover
          content={() => (
            // 上下各留 24px：顶部贴标题栏，底部留出工具栏 / chat input 视觉余量，
            // 避免窄屏 + 长内容时 popup 紧贴底部 footer 区域
            <div style={{ maxHeight: 'calc(100vh - 48px)', overflowY: 'auto', overflowX: 'hidden' }}>
              {this.props.getTokenStatsContent?.(this._closeTokenStatsPopover)}
            </div>
          )}
          trigger={['hover', 'focus']}
          open={this.state.tokenStatsPopoverOpen}
          onOpenChange={(o) => this.setState({ tokenStatsPopoverOpen: o })}
          placement="right"
          arrow={{ pointAtCenter: true }}
          autoAdjustOverflow={false}
          align={{ overflow: { adjustX: true, shiftY: true } }}
          overlayInnerStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-hover)', borderRadius: 8, padding: '8px 8px' }}
        >
          <button className={styles.navBtn} title={t('ui.tokenStats')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 14l4-4"/>
              <path d="M3.34 19a10 10 0 1 1 17.32 0"/>
            </svg>
          </button>
        </Popover>
        {!this._useComposerPromptNav() && !isMobile && this.props.cliMode && !this.props.isLocalLog && (this.props.viewProject || this.props.projectName) && (
          <ScheduleNavButton
            project={this.props.viewProject || this.props.projectName || null}
            instance={this.props.viewInstance || this.props.resumeInstanceKey || null}
            onOpenTask={(taskId) => this.setState({ scheduleModalVisible: true, scheduleModalTaskId: taskId })}
            modalOpen={this.state.scheduleModalVisible}
            navBtnClass={styles.navBtn}
          />
        )}
        <TeamButton requests={this.props.requests} onOpenSession={(session) => this.setState({ teamModalSession: session })} navBtnClass={styles.navBtn} />
        <WorkflowButton requests={this.props.requests} onOpenRun={(run) => this.setState({ workflowModalRun: run })} navBtnClass={styles.navBtn} />
        {this.props.isLocalLog && this.props.onOpenAgentLoop && (
          <AgentLoopButton requests={this.props.requests} onOpen={this.props.onOpenAgentLoop} navBtnClass={styles.navBtn} />
        )}
        {/* Sidebar avatar entry: kept only when the composer cannot host the nav entry —
            i.e. --terminal with the PTY shown (input bar yields to the terminal) and the
            read-only log viewer (no composer at all). In --sdk or --terminal-with-terminal-
            hidden the entry moves into ChatInputBar (see the promptNavPopover prop). */}
        {!this._useComposerPromptNav() && (
          <Popover
            content={this._buildUserPromptNav()}
            trigger={['hover', 'focus']}
            onOpenChange={open => { if (open) void this.props.onLoadAllHistory?.(); }}
            placement="right"
            arrow={{ pointAtCenter: true }}
            autoAdjustOverflow={false}
            align={{ overflow: { adjustX: true, shiftY: true } }}
            overlayStyle={{ maxWidth: 400 }}
            overlayInnerStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-light)', padding: 0 }}
          >
            <button className={styles.navBtn} title={t('ui.userPromptNav')}>
              <UserAvatar src={this.props.userProfile?.avatar} className={styles.navAvatarImg} alt="User" />
            </button>
          </Popover>
        )}
      </div>
    );
  }

  // Whether the "User Prompt Nav" entry lives inside the chat composer (true) or stays as
  // the sidebar avatar (false). Thin wrapper over utils/promptNav.shouldUseComposerPromptNav
  // so the predicate stays single-sourced and unit-testable.
  _useComposerPromptNav() {
    return shouldUseComposerPromptNav({
      isMobile,
      sdkMode: this.props.sdkMode,
      terminalVisible: this.props.terminalVisible,
      cliMode: this.props.cliMode,
    });
  }

  /**
   * 构建用户 Prompt / 上下文压缩导航列表（侧边栏 hover popover 内容）
   * Include loaded prompts above the render window while a live conversation is folded.
   */
  _buildUserPromptNav() {
    const rows = this._promptNavRows;
    if (!rows?.length && !this.props.loadingMore && !this.props.hasMoreHistory) return null;

    // The render slice is fresh; cache stable content/filter/window/language inputs.
    const cacheKey = this._navCacheKey == null ? null : `${this._navCacheKey}:${!!this.props.loadingMore}:${!!this.props.hasMoreHistory}`;
    if (cacheKey != null && this._navCacheKeyUsed === cacheKey && this._navCacheResult) return this._navCacheResult;

    // 纯逻辑（会话边界标记 / 去重 / 图片清理 / 无 ts 容错）抽到 utils/promptNav，便于单测；此处只管缓存与渲染。
    const prompts = buildPromptNavItems(rows || [], this.props.mainAgentSessions);
    if (prompts.length === 0 && !this.props.loadingMore && !this.props.hasMoreHistory) {
      this._navCacheKeyUsed = cacheKey; this._navCacheResult = null; return null;
    }

    const result = (
      <div className={styles.userPromptNavWrap} aria-busy={!!this.props.loadingMore}>
        <div className={styles.userPromptNavTitle}>
          <span>{t('ui.userPromptNav')} ({prompts.length})</span>
          {this.props.loadingMore && <span role="status">{t('ui.loadingMoreHistory')}</span>}
          <button type="button" className={styles.userPromptNavMore}
            onClick={() => this.setState({ userPromptsModalOpen: true, promptNavOpen: false })}>{t('ui.more')}</button>
        </div>
        <div className={styles.userPromptNavList}>
          {prompts.map((p, idx) => {
            const timeStr = formatPromptNavTime(p.timestamp);
            const kindUi = p.kind === 'plan'
              ? { badgeCls: styles.userPromptNavBadgePlan, label: t('ui.navBadgePlan') }
              : p.kind === 'ask'
                ? { badgeCls: styles.userPromptNavBadgeAsk, label: t('ui.navBadgeAsk') }
                : p.kind === 'ultraplan'
                  ? { badgeCls: styles.userPromptNavBadgeUltraplan, label: t('ui.ultraplan') }
                  : null;
            const text = p.kind === 'compaction' ? t('ui.contextCompaction') : p.display || kindUi?.label;
            const textNodes = text?.includes(IMAGE_REF_PLACEHOLDER)
              ? text.split(IMAGE_REF_PLACEHOLDER).flatMap((part, index, parts) => index === parts.length - 1
                ? [part]
                : [part, <ImagePlaceholderIcon key={index} className={styles.userPromptNavImageIcon} label={t('ui.logPreviewImagePlaceholder')} />])
              : text;
            return (
              <React.Fragment key={`${p.kind}-${p.visibleIdx}-${idx}`}>
                {p.newSession && (
                  <div className={styles.userPromptNavSessionSep}><span>{t('ui.session')}</span></div>
                )}
                <div className={`${styles.userPromptNavItem} ${p.kind === 'compaction' ? styles.userPromptNavItemCompaction : ''}`}
                  role="button" tabIndex={0}
                  onClick={() => this._selectLoadedPrompt(rows[p.visibleIdx], p.timestamp)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      this._selectLoadedPrompt(rows[p.visibleIdx], p.timestamp);
                    }
                  }}>
                  {timeStr && <span className={styles.userPromptNavTime}>{timeStr}</span>}
                  {kindUi && <span className={kindUi.badgeCls}>{kindUi.label}</span>}
                  <span className={styles.userPromptNavText}>{textNodes}</span>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    );
    this._navCacheKeyUsed = cacheKey;
    this._navCacheResult = result;
    return result;
  }

  _selectLoadedPrompt(target, timestamp) {
    if (!target) return;
    const findVisible = () => findPromptRowIndex(this._currentVisible, target);
    const index = findVisible();
    if (index >= 0) {
      if (this._foldExpansion?.afterReveal) this._cancelFoldExpansion();
      this._scrollToPromptNavItem(index, timestamp);
    } else if (findPromptRowIndex(this._promptNavRows, target) >= 0) {
      if (this._stickyController.navigationTarget) this._stickyController.resetUserScrollState();
      if (this.state.promptNavOpen) this.setState({ promptNavOpen: false });
      if (this.props.isLocalLog) {
        const items = this.buildAllItems();
        const targetIndex = findPromptRowIndex(items, target);
        if (targetIndex < 0) return;
        this._mobileExtraItems = Math.max(this._mobileExtraItems, items.length - targetIndex - ITEM_LIMIT);
        const allItems = this._applyMobileSlice(items);
        this.setState({ allItems, visibleCount: allItems.length }, () => this._scrollToPromptNavItem(findVisible(), timestamp));
        return;
      }
      this._expandFoldedHistory(() => this._scrollToPromptNavItem(findVisible(), timestamp));
    }
  }

  /**
   * 滚动到指定 Prompt 或 compaction 导航目标，并触发高亮动画。
   * @param {number} visibleIdx — 当前可见消息数组中的索引
   * @param {string|null} timestamp — 消息时间戳（用于高亮，遗留消息可能为 null）
   */
  _scrollToPromptNavItem(visibleIdx, timestamp) {
    if (!this._currentVisible?.[visibleIdx]) return;
    this._stickyController.beginNavigation({ row: this._currentVisible[visibleIdx], index: visibleIdx, timestamp });
    if (this.state.promptNavOpen) this.setState({ promptNavOpen: false });
    // 触发高亮（有 timestamp 时显示蓝色虚线动画）
    if (timestamp) {
      this.setState({ highlightTs: timestamp, highlightFading: false, highlightVisibleIdx: visibleIdx }, () => {
        this._doScrollToVisibleIdx(visibleIdx);
        this._scrollHighlight.bind();
      });
    } else {
      // 无 timestamp 的遗留消息：仅滚动，不触发高亮
      if (this.state.highlightTs != null) {
        this._scrollHighlight.dispose();
        this.setState({ highlightTs: null, highlightFading: false, highlightVisibleIdx: -1 });
      }
      this._doScrollToVisibleIdx(visibleIdx);
    }
  }

  _doScrollToVisibleIdx(idx) {
    if (useVirtuoso && this.virtuosoRef.current) {
      this.virtuosoRef.current.scrollToIndex({ index: idx, align: 'center', behavior: 'smooth' });
    } else {
      const children = this.containerRef.current?.children;
      let start = 0;
      // History controls precede the bubbles in the non-virtualized list.
      while (children?.[start]?.hasAttribute('data-chat-history-control')) start++;
      children?.[start + idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  // Floating "add to chat" button (ui.chatQuote.addToChat) over a valid assistant selection.
  // Portaled to document.body so it is positioned against the viewport (unaffected by the mobile
  // zoom/transform ancestor or the floating .inputStack) and so its own mouseup does not bubble
  // back into the message list's onMouseUp handler. onMouseDown preventDefault keeps the
  // selection alive until the click reads the ref-held text (mousedown would otherwise collapse
  // the selection → selectionchange hides the popup → the click never fires).
  _renderSelectionQuotePopup() {
    const popup = this.state.selectionPopup;
    if (!popup) return null;
    return ReactDOM.createPortal(
      <button
        type="button"
        data-ccv-selection-quote-btn
        className={`${styles.selectionQuoteBtn}${popup.above ? '' : ` ${styles.selectionQuoteBtnBelow}`}`}
        style={{ left: popup.left, top: popup.top }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={this._handleAddQuoteFromPopup}
      >
        {t('ui.chatQuote.addToChat')}
      </button>,
      document.body
    );
  }

  render() {
    const { mainAgentSessions, cliMode, terminalVisible, onToggleTerminal } = this.props;
    const { allItems, visibleCount, loading, terminalWidth, sidebarWidth } = this.state;
    const slashMenuModel = this.state.slashMenu.open ? this._buildSlashMenuModel() : { groups: [], flatItems: [] };
    const slashMenuLoading = this.state.slashMenu.open && !this.state.sdkSkillsReady && this.state.slashMenuFsSkills === null;
    const isElectronTab = typeof window !== 'undefined' && !!window.tabBridge;
    const showProxyChip = !this.props.isLocalLog && (this.props.sdkMode || !terminalVisible)
      && !(isMobile && !isPad) && !isElectronTab;
    const proxyChipNode = showProxyChip ? (
      <ProxyChip
        proxyProfiles={this.props.proxyProfiles}
        activeProxyId={this.props.activeProxyId} proxyRoles={this.props.proxyRoles} proxyOfficialDefault={this.props.proxyOfficialDefault} proxyRoleRouting={this.props.proxyRoleRouting}
        sdkMode={this.props.sdkMode}
        sdkModel={this.props.sdkModel}
        sdkReasoningEffort={this.props.sdkReasoningEffort} sdkServiceTier={this.props.sdkServiceTier}
        sdkBusy={this.props.isStreaming || this.state.sdkQueuedInputs.some(item => !item.restored || item.status === 'dispatching')}
        onOpenProxyModal={() => this.setState({ proxyModalVisible: true })}
      />
    ) : null;

    // 计算 SnapLineOverlay 的 currentLeft（侧栏拖拽时用侧栏宽度，终端拖拽时用终端位置）
    let snapCurrentLeft = 0;
    if (this.state.isDragging) {
      if (this._splitDrag.dragTarget() === 'sidebar') {
        snapCurrentLeft = sidebarWidth;
      } else if (this._splitDrag.dragTarget() === 'terminal') {
        const c = this.innerSplitRef.current;
        if (c) snapCurrentLeft = c.getBoundingClientRect().width - terminalWidth - RESIZER_WIDTH_PX;
      }
    }

    const noMainAgent = !mainAgentSessions || mainAgentSessions.length === 0;
    // 仅展示当前会话开启、且当前 session 暂无可渲染项（如 /clear 后新 session 首条消息尚未到达）时，
    // 复用既有空/加载占位，避免空白面板（下方 fileLoading 守卫已在初始加载期抑制 Empty→内容 闪烁）。
    const noData = (!allItems || allItems.length === 0) && (noMainAgent || this.props.onlyCurrentSession);

    if (noData && !cliMode) {
      // 初始 SSE 加载期间不显示"暂无对话"，避免 Empty→内容 的两阶段闪烁
      if (this.props.fileLoading) {
        return null;
      }
      return (
        <div className={styles.centerEmpty}>
          <Empty description={t('ui.noChat')} />
        </div>
      );
    }

    if (loading && !cliMode) {
      return (
        <div className={styles.centerEmpty}>
          <Spin size="large" />
        </div>
      );
    }

    // --- 角色收集 + 筛选 ---
    const collectedRolesMap = new Map();
    const userProfile = this.props.userProfile;
    const displayedSessionModelName = this._resolveDisplayedModelName();
    const modelInfo = getModelInfo(displayedSessionModelName);
    for (const item of allItems) {
      if (!item || !item.props) continue;
      const role = item.props.role;
      if (role === 'user' || role === 'plan-prompt') {
        if (!collectedRolesMap.has('user')) {
          collectedRolesMap.set('user', { key: 'user', name: userProfile?.name || 'User', avatarType: 'user', avatarImg: userProfile?.avatar || null });
        }
      } else if (role === 'assistant') {
        if (!collectedRolesMap.has('assistant')) {
          const avatar = getModelAvatar(modelInfo);
          collectedRolesMap.set('assistant', { key: 'assistant', name: modelInfo?.short || modelInfo?.name || 'Codex',
            avatarType: 'agent', color: avatar.color, avatarSvg: avatar.svg, avatarMonochrome: avatar.monochrome });
        }
      } else if (role === 'sub-agent-chat') {
        const { key, name, avatarType } = getSubAgentFilterRole(item.props);
        if (!collectedRolesMap.has(key)) {
          const portrait = getSubAgentAvatar({ ...item.props, animateAvatar: false });
          collectedRolesMap.set(key, { key, name: name.length > 12 ? name.slice(0, 12) + '…' : name,
            avatarType, avatarSvg: portrait.svg, color: portrait.color });
        }
      }
    }
    const collectedRoles = Array.from(collectedRolesMap.values());

    const selectedRoles = this.state.roleFilterSelected;
    const _isFiltering = selectedRoles.size > 0 && selectedRoles.size < collectedRoles.length;
    const allowedRole = item => !item?.props || isConversationItemVisibleForRoles(item.props, selectedRoles);
    const filteredItems = _isFiltering ? allItems.filter(allowedRole) : allItems;

    // Live streaming overlay: 实时打字机效果，独立于 mainAgentSessions / dedup 路径
    // SDK shell progress reuses the existing tool cards until the canonical
    // MainAgent entry atomically replaces this transient overlay.
    // roleFilter 反选 assistant 时跳过 overlay 以遵从过滤语义（否则一边过滤一边仍实时输出自相矛盾）。
    let streamingLiveItem = null;
    const _assistantFilteredOut = _isFiltering && !this.state.roleFilterSelected.has('assistant');
    // 乐观停止：点「停止」后即时停掉实时打字机浮层，避免按钮/页内指示器已切非运行态、
    // 而中断落地前的残余 SSE chunk 仍在 overlay 里继续吐字（自相矛盾）。
    // pin 锁在更早会话时（sessionUpperBoundTs != null），streaming 来自未展示的更新会话，
    // 不应把它的实时浮层叠在 pin 会话底部（会显示用户根本没看的会话内容）。
    if (this.props.streamingLatest && !_assistantFilteredOut && !this.state.stopOptimistic
        && !this.props.isLocalLog && this.props.sessionUpperBoundTs == null) {
      const sl = this.props.streamingLatest;
      const shellProgress = new Map((Array.isArray(sl.toolProgress) ? sl.toolProgress : [])
        .filter(step => step && typeof step.id === 'string' && ['in_progress', 'completed', 'failed'].includes(step.status))
        .map(step => [step.id, step]));
      // Native Ask can publish an in-progress MainAgent transcript. Its tools
      // already have normal cards, so only show the remaining live calls here.
      const projectedTools = new Set();
      for (const entry of this.props.requests || []) {
        if (!entry.inProgress || entry.timestamp !== sl.timestamp || !isMainAgent(entry)) continue;
        for (const message of entry.body?.input || []) {
          for (const block of Array.isArray(message.content) ? message.content : []) {
            if (block.type === 'tool_use') projectedTools.add(block.id);
          }
        }
      }
      const liveBlocks = (sl.content || []).filter(b =>
        (b.type === 'text' && typeof b.text === 'string' && b.text.trim())
        || (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim())
        || (b.type === 'tool_use' && b.name === 'shell_command' && shellProgress.has(b.id) && !projectedTools.has(b.id))
      );
      if (liveBlocks.length) {
        // SDK stream-progress carries the active model explicitly. Prefer it
        // so a session/model transition cannot flash the previous session's
        // avatar; older producers fall back only to the displayed session.
        const streamingModelInfo = getModelInfo(sl.model || displayedSessionModelName);
        const liveResults = Object.create(null), liveStatuses = Object.create(null);
        for (const block of liveBlocks) {
          const step = shellProgress.get(block.id);
          if (!step) continue;
          liveStatuses[block.id] = step.status;
          if (typeof step.output === 'string' && (step.output || step.outputTruncated)) {
            liveResults[block.id] = { ...buildSingleToolResult({ type: 'tool_result', tool_use_id: block.id,
              content: `${step.outputTruncated ? '…\n' : ''}${step.output}`, is_error: step.status === 'failed' }, block), previewTail: true };
          }
        }
        streamingLiveItem = (
          <ChatMessage
            key={`streaming-live-msg-${sl.requestId || sl.timestamp}`}
            role="assistant"
            content={liveBlocks}
            timestamp={sl.timestamp}
            modelInfo={streamingModelInfo}
            collapseToolResults={this.props.collapseToolResults}
            expandThinking={this.props.expandThinking}
            showFullToolContent={this.props.showFullToolContent} minimalChat={this.props.minimalChat}
            showTrailingCursor={true}
            onInspectProgress={() => this._stickyController.beginNavigation()}
            toolResultMap={liveResults}
            toolStatusMap={liveStatuses}
            isHistoryLog={this._getIsHistoryLog()}
          />
        );
      }
    }

    // 首条内容到达后由流式头像接续动画，等待图标保留占位。
    // 乐观停止：点「停止」后立即按非运行态渲染（按钮 + 页内指示器），无需等 AppBase 的 SSE+2s。
    const uiStreaming = this.props.isStreaming && !this.state.stopOptimistic;
    const spinnerNode = uiStreaming ? (
      <ChatLoading
        className={`${styles.streamingSpinnerWrap}${streamingLiveItem ? ' ' + styles.streamingSpinnerHidden : ''}`}
        svg={chatGptLoadingSvg}
      />
    ) : null;

    const targetIdx = this._scrollTargetIdx;
    const { highlightTs, highlightFading, highlightVisibleIdx } = this.state;
    const visible = filteredItems.slice(0, _isFiltering ? filteredItems.length : visibleCount);
    this._currentVisible = visible;
    // Use the full rows only when the matching render window has committed.
    const foldedSource = this._foldedPromptRows?.window === allItems ? this._foldedPromptRows.source : null;
    this._promptNavRows = foldedSource ? (_isFiltering ? foldedSource.filter(allowedRole) : foldedSource) : visible;
    this._navRefIds = this._navRefIds || { map: new WeakMap(), next: 1 };
    const navRefId = value => {
      if (!value || typeof value !== 'object') return 0;
      let id = this._navRefIds.map.get(value);
      if (!id) { id = this._navRefIds.next++; this._navRefIds.map.set(value, id); }
      return id;
    };
    this._navCacheKey = `${navRefId(foldedSource || allItems)}:${navRefId(this.props.mainAgentSessions)}:${_isFiltering ? [...this.state.roleFilterSelected].sort().join(',') : ''}:${visibleCount}:${visible.length}:${this.props.lang || ''}`;
    // 优先使用精确的 visibleIdx（同一请求的多条消息共享 timestamp，findIndex 会匹配到第一条）
    // findIndex 用 displayTs ?? timestamp 作 key —— assistant bubble 的 props.timestamp 是 carrier
    // (= 下一次 entry 的 ts)，而 highlightTs 来自 scrollToTimestamp (= request 自身 ts)；只看 timestamp
    // 会让 assistant bubble 永远匹配不上，蓝色虚线选框落到错位的 bubble。displayTs 恰好就是 _generatedTs
    // (producer request 的 ts)，跟 highlightTs 同源。其他 role 没 displayTs 自动 fallback 到 timestamp。
    const highlightIdx = highlightVisibleIdx >= 0 && highlightVisibleIdx < visible.length
      ? highlightVisibleIdx
      : (highlightTs != null ? visible.findIndex(item => (item.props?.displayTs || item.props?.timestamp) === highlightTs
          || (item.props?.runMembers || []).some(member => (member.props?.displayTs || member.props?.timestamp) === highlightTs)) : -1);

    const { pendingInputs, stickyBottom, ptyPromptHistory } = this.state;
    const _userFilteredOut = _isFiltering && !this.state.roleFilterSelected.has('user');
    const showPendingInputs = cliMode && !_userFilteredOut && this.props.sessionUpperBoundTs == null;
    // Derive the acknowledged view during render as well as in cdU so the
    // server row and optimistic copy are never committed in the same frame.
    const displayPendingInputs = reconcilePendingInputs(pendingInputs, this.state.allItems).filter(record =>
      !record.queuePending && (!record.sdkActiveId || ![...this.state.sdkQueuedInputs, ...this.state.optimisticQueueMessages].some(item => item.id === record.sdkActiveId)));
    const pendingBubbles = showPendingInputs ? [...displayPendingInputs.map(record => (
      <ChatMessage
        key={record.id}
        role="user"
        text={getPendingInputDisplayText(record)}
        lang={this.props.lang}
        timestamp={record.createdAt}
        userProfile={this.props.userProfile}
        isUltraplan={record.kind === 'ultraplan'}
        isHistoryLog={false}
      />
    ))] : null;

    const optimisticQueueBubbles = showPendingInputs && this.props.sdkMode && this.state.optimisticQueueMessages.length > 0 ? (
      <div className={styles.optimisticQueueStack}>
        {this.state.optimisticQueueMessages.map((item) => (
          <div key={`optimistic-queue-${item.id}`} className={styles.optimisticQueueItem}>
            <ChatMessage
              role="user"
              text={item.text}
              lang={this.props.lang}
              timestamp={new Date(item.ts).toISOString()}
              userProfile={this.props.userProfile}
              isHistoryLog={false}
              labelSuffix={(
                <span className={styles.optimisticQueueStatus} role="status">{t('ui.chatInput.queueDispatching')}</span>
              )}
            />
          </div>
        ))}
      </div>
    ) : null;

    const stickyBtn = !stickyBottom ? (
      <button className={styles.stickyBottomBtn} onClick={this.handleStickToBottom}>
        {uiStreaming && <img src={loadingPetUrl} className={styles.loadingPet} alt="" />}
        <span>{t('ui.stickyBottom')}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
    ) : null;

    const expandingHistory = this._foldExpansion && this._foldExpansion.fold === this._foldState();
    const loadMoreBtn = this._mobileSliceOffset > 0 ? (
      <div className={styles.loadMoreWrap} data-chat-history-control>
        {this.props.isLocalLog || expandingHistory ? (
          <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
            <span className={styles.loadMoreSpinner} />
            {t('ui.loading')}
          </div>
        ) : (
          <button type="button" className={styles.loadMoreBtn} onClick={() => this._expandFoldedHistory()}>
            {t('ui.viewMoreConversation', { count: this._mobileSliceOffset })}
          </button>
        )}
      </div>
    ) : null;

    const shards = this.props.shards;
    const shardBtn = (shards && shards.hasMore) ? (
      <div className={styles.loadMoreWrap} data-chat-history-control>
        {this.props.loadingMore ? (
          <div className={`${styles.loadMoreBtn} ${styles.loadMoreBtnLoading}`}>
            <span className={styles.loadMoreSpinner} />
            {t('ui.loading')}
          </div>
        ) : (
          <button className={styles.loadMoreBtn} onClick={this.props.onLoadMoreHistory}>
            {t('ui.loadEarlierShard')}
          </button>
        )}
      </div>
    ) : null;

    const roleFilterBar = this.state.roleFilterOpen && collectedRoles.length > 0 ? (
      <RoleFilterBar roles={collectedRoles} selectedRoles={this.state.roleFilterSelected} onToggle={(key) => this.setState(prev => {
        const next = new Set(prev.roleFilterSelected);
        next.has(key) ? next.delete(key) : next.add(key);
        return { roleFilterSelected: next };
      })} />
    ) : null;

    const showActiveAgentsBar = this.props.sdkMode && !this.state.roleFilterOpen
      && this.props.sessionUpperBoundTs == null && this.props.attachedSid == null && !this._getIsHistoryLog();
    const activeAgentsBar = showActiveAgentsBar ? (
      <ActiveAgentsBar snapshot={this.state.sdkAgentSnapshot} onVisibleChange={this._handleActiveAgentsVisibility} />
    ) : null;

    const mobilePromptNavigation = this.props.mobilePromptNavigation;
    const mobilePrompts = mobilePromptNavigation?.host ? ReactDOM.createPortal(
      <MobilePromptNavigation rows={this._promptNavRows} loading={this.props.loadingMore}
        onClose={mobilePromptNavigation.onClose}
        onSelect={row => {
          this._selectLoadedPrompt(row, row.props.timestamp);
          mobilePromptNavigation.onClose();
        }} />,
      mobilePromptNavigation.host,
    ) : null;
    // The first streaming reply can contain links before there are any saved rows.
    const markdownEvents = { onClick: this.handleChatMdClick, onKeyDown: this.handleChatMdKeydown };
    const mdLightbox = this.state.mdLightboxSrc && (
      <ImageLightbox src={this.state.mdLightboxSrc} alt="" onClose={() => this.setState({ mdLightboxSrc: null })} />
    );
    const messageList = (noData || loading) ? (
      <div className={styles.messageListWrap} {...markdownEvents} onCopy={this.handleMessageListCopy}>
        {mdLightbox}
        <div ref={this.containerRef} className={styles.container}>
          {shardBtn}
          {(!cliMode || loading) ? (
            <div className={styles.centerEmpty}>
              {loading ? <Spin size="large" /> : <Empty description={t('ui.noChat')} />}
            </div>
          ) : null}
          {pendingBubbles}{optimisticQueueBubbles}
          {this._renderSdkErrors(true)}
          {!loading && spinnerNode}
          {streamingLiveItem}
          <div className={styles.inputStackSpacer} aria-hidden="true" />
        </div>
        {activeAgentsBar}
        {stickyBtn}
      </div>
    ) : (
      <div className={roleFilterBar ? `${styles.messageListWrap} ${styles.withRoleFilter}`
        : (activeAgentsBar && this.state.activeAgentsBarVisible
          ? `${styles.messageListWrap} ${styles.withActiveAgents}` : styles.messageListWrap)} {...markdownEvents} onMouseDown={this._onMessageListMouseDown} onMouseUp={this._onMessageListMouseUp} onCopy={this.handleMessageListCopy} ref={this._mdProbeWrapRef}>
        {roleFilterBar}
        {activeAgentsBar}
        {mdLightbox}
        {useVirtuoso ? (
          this._virtuosoHeader = <>{shardBtn}{loadMoreBtn}</>,
          this._virtuosoFooter = <>
            {spinnerNode}
            {pendingBubbles}{optimisticQueueBubbles}
            {this._renderSdkErrors()}
            {streamingLiveItem && (
              targetIdx != null && targetIdx >= visible.length
                ? <div key="stream-resp-anchor" ref={this._scrollTargetRef}>{streamingLiveItem}</div>
                : streamingLiveItem
            )}
            <div className={styles.inputStackSpacer} aria-hidden="true" />
          </>,
          <Virtuoso
            ref={this.virtuosoRef}
            className={styles.mobileVirtuoso}
            data={visible}
            initialTopMostItemIndex={Math.max(0, visible.length - 1)}
            followOutput={this.state.stickyBottom && !this.state.userScrolling ? 'auto' : false}
            atBottomStateChange={(atBottom) => this._stickyController.notifyAtBottom(atBottom)}
            atBottomThreshold={60}
            increaseViewportBy={{ top: 200, bottom: 200 }}
            computeItemKey={(index) => visible[index]?.key || `v-${index}`}
            itemContent={(index) => {
              const item = visible[index];
              const isScrollTarget = index === targetIdx;
              const needsHighlight = index === highlightIdx;
              let el = item;
              if (needsHighlight) el = React.cloneElement(el, { highlight: highlightFading ? 'fading' : 'active' });
              return isScrollTarget ? <div ref={this._scrollTargetRef}>{el}</div> : el;
            }}
            scrollerRef={this._bindVirtuosoScroller}
            context={{ header: this._virtuosoHeader, footer: this._virtuosoFooter }}
            components={this._virtuosoComponents || (this._virtuosoComponents = {
              Scroller: VirtuosoScroller,
              Header: ({ context }) => context.header,
              Footer: ({ context }) => context.footer,
            })}
          />
        ) : (
          <div
            ref={this.containerRef}
            className={styles.container}
          >
            {shardBtn}
            {loadMoreBtn}
            {visible.map((item, i) => {
              const isScrollTarget = i === targetIdx;
              const needsHighlight = i === highlightIdx;
              let el = item;
              if (needsHighlight) {
                el = React.cloneElement(el, { highlight: highlightFading ? 'fading' : 'active' });
              }
              return isScrollTarget
                ? <div key={item.key + '-anchor'} ref={this._scrollTargetRef}>{el}</div>
                : el;
            })}
            {spinnerNode}
            {pendingBubbles}{optimisticQueueBubbles}
            {this._renderSdkErrors()}
            {streamingLiveItem && (
              targetIdx != null && targetIdx >= visible.length
                ? <div key="stream-resp-anchor" ref={this._scrollTargetRef}>{streamingLiveItem}</div>
                : streamingLiveItem
            )}
            <div className={styles.inputStackSpacer} aria-hidden="true" />
          </div>
        )}
        {stickyBtn}
      </div>
    );

    if (!cliMode) {
      return (<>
        {mobilePrompts}
        <div className={styles.splitContainer}>
          {this._renderNavSidebar(false)}
          <div className={styles.navSidebarContent} data-workspace-pane>
            {messageList}
          </div>
        </div>
        <TeamModal session={this.state.teamModalSession} requests={this.props.requests} mainAgentSessions={this.props.mainAgentSessions} collapseToolResults={this.props.collapseToolResults} expandThinking={this.props.expandThinking} showFullToolContent={this.props.showFullToolContent} userProfile={this.props.userProfile} onViewRequest={this.props.onViewRequest} isHistoryLog={this._getIsHistoryLog()} lang={this.props.lang} onClose={() => this.setState({ teamModalSession: null })} />
        <WorkflowRunsModal run={this.state.workflowModalRun} onClose={() => this.setState({ workflowModalRun: null })} />
      <UserPromptsModal open={this.state.userPromptsModalOpen} requests={this.props.requests} onClose={() => this.setState({ userPromptsModalOpen: false })} />
        <CompactionSettingsModal key={`compact-${this.props.viewInstance || this.props.resumeInstanceKey || this.props.viewProject || this.props.projectName || 'bound'}`}
        open={this.state.compactionModalVisible} onClose={() => this.setState({ compactionModalVisible: false })}
        instance={this.props.viewInstance || this.props.resumeInstanceKey || null} project={this.props.viewProject || this.props.projectName || null} />
      <ScheduleTaskModal
        key={this.props.viewInstance || this.props.resumeInstanceKey || 'bound'}
        open={this.state.scheduleModalVisible}
        onClose={() => this.setState({ scheduleModalVisible: false, scheduleModalTaskId: null })}
        project={this.props.viewProject || this.props.projectName || null}
        instance={this.props.viewInstance || this.props.resumeInstanceKey || null}
        serverTimezone={this.props.serverTimezone || null}
        initialTaskId={this.state.scheduleModalTaskId}
        onResumeSession={this.props.isLocalLog ? null : this.props.onResumeSession}
      />
      {this._renderSelectionQuotePopup()}
      </>);
    }

    return (<>
      {mobilePrompts}
      <div ref={this.splitContainerRef} className={styles.splitContainer}>
        {this._renderNavSidebar(true)}
        <WorkspaceSplit splitRef={this.innerSplitRef}>
          <SnapLineOverlay isDragging={this.state.isDragging} activeSnapLine={this.state.activeSnapLine} snapLines={this.state.snapLines} currentLeft={snapCurrentLeft} />
          {this.state.fileExplorerOpen && (
            <FileExplorer
              style={{ width: this.state.sidebarWidth }}
              refreshTrigger={this.state.fileExplorerRefresh}
              onManualRefresh={() => this.setState(prev => ({ fileExplorerRefresh: prev.fileExplorerRefresh + 1 }))}
              onClose={() => { this._setSearchOpen(false); this._setFileExplorerOpen(false); }}
              onFileClick={this.handleExplorerFileClick}
              expandedPaths={this.state.fileExplorerExpandedPaths}
              onToggleExpand={this.handleToggleExpandPath}
              currentFile={this.state.currentFile}
              onAttachToChat={this.handleExplorerAttach}
              onInsertPathToChat={this._handleInsertPathToChat}
              onLaunchWorkspace={this.props.onLaunchWorkspace}
              isViewActive={this.isExplorerViewActive}
              onFileRenamed={this.handleExplorerRename}
              searchOpen={this.state.searchOpen}
              onToggleSearch={() => this._setSearchOpen(!this.state.searchOpen)}
              searchGetDirtyPath={this.getOpenFileDirtyPath}
              onSearchReplaceApplied={(files) => {
                this.setState(prev => ({ fileExplorerRefresh: prev.fileExplorerRefresh + 1 }));
                const cur = normalizeProjectPath(this.state.currentFile);
                if (cur && files.some(f => normalizeProjectPath(f) === cur)) {
                  // Reload the open (non-dirty — dirty is skipped) viewer to show replaced content.
                  this.setState(prev => ({ fileVersion: (prev.fileVersion || 0) + 1 }));
                }
              }}
              onOpenSearchResult={(path, line, range) => {
                // Capture the viewed project up front for the persistence
                // callback below (same race guard as handleToggleExpandPath):
                // it runs after setState, by which time a same-tick project
                // switch would write the old project's paths under the new
                // project's key. The tryOpenWithSystem call keeps the inline
                // expression per the chat-file-open-scope source contract.
                const viewProject = this.props.projectName;
                if (tryOpenWithSystem(path, 'search')) return;
                // Opening a result finishes any active $EDITOR session (mirrors the viewer's
                // onClose) so the blocked terminal editor is released, not orphaned.
                if (this.state.editorSessionId) {
                  fetch(apiUrl('/api/editor-done'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId: this.state.editorSessionId }),
                  }).catch((err) => reportSwallowed('chat.editor-done', err));
                }
                // Reveal the hit in the adjacent tree too: expand its ancestors so the
                // opened file is visible (same pattern as GitChanges.onOpenFile).
                const parts = path.split('/');
                const ancestors = [];
                for (let i = 1; i < parts.length; i++) ancestors.push(parts.slice(0, i).join('/'));
                this.setState(prev => {
                  const newSet = new Set(prev.fileExplorerExpandedPaths);
                  ancestors.forEach(p => newSet.add(p));
                  return {
                    currentFile: path,
                    scrollToLine: line || 1,
                    scrollToMatch: range || null,
                    currentGitDiff: null,
                    editorSessionId: null,
                    editorFilePath: null,
                    fileVersion: 0,
                    fileExplorerExpandedPaths: newSet,
                  };
                }, () => {
                  saveExpandedPaths(viewProject, this.state.fileExplorerExpandedPaths);
                });
              }}
            />
          )}
          {this.state.gitChangesOpen && (
            <GitChanges
              onAttachToChat={this.handleExplorerAttach}
              onInsertPathToChat={this._handleInsertPathToChat}
              style={{ width: this.state.sidebarWidth }}
              refreshTrigger={this.state.gitChangesRefresh}
              onManualRefresh={() => this.setState(prev => ({ gitChangesRefresh: prev.gitChangesRefresh + 1 }))}
              projectName={this.props.projectName}
              onClose={() => this._setGitChangesOpen(false)}
              onFileClick={(repoPath, filePath, commitHash) => {
                const resolvedPath = repoPath && repoPath !== '.' ? `${repoPath}/${filePath}` : filePath;
                if (tryOpenWithSystem(resolvedPath, 'git-changes')) return;
                if (opensInFileViewer(getPreviewKind(resolvedPath))) {
                  this.setState({ currentGitDiff: null, currentFile: resolvedPath });
                  return;
                }
                this.setState({ currentGitDiff: { repo: repoPath, file: filePath, commit: commitHash || null }, currentFile: null });
              }}
              onOpenFile={(repoPath, filePath) => {
                const resolvedPath = repoPath && repoPath !== '.' ? `${repoPath}/${filePath}` : filePath;
                if (tryOpenWithSystem(resolvedPath, 'git-changes')) return;
                const parts = resolvedPath.split('/');
                const ancestors = [];
                for (let i = 1; i < parts.length; i++) ancestors.push(parts.slice(0, i).join('/'));
                this._setFileExplorerOpen(true);
                const projectName = this.props.projectName;
                this.setState(prev => {
                  const newSet = new Set(prev.fileExplorerExpandedPaths);
                  ancestors.forEach(p => newSet.add(p));
                  return { currentGitDiff: null, currentFile: resolvedPath, scrollToLine: null, scrollToMatch: null, gitChangesOpen: false, fileExplorerExpandedPaths: newSet };
                }, () => {
                  saveExpandedPaths(projectName, this.state.fileExplorerExpandedPaths);
                });
              }}
            />
          )}
          {(this.state.fileExplorerOpen || this.state.gitChangesOpen) && (
            <div className={styles.vResizer} onMouseDown={this.handleSidebarMouseDown} />
          )}
          <div className={styles.chatSection} data-drop-zone="chat">
            <div className={styles.dropZoneMask} aria-hidden="true">{t('ui.dragDropHint')}</div>
            <div
              className={styles.chatSectionFlex}
              data-workspace-panel={this.state.currentFile || this.state.currentGitDiff ? 'document' : undefined}
            >
            {this.state.currentGitDiff && (
              <div className={styles.overlayPanel}>
                <GitDiffView
                  sdkMode={this.props.sdkMode}
                  filePath={this.state.currentGitDiff.file}
                  repoPath={this.state.currentGitDiff.repo}
                  commitHash={this.state.currentGitDiff.commit || null}
                  onClose={() => this.setState({ currentGitDiff: null })}
                  onOpenFile={(path, line) => {
                    const repo = this.state.currentGitDiff?.repo;
                    const resolvedPath = repo && repo !== '.' ? `${repo}/${path}` : path;
                    if (tryOpenWithSystem(resolvedPath, 'git-diff')) return;
                    const parts = resolvedPath.split('/');
                    const ancestors = [];
                    for (let i = 1; i < parts.length; i++) {
                      ancestors.push(parts.slice(0, i).join('/'));
                    }
                    this._setFileExplorerOpen(true);
                    const projectName = this.props.projectName;
                    this.setState(prev => {
                      const newSet = new Set(prev.fileExplorerExpandedPaths);
                      ancestors.forEach(p => newSet.add(p));
                      return {
                        currentGitDiff: null,
                        currentFile: resolvedPath,
                        scrollToLine: line || 1,
                        scrollToMatch: null,
                        gitChangesOpen: false,
                        fileExplorerExpandedPaths: newSet,
                      };
                    }, () => {
                      saveExpandedPaths(projectName, this.state.fileExplorerExpandedPaths);
                    });
                  }}
                />
              </div>
            )}
            {this.state.currentFile && (
              <div className={styles.overlayPanel}>
                {isImageFile(this.state.currentFile) ? (
                  <ImageViewer
                    key={this.state.fileVersion}
                    filePath={this.state.currentFile}
                    editorSession={!!this.state.editorSessionId}
                    onClose={() => {
                      if (this.state.editorSessionId) {
                        fetch(apiUrl('/api/editor-done'), {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ sessionId: this.state.editorSessionId }),
                        }).catch(() => {});
                      }
                      this.setState({ currentFile: null, fileVersion: 0, editorSessionId: null, editorFilePath: null });
                    }}
                  />
                ) : (
                  <FileContentView
                    key={this.state.fileVersion}
                    filePath={this.state.currentFile}
                    scrollToLine={this.state.scrollToLine}
                    scrollToMatch={this.state.scrollToMatch}
                    editorSession={!!this.state.editorSessionId}
                    onUpdateScroll={this.handleUpdateFileScroll}
                    getRestoreScrollSnapshot={this.getFileScrollSnapshot}
                    onConsumeScrollSnapshot={this.handleConsumeFileScroll}
                    onDirtyChange={this.handleFileDirtyChange}
                    onFileMissing={(missingPath) => {
                      this.setState(prev => ({
                        currentFile: prev.currentFile === missingPath ? null : prev.currentFile,
                        fileVersion: prev.currentFile === missingPath ? 0 : prev.fileVersion,
                        scrollToLine: prev.currentFile === missingPath ? null : prev.scrollToLine,
                        scrollToMatch: prev.currentFile === missingPath ? null : prev.scrollToMatch,
                        fileExplorerRefresh: prev.fileExplorerRefresh + 1,
                      }));
                    }}
                    onClose={() => {
                      if (this.state.editorSessionId) {
                        fetch(apiUrl('/api/editor-done'), {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ sessionId: this.state.editorSessionId }),
                        }).catch(() => {});
                      }
                      this.setState({ currentFile: null, fileVersion: 0, editorSessionId: null, editorFilePath: null });
                    }}
                  />
                )}
              </div>
            )}
            {this.state.htmlPreviewFile && this.state.htmlPreviewFile.scope === this._mdProbeScope() && (
              <HtmlPreviewModal
                path={this.state.htmlPreviewFile.path}
                onClose={() => this.setState({ htmlPreviewFile: null })}
                zIndex={1190}
                project={this.props.viewProject || this.props.projectName}
                instance={this.props.viewInstance}
              />
            )}
            {messageList}
            {/* inputStack 把审批面板 + 输入栏包成同一个定位容器，
                面板用 position:absolute; bottom:100% 自动贴在输入栏顶部之上，不遮挡 */}
            <div className={styles.inputStack} ref={this.inputStackRef}>
            {/* 如果父组件处理全局渲染（移动端通过 suppressInlineApprovalPanels），跳过本地渲染 */}
            {!this.props.suppressInlineApprovalPanels && (
              <ToolApprovalPanel
                toolName={this.state.pendingPermission?.toolName}
                toolInput={this.state.pendingPermission?.input}
                requestId={this.state.pendingPermission?.id}
                onAllow={this.handlePermissionAllow}
                onAllowSession={
                  (this.props.sdkMode || (this.state.pendingPermission?.source === 'pty' && this.state.pendingPermission?.ptyPrompt?.options?.length >= 3))
                    ? this.handlePermissionAllowSession
                    : null
                }
                onDeny={this.handlePermissionDeny}
                visible={!!this.state.pendingPermission}
                source={this.state.pendingPermission?.source}
                queueDepth={this.state.permissionQueue.length}
              />
            )}
            {!this.props.suppressInlineApprovalPanels && this.state.pendingPlanApproval && (
              <ToolApprovalPanel
                toolName={CODEX_PLAN_TOOL_NAME}
                toolInput={this.state.pendingPlanApproval.input}
                requestId={this.state.pendingPlanApproval.id}
                onAllow={this.handlePlanApprove}
                onDeny={(id) => this.handlePlanReject(id, '')}
                visible={true}
              />
            )}
            <WorkflowLiveHud />
            {this._renderSdkErrorAnnouncer()}
            {this.props.sdkMode && (this.state.sdkCompacting || this.state.sdkCompactNotices.length > 0) && (() => {
              const n = this.state.sdkCompactNotices[this.state.sdkCompactNotices.length - 1] || {};
              const tokens = (n.preTokens != null && n.postTokens != null)
                ? ` (${Math.round(n.preTokens / 1000)}k → ${Math.round(n.postTokens / 1000)}k)`
                : '';
              return (
                <div className={styles.sdkNoticeBanner} role="status" key={`sdkc-${n.ts}`}>
                  <span>{this.state.sdkCompacting ? t('ui.sdkCompacting') : `${t('ui.sdkCompacted')}${tokens}`}</span>
                  {!this.state.sdkCompacting && (
                    <button
                      type="button"
                      className={styles.sdkNoticeBannerClose}
                      aria-label={t('ui.imageLightbox.close')}
                      onClick={() => this.setState(prev => prev.sdkCompactNotices.at(-1) === n ? { sdkCompactNotices: [] } : null)}
                    >×</button>
                  )}
                </div>
              );
            })()}
            {(this.props.sdkMode || this.props.ptyQueueAvailable) && !this.props.isLocalLog && this.props.sessionUpperBoundTs == null && this._queueInputs().length > 0 && (
              <div className={styles.queueBubbleStack} role="status"
                aria-label={t(this.state.sdkQueuePaused ? 'ui.sdkQueue.paused' : 'ui.chatInput.queueHint')}>
                {this._renderQueueBubbles()}
              </div>
            )}
            {(this.props.sdkMode || this.props.cliMode) && !this.props.isLocalLog && this.props.sessionUpperBoundTs == null && (
              <TaskProgressHud snapshot={this.state.sdkTaskSnapshot} />
            )}
            <ChatInputBar
              onResumeSession={this.props.onResumeSession} resumeInstanceKey={this.props.resumeInstanceKey}
              projectName={this.props.projectName}
              inputRef={this._inputRef}
              draftRef={this._draftRef}
              inputEmpty={this.state.inputEmpty}
              inputSuggestion={this.state.inputSuggestion}
              terminalVisible={terminalVisible}
              sdkMode={this.props.sdkMode}
              slashMenuOpen={this.state.slashMenu.open && (!terminalVisible || this.props.sdkMode) && !this.props.isLocalLog}
              slashMenuGroups={slashMenuModel.groups}
              slashMenuActiveIndex={this.state.slashMenu.activeIndex}
              slashMenuLoading={slashMenuLoading}
              onSlashMenuHover={this.handleSlashMenuHover}
              onSlashMenuSelect={this.handleSlashMenuSelect}
              onSlashMenuClose={this._closeSlashMenu}
              onKeyDown={this.handleInputKeyDown}
              onChange={this.handleInputChange}
              onSend={this.handleInputSend}
              onStop={this.handleInputStop}
              onSuggestionClick={this.handleSuggestionToTerminal}
              onUploadPath={this.handleUploadPath}
              onAttachPath={(path, isDir) => this._addPendingImage(path, 'explorer', isDir)}
              presetItems={this.state.presetItems}
              onPresetSend={this.handlePresetSend}
              onOpenPresetModal={() => this.setState({ mobilePresetModalVisible: true })}
              onOpenCompactionSettings={this.props.cliMode && !this.props.isLocalLog ? () => this.setState({ compactionModalVisible: true }) : null}
              onOpenScheduleModal={(this.props.cliMode && !this.props.isLocalLog && (this.props.viewProject || this.props.projectName))
                ? () => this.setState({ scheduleModalVisible: true }) : null}
              onOpenUltraPlan={this.props.cliMode
                ? (isMobile ? () => this.setState({ ultraplanModalOpen: true }) : () => this.setState({ ultraplanPopoverOpen: true }))
                : null}
              ultraplanPopover={(!isMobile && this.props.cliMode) ? {
                open: this.state.ultraplanPopoverOpen,
                onOpenChange: this._ultraplanPopoverOnOpenChange,
                overlayInnerStyle: ultraplanOverlayInnerStyle(this.state.ultraplanPopoverSize),
                content: (
                  <UltraplanPanel
                    variant={this.state.ultraplanVariant}
                    prompt={this.state.ultraplanPrompt}
                    files={this.state.ultraplanFiles}
                    customExperts={this.state.customUltraplanExperts}
                    expertOrder={this.state.ultraplanExpertOrder}
                    expertHidden={this.state.ultraplanExpertHidden}
                    onVariantChange={(v) => this.setState({ ultraplanVariant: v })}
                    onPromptChange={(p) => this.setState({ ultraplanPrompt: p })}
                    onSend={this._handleUltraplanSend}
                    onUpload={this._handleUltraplanUpload}
                    onPaste={this._handleUltraplanPaste}
                    onRemoveFile={this._handleUltraplanRemoveFile}
                    onClose={() => this.setState({ ultraplanPopoverOpen: false })}
                    onOpenManager={() => this.setState({ ultraplanManagerOpen: true })}
                    onOpenCustomEditor={this._openCustomUltraplanEditor}
                    onPreviewImage={(lb) => this.setState({ ultraplanLightbox: lb })}
                    onConfirmingChange={(open) => this.setState({ ultraplanConfirming: open })}
                    onSizeChange={(size) => this.setState({ ultraplanPopoverSize: size })}
                  />
                ),
              } : null}
              onClearContext={this.props.cliMode ? () => {
                Modal.confirm({
                  title: t('ui.chatInput.clearContextConfirm'),
                  okType: 'danger',
                  okText: t('ui.chatInput.clearContext'),
                  onOk: this._doClearContext,
                });
              } : null}
              onClearContextNow={this.props.cliMode ? this._doClearContext : null}
              isStreaming={uiStreaming}
              pendingImages={this.state.pendingImages}
              onRemovePendingImage={this._removePendingImage}
              pendingQuotes={this.state.pendingQuotes}
              onRemovePendingQuote={this._removePendingQuote}
              uploadingItems={this.state.uploadingItems}
              sendDeferred={this.state.sendDeferred}
              onUploadStart={this.handleUploadStart}
              onUploadEnd={this.handleUploadEnd}
              proxyChip={proxyChipNode}
              promptNavPopover={this._useComposerPromptNav() ? {
                open: this.state.promptNavOpen,
                onOpenChange: (open) => {
                  this.setState({ promptNavOpen: open });
                  if (open) void this.props.onLoadAllHistory?.();
                },
                content: this._buildUserPromptNav(),
                // Same avatar asset as the sidebar entry — keeps the "this is your prompts"
                // visual metaphor after the move into the composer.
                avatarSrc: this.props.userProfile?.avatar,
              } : null}
              scheduleNavProps={this._useComposerPromptNav() && !this.props.isLocalLog
                && (this.props.viewProject || this.props.projectName) ? {
                  project: this.props.viewProject || this.props.projectName,
                  instance: this.props.viewInstance || this.props.resumeInstanceKey || null,
                  onOpenTask: (taskId) => this.setState({ scheduleModalVisible: true, scheduleModalTaskId: taskId }),
                  modalOpen: this.state.scheduleModalVisible,
                } : null}
              setContextBarSlot={this.props.setContextBarSlot}
              approvalsReviewer={this.props.approvalsReviewer}
              onApprovalsReviewerChange={this.props.onApprovalsReviewerChange}
              planAutoApproveSeconds={this.props.planAutoApproveSeconds}
              onPlanAutoApproveChange={this.props.onPlanAutoApproveChange} askAutoAnswerMinutes={this.props.askAutoAnswerMinutes} onAskAutoAnswerChange={this.props.onAskAutoAnswerChange}
            />
            </div>
            {!(isMobile && !isPad) && (
              <ProxyModal
                open={this.state.proxyModalVisible}
                onClose={() => this.setState({ proxyModalVisible: false })}
                proxyProfiles={this.props.proxyProfiles}
                activeProxyId={this.props.activeProxyId} proxyRoles={this.props.proxyRoles} proxyOfficialDefault={this.props.proxyOfficialDefault} proxyRoleRouting={this.props.proxyRoleRouting}
                proxyProfilesLoadError={this.props.proxyProfilesLoadError}
                defaultConfig={this.props.defaultConfig}
                onProxyProfileChange={this.props.onProxyProfileChange}
              />
            )}
            <UltraPlanModal
              open={this.state.ultraplanModalOpen}
              variant={this.state.ultraplanVariant}
              prompt={this.state.ultraplanPrompt}
              files={this.state.ultraplanFiles}
              customExperts={this.state.customUltraplanExperts}
              expertOrder={this.state.ultraplanExpertOrder}
              expertHidden={this.state.ultraplanExpertHidden}
              onClose={() => this.setState({ ultraplanModalOpen: false })}
              onVariantChange={(v) => this.setState({ ultraplanVariant: v })}
              onPromptChange={(t) => this.setState({ ultraplanPrompt: t })}
              onSend={this._handleUltraplanSend}
              onUpload={this._handleUltraplanUpload}
              onPaste={this._handleUltraplanPaste}
              onRemoveFile={this._handleUltraplanRemoveFile}
              onOpenCustomEditor={this._openCustomUltraplanEditor}
              onOpenManager={() => this.setState({ ultraplanManagerOpen: true })}
              modalSize={this.state.ultraplanModalSize}
              onModalSizeChange={this._handleUltraplanModalSizeChange}
            />
            {this.state.queueEdit && <QueueEditModal
              key={this.state.queueEdit.id}
              open
              parsed={this.state.queueEdit.parsed}
              saving={this.state.queueEditSaving}
              customExperts={this.state.customUltraplanExperts}
              expertOrder={this.state.ultraplanExpertOrder}
              expertHidden={this.state.ultraplanExpertHidden}
              uploadFile={uploadFileAndGetPath}
              onSave={this._saveQueueEdit}
              onClose={this._closeQueueEdit}
              onUpdatePreferences={patch => {
                this.setState(patch);
                this.props.onUpdatePreferences?.(patch);
              }}
            />}
            <CustomUltraplanEditModal
              open={this.state.customUltraplanEditOpen}
              initial={this.state.customUltraplanEditing}
              onSave={this._saveCustomUltraplanExpert}
              onDelete={this._deleteCustomUltraplanExpert}
              onClose={this._closeCustomUltraplanEditor}
            />
            <UltraplanExpertManagerModal
              open={this.state.ultraplanManagerOpen}
              customExperts={this.state.customUltraplanExperts}
              order={this.state.ultraplanExpertOrder}
              hidden={this.state.ultraplanExpertHidden}
              onPersist={({ order, hidden }) => this._ultraplan.persistExpertLayout({ order, hidden })}
              onClose={() => this.setState({ ultraplanManagerOpen: false })}
            />
            {this.state.ultraplanLightbox && (
              <ImageLightbox
                src={this.state.ultraplanLightbox.src}
                alt={this.state.ultraplanLightbox.alt}
                zIndex={1200}
                onClose={() => this.setState({ ultraplanLightbox: null })}
              />
            )}
            </div>
          </div>
          {cliMode && !this.props.sdkMode && !isMobile && onToggleTerminal && (
            <button
              type="button"
              className={styles.terminalToggle}
              aria-expanded={terminalVisible}
              onClick={onToggleTerminal}
              title={terminalVisible ? t('ui.collapseTerminal') : t('ui.expandTerminal')}
            >
              <svg viewBox="0 0 8 24" width="8" height="24">
                {terminalVisible
                  ? <path d="M4 8 L7 12 L4 16" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                  : <path d="M4 8 L1 12 L4 16" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
                }
              </svg>
            </button>
          )}
          {terminalVisible && !isMobile && (
            <>
              <div className={`${styles.vResizer} ${styles.terminalResizer}`} onMouseDown={this.handleSplitMouseDown} />
              <div className={styles.terminalPanelWrap} data-workspace-panel style={{ width: terminalWidth }} data-drop-zone="chat">
                <div className={styles.dropZoneMask} aria-hidden="true">{t('ui.dragDropHint')}</div>
                <TerminalPanel onResumeSession={this.props.onResumeSession} resumeInstanceKey={this.props.resumeInstanceKey} projectName={this.props.projectName} key={this.props.sdkMode ? 'sdk-scratch' : 'pty'}
                  scratchOnly={this.props.sdkMode} scratchOpen={terminalVisible}
                  preferences={this.props.preferences} onUpdatePreferences={this.props.onUpdatePreferences} onEditorOpen={this._handleEditorOpen} onFilePath={(path) => {
                  // 加入 pendingImages，在终端 Enter 时统一注入 PTY
                  this._addPendingImage(path, 'terminal');
                }}
                pendingImages={this.state.pendingImages}
                onRemovePendingImage={this._removePendingImage}
                onClearPendingImages={this._clearPendingImages}
                modelName={displayedSessionModelName}
                getChatScroller={() => this._getScrollContainer()}
                onClearContextOptimistic={this.props.onClearContextOptimistic}
                setContextBarSlot={this.props.setContextBarSlot}
                approvalsReviewer={this.props.approvalsReviewer}
                onApprovalsReviewerChange={this.props.onApprovalsReviewerChange}
                planAutoApproveSeconds={this.props.planAutoApproveSeconds}
                onPlanAutoApproveChange={this.props.onPlanAutoApproveChange} askAutoAnswerMinutes={this.props.askAutoAnswerMinutes} onAskAutoAnswerChange={this.props.onAskAutoAnswerChange}
                />
              </div>
            </>
          )}
        </WorkspaceSplit>
      </div>
      <TeamModal session={this.state.teamModalSession} requests={this.props.requests} mainAgentSessions={this.props.mainAgentSessions} collapseToolResults={this.props.collapseToolResults} expandThinking={this.props.expandThinking} showFullToolContent={this.props.showFullToolContent} userProfile={this.props.userProfile} onViewRequest={this.props.onViewRequest} isHistoryLog={this._getIsHistoryLog()} lang={this.props.lang} onClose={() => this.setState({ teamModalSession: null })} />
      <WorkflowRunsModal run={this.state.workflowModalRun} onClose={() => this.setState({ workflowModalRun: null })} />
      <UserPromptsModal open={this.state.userPromptsModalOpen} requests={this.props.requests} onClose={() => this.setState({ userPromptsModalOpen: false })} />
      <PresetModal open={this.state.mobilePresetModalVisible} onClose={() => this.setState({ mobilePresetModalVisible: false })} items={this.state.presetItems} onItemsChange={(items) => this.setState({ presetItems: items })} onSavePresets={(payload) => { if (this.props.onUpdatePreferences) this.props.onUpdatePreferences(payload); }} />
      <CompactionSettingsModal key={`compact-${this.props.viewInstance || this.props.resumeInstanceKey || this.props.viewProject || this.props.projectName || 'bound'}`}
        open={this.state.compactionModalVisible} onClose={() => this.setState({ compactionModalVisible: false })}
        instance={this.props.viewInstance || this.props.resumeInstanceKey || null} project={this.props.viewProject || this.props.projectName || null} />
      <ScheduleTaskModal
        key={this.props.viewInstance || this.props.resumeInstanceKey || 'bound'}
        open={this.state.scheduleModalVisible}
        onClose={() => this.setState({ scheduleModalVisible: false, scheduleModalTaskId: null })}
        project={this.props.viewProject || this.props.projectName || null}
        instance={this.props.viewInstance || this.props.resumeInstanceKey || null}
        serverTimezone={this.props.serverTimezone || null}
        initialTaskId={this.state.scheduleModalTaskId}
        onResumeSession={this.props.isLocalLog ? null : this.props.onResumeSession}
      />
      {this._renderSelectionQuotePopup()}
    </>);
  }
}

export default ChatView;
