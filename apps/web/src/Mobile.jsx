import React from 'react';
import { ConfigProvider, Spin, Button, Badge, Switch, Select, Modal, message, Radio, Tooltip } from 'antd';
import { BranchesOutlined, DeleteOutlined, RollbackOutlined, UploadOutlined, QuestionCircleOutlined, FileTextOutlined } from '@ant-design/icons';
import AppBase, { styles, OPTIMISTIC_CLEAR_PERCENT } from './AppBase';
import { isIOS, isPad, setViewMode } from './env';
import { isMainAgent } from "@cxv/core/contentFilter";
import { sortSkillsDefault } from './utils/skillsParser';
import { handleSkillToggle, handleSkillDelete } from './utils/skillModalController';
import { getDisplayedSessionModelName, computeContextPercent, contextUsageForView, sumUsageContextTokens } from './utils/helpers';
import { getLatestSessionByActivity } from './utils/sessionManager';
import { contextSeverityColor } from './utils/formatters';
import { PLAN_AUTO_APPROVE_OPTIONS, autoApproveSelectOptions, askAutoAnswerSelectOptions, askAutoAnswerUiValue, askAutoAnswerPrefValue } from './utils/autoApproveOptions';
import { approvalReviewerSelectOptions } from './utils/approvalReviewerOptions';
import ChatView from './components/chat/ChatView';
import { ResumeSessionsList } from './components/chat/ResumeSessionsPopover';
import TerminalPanel from './components/terminal/TerminalPanel';
import { TerminalWsProvider } from './components/terminal/TerminalWsContext';
import ToolApprovalPanel from './components/approval/ToolApprovalPanel';
import ApprovalModal from './components/approval/ApprovalModal';
import MobileGitDiff from './components/mobile/MobileGitDiff';
import MobileFileExplorer from './components/mobile/MobileFileExplorer';
import WorkspaceManagerModal from './components/mobile/WorkspaceManagerModal';
import MobileStats from './components/mobile/MobileStats';
import VoicePackSettings from './components/settings/VoicePackSettings';
import CachePopoverContent from './components/dashboard/CachePopoverContent';
import DetailPanel from './components/dashboard/DetailPanel';
import FileBrowserModal from './components/files/FileBrowserModal';
import MemoryDetailModal from './components/common/MemoryDetailModal';
import SkillsManagerModal from './components/settings/SkillsManagerModal';
import ProjectPrefsManagerModal from './components/settings/ProjectPrefsManagerModal';
import PluginModal from './components/settings/PluginModal';
import PluginPanelModal from './components/plugins/PluginPanelModal';
import { PanelIcon } from './components/plugins/panelIcons';
import { fetchPluginPanels, invalidatePluginPanels, panelTitle } from './utils/pluginPanels';
import ProcessModal from './components/settings/ProcessModal';
import ProxyModal from './components/settings/ProxyModal';
import OpenFolderIcon from './components/common/OpenFolderIcon';
import { t, getLang, setLang, LANG_OPTIONS } from './i18n';
import { useProjectAlias } from './hooks/useProjectAlias';
import { apiUrl } from './utils/apiUrl';
import { CODEX_PLAN_TOOL_NAME } from './utils/toolNameAliases.js';
import * as SeqLoaders from './utils/seqResourceLoaders';

// Bridge useProjectAlias into the mobile ctx label. Mobile-side is read-only
// for phase 1 — edit entry lives in AppHeader only because the mobile bar is
// tight and aliasing on mobile is less common. Cross-tab / same-tab updates
// still propagate here via the hook so a desktop alias edit reflects on
// mobile without reload.
function MobileCtxLabelText({ projectName }) {
  const alias = useProjectAlias(projectName);
  const base = `${t('ui.liveMonitoring')}${projectName ? `: ${projectName}` : ''}`;
  return <>{base}{alias ? ` (${alias})` : ''}</>;
}

class Mobile extends AppBase {
  constructor(props) {
    super(props);
    this.mobileBodyRef = React.createRef();
    // 移动端专属 state
    Object.assign(this.state, {
      mobileResumeVisible: new URLSearchParams(window.location.search).get('resume') === '1',
      mobileMenuVisible: false,
      mobileStatsVisible: false,
      mobileGitDiffVisible: false,
      mobileChatVisible: false,
      mobileLogMgmtVisible: false,
      mobilePromptVisible: false,
      mobileSettingsVisible: false,
      projectPrefsModalOpen: false,
      mobileTerminalVisible: false,
      mobileFileExplorerVisible: false,
      workspaceManagerVisible: false,
      mobileCachePanelVisible: false,  // 手机模式：点击血条划出的侧边抽屉
      globalPermission: null,     // { permission, handlers } — 全局权限审批浮层
      globalPlanApproval: null,   // { plan, handlers } — 全局计划审批浮层
      hasGit: true,
      terminalPendingImages: [],  // 终端面板独立的 pending 图片/文件
      // ─── 血条 popover/抽屉用的状态（与 AppHeader 同语义）─────────
      // null=loading / false=失败 / 数组=加载结果。workspace 切换由 componentDidUpdate + seq 控制。
      _fsSkills: null,
      _memory: null,
      _memoryRefreshing: false,
      _memoryDetail: null,
      // AGENTS.md 候选清单 + 明细（与 AppHeader 等价；分槽避免与 _memoryDetail 交叉）
      _codexMd: null,
      _codexMdDetail: null,
      _targetBrowser: null,
      // 与 PC 端对齐:插件管理 / CXV进程管理 / 代理热切换 modal 仅持 open 状态;
      // 实际数据 + handler 都在 PluginModal/ProcessModal/ProxyModal 内部
      pluginModalVisible: false,
      processModalVisible: false,
      proxyModalVisible: false,
      pluginPanels: [], activePluginPanel: null, pluginPanelAttempt: 0,
      // 与 AppHeader._skillsModal 同结构；toggling 用 Set 跟踪正在切换的 skill key。
      _skillsModal: { open: false, loading: false, skills: [], error: null, toggling: new Set() },
    });
    this._lastContextPercent = 0;
    this._fsSkillsSeq = 0;
    this._memorySeq = 0;
    this._memoryDetailSeq = 0;
    this._codexMdSeq = 0;
    this._codexMdDetailSeq = 0;
  }

  _refreshPluginPanels = async (force = false) => {
    const { panels } = await fetchPluginPanels({ force });
    if (panels) this.setState({ pluginPanels: panels });
  };

  _handlePluginModalClose = () => {
    this.setState({ pluginModalVisible: false });
    invalidatePluginPanels();
    this._refreshPluginPanels(true);
  };

  // Stable close handler: PluginPanelModal's focus/Escape effects must not re-run on
  // parent re-renders (streaming updates) — an inline arrow would be a new identity each time.
  _handlePluginPanelClose = () => this.setState({ activePluginPanel: null });

  // 关掉所有移动端互斥 overlay。每次打开任一 overlay 时先调用此方法，
  // 避免 9+ 处 setState 漏键导致两个 overlay 叠加（review 反馈：closeAll helper 比逐处加 key 安全）。
  closeMobileResume = () => {
    this.setState({ mobileResumeVisible: false });
    const url = new URL(window.location.href);
    url.searchParams.delete('resume');
    window.history.replaceState(null, '', url.href);
  };

  _closeAllMobileOverlays() {
    return {
      mobileResumeVisible: false,
      mobileMenuVisible: false,
      mobileStatsVisible: false,
      mobileGitDiffVisible: false,
      mobileChatVisible: false,
      mobileLogMgmtVisible: false,
      mobilePromptVisible: false,
      mobileSettingsVisible: false,
      mobileTerminalVisible: false,
      mobileFileExplorerVisible: false,
      workspaceManagerVisible: false,
      mobileCachePanelVisible: false,
      // PC-aligned modals: 也纳入互斥关闭, 避免点击其他菜单项时这 3 个仍残留
      pluginModalVisible: false,
      processModalVisible: false,
      proxyModalVisible: false,
      activePluginPanel: null,
    };
  }

  reloadFsSkills = async () => SeqLoaders.loadFsSkills(this, { isLocalLog: this._isLocalLog });

  // 打开 skills 管理 modal。同时关闭 cache 抽屉避免两个 overlay 叠加。
  // 与 AppHeader.handleOpenSkillsModal 同语义；区别只在于关闭 cache UI 的字段名（mobileCachePanelVisible vs _cachePopoverOpen）。
  handleOpenSkillsModal = async () => {
    const cached = this.state._fsSkills;
    const needFetch = !Array.isArray(cached);
    this.setState(prev => ({
      _skillsModal: {
        open: true,
        loading: needFetch,
        // 默认排序只在「打开面板」时套用（项目级优先于用户级）；开关期间不重排，避免列表抖动
        skills: Array.isArray(cached) ? sortSkillsDefault(cached) : [],
        error: null,
        toggling: prev._skillsModal?.toggling || new Set(),
      },
      mobileCachePanelVisible: false,
    }), () => this._onCachePanelOpenChange(false));
    if (needFetch) {
      const result = await this.reloadFsSkills();
      this.setState(prev => ({
        _skillsModal: {
          ...prev._skillsModal,
          loading: false,
          skills: result.ok ? sortSkillsDefault(result.skills) : [],
          error: result.ok ? null : result.reason,
        },
      }));
    }
  };

  // 开关 / 永久删除逻辑抽到 src/utils/skillModalController.js（与 AppHeader 共用，避免镜像漂移）
  handleToggleSkill = (skill) => handleSkillToggle(this, skill);

  handleDeleteSkill = (skill) => handleSkillDelete(this, skill);

  loadMemory = async () => SeqLoaders.loadCodexMemories(this);

  // 与 AppHeader.handleRefreshMemory 同语义：用户主动刷新带 toast 反馈，
  // stale（快速重复操作/卸载）保持静默不误报失败。
  handleRefreshMemory = async () => {
    if (this.state._memoryRefreshing) return;
    this.setState({ _memoryRefreshing: true });
    const seq = ++this._memorySeq;
    let ok = false;
    let stale = false;
    try {
      const r = await fetch(apiUrl('/api/codex-memories'));
      const data = await r.json();
      if (seq !== this._memorySeq) { stale = true; }
      else if (!r.ok) { this.setState({ _memory: false }); }
      else { this.setState({ _memory: data }); ok = true; }
    } catch {
      if (seq !== this._memorySeq) stale = true;
      else this.setState({ _memory: false });
    } finally {
      if (!stale) this.setState({ _memoryRefreshing: false });
    }
    if (stale) return;
    if (ok) message.success(t('ui.memoryRefreshSuccess'));
    else message.error(t('ui.memoryRefreshFailed'), 5);
  };

  loadMemoryDetail = async (name) => {
    const seq = ++this._memoryDetailSeq;
    this.setState({ _memoryDetail: { name, file: name, loading: true } });
    try {
      const r = await fetch(apiUrl(`/api/codex-memories?file=${encodeURIComponent(name)}`));
      const data = await r.json();
      if (seq !== this._memoryDetailSeq) return;
      if (!r.ok) {
        this.setState({ _memoryDetail: { name, file: name, error: data.error || `http:${r.status}` } });
        return;
      }
      this.setState({ _memoryDetail: { name: data.file || name, file: data.file || name, content: data.content || '' } });
    } catch (e) {
      if (seq === this._memoryDetailSeq) {
        this.setState({ _memoryDetail: { name, file: name, error: e.message || 'network' } });
      }
    }
  };

  // 抽屉打开瞬间懒加载（iPad / 手机点击血条的 onClick 都会调用）。
  // 仅在 open=true 且数据未加载（null）时触发 fetch，与 AppHeader.onOpenChange 同语义。
  _onCachePanelOpenChange = (open) => {
    if (open && this.state._fsSkills === null && !this._isLocalLog) this.reloadFsSkills();
    if (open && this.state._memory === null) this.loadMemory();
    if (open && this.state._codexMd === null) this.loadCodexMdList();
  };

  loadCodexMdList = async () => SeqLoaders.loadCodexMdList(this);

  // 点击 chip → 拉明细到 _codexMdDetail；标题用"<scope> · <tail>"组合。
  loadCodexMdDetail = async (id, tail, scope) => {
    const seq = ++this._codexMdDetailSeq;
    const scopeLabel = scope === 'global' ? t('ui.codexMdScopeGlobal') : t('ui.codexMdScopeProject');
    const title = `${scopeLabel} · ${tail}`;
    this.setState({ _codexMdDetail: { name: title, id, loading: true } });
    try {
      const r = await fetch(apiUrl(`/api/codex-md?id=${encodeURIComponent(id)}`));
      const data = await r.json();
      if (seq !== this._codexMdDetailSeq) return;
      if (!r.ok) {
        this.setState({ _codexMdDetail: { name: title, id, error: data.error || `http:${r.status}` } });
        return;
      }
      this.setState({ _codexMdDetail: { name: title, id, content: data.content || '' } });
    } catch (e) {
      if (seq === this._codexMdDetailSeq) {
        this.setState({ _codexMdDetail: { name: title, id, error: e.message || 'network' } });
      }
    }
  };

  openCodexMdFolder = () => {
    const detail = this.state._codexMdDetail;
    if (detail?.id) this.setState({ _targetBrowser: { target: { kind: 'codex-md', id: detail.id }, label: detail.name, instance: new URLSearchParams(window.location.search).get('instance') } });
  };

  openSkillFolder = (skill) => {
    if (skill?.path) this.setState({ _targetBrowser: { target: { kind: 'skill', source: skill.source, path: skill.path }, label: skill.name, instance: new URLSearchParams(window.location.search).get('instance') } });
  };

  closeTargetBrowser = () => this.setState({ _targetBrowser: null });



  componentDidMount() {
    super.componentDidMount();
    this._refreshPluginPanels();
    // 检测项目是否有 git（优先多仓库 API，回退旧 API）
    const gitStatusUrl = apiUrl('/api/git-status');
    fetch(apiUrl('/api/git-repos')).then(r => r.ok ? r.json() : Promise.reject()).then(data => {
      if (!data.repos?.length) this.setState({ hasGit: false, mobileGitDiffVisible: false });
    }).catch(() => {
      fetch(gitStatusUrl).then(r => {
        if (!r.ok) this.setState({ hasGit: false, mobileGitDiffVisible: false });
      }).catch(() => this.setState({ hasGit: false, mobileGitDiffVisible: false }));
    });
    // iOS 虚拟键盘弹出时，Safari 会滚动整个文档将页面上推，
    // 导致导航栏消失在视口之外。通过 visualViewport 的 resize + scroll
    // 事件同步可见区域的高度和偏移，用 fixed 定位将布局锁定在可见区域内。
    if (isIOS && !isPad && window.visualViewport) {
      this._onVisualViewportChange = () => {
        const el = this._layoutRef.current;
        if (!el) return;
        const vv = window.visualViewport;
        el.style.position = 'fixed';
        el.style.top = `${vv.offsetTop}px`;
        el.style.height = `${vv.height}px`;
        el.style.width = '100%';
        el.style.left = '0';
      };
      window.visualViewport.addEventListener('resize', this._onVisualViewportChange);
      window.visualViewport.addEventListener('scroll', this._onVisualViewportChange);
      this._onVisualViewportChange();
    }
    // iPad/侧边栏模式 → 全览(pc) 的切换。
    // Electron：只跟随右上角开关（device mode 状态），不随窗口宽度变化；挂载时按当前状态对齐。
    // 浏览器：窗口 ≥ 1400px 时弹框提示切换到全览模式（原行为不变）。
    if (isPad) {
      const inElectronTab = typeof window !== 'undefined' && !!window.tabBridge;
      this._modeSwitchDialog = null;
      if (inElectronTab) {
        this._onDeviceMode = (on) => {
          const target = on ? 'pad' : 'pc';
          if (localStorage.getItem('cxv_viewMode') !== target) setViewMode(target);
        };
        this._disposeDeviceMode = window.tabBridge.onDeviceModeChange?.(this._onDeviceMode);
        window.tabBridge.requestDeviceMode?.();
      } else {
        this._mqlWide = window.matchMedia('(min-width: 1400px)');
        this._onWideChange = (e) => {
          if (e.matches) {
            this._modeSwitchDialog = Modal.confirm({
              title: t('ui.modeSwitchTitle'),
              content: t('ui.modeSwitchToFullView'),
              okText: t('ui.ok'),
              onOk: () => { this._modeSwitchDialog = null; setViewMode('pc'); },
              onCancel: () => { this._modeSwitchDialog = null; },
            });
          } else if (this._modeSwitchDialog) {
            this._modeSwitchDialog.destroy();
            this._modeSwitchDialog = null;
          }
        };
        this._mqlWide.addEventListener('change', this._onWideChange);
      }
    }
  }

  componentWillUnmount() {
    if (this._onVisualViewportChange && window.visualViewport) {
      window.visualViewport.removeEventListener('resize', this._onVisualViewportChange);
      window.visualViewport.removeEventListener('scroll', this._onVisualViewportChange);
    }
    if (this._disposeDeviceMode) { this._disposeDeviceMode(); this._disposeDeviceMode = null; }
    if (this._mqlWide) {
      this._mqlWide.removeEventListener('change', this._onWideChange);
    }
    if (this._modeSwitchDialog) {
      this._modeSwitchDialog.destroy();
      this._modeSwitchDialog = null;
    }
    // 与 AppHeader.componentWillUnmount 对齐：让在途 reloadFsSkills / loadMemory /
    // handleRefreshMemory / loadMemoryDetail 的回包 seq 校验失败 → 不会 setState 到
    // 已卸载组件，也不会触发 toast。
    this._fsSkillsSeq++;
    this._memorySeq++;
    this._memoryDetailSeq++;
    this._codexMdSeq++;
    this._codexMdDetailSeq++;
    super.componentWillUnmount();
  }

  componentDidUpdate(prevProps, prevState) {
    if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
    // workspace 切换：skills/AGENTS.md 属项目资源；Codex memories 是 CODEX_HOME 全局资源，不作废。
    if (prevState.projectName !== this.state.projectName) {
      this._fsSkillsSeq++;
      this._codexMdSeq++;
      this._codexMdDetailSeq++;
      this.setState({
        _fsSkills: null,
        _codexMd: null,
        _codexMdDetail: null,
        _targetBrowser: null,
      });
    }
  }

  // ─── 对话中文件路径点击 → 打开移动端文件浏览器 ────────────
  _handleMobileOpenFile = (filePath, ancestors) => {
    // local log 模式下不打开文件浏览器
    if (this.state.localLogFile) return;
    this.setState({
      ...this._closeAllMobileOverlays(),
      mobileFileExplorerVisible: true,
      mobileFileExplorerTarget: { file: filePath, ancestors: ancestors || [] },
    });
  };

  // ─── 移动端渲染 ────────────────────────────────────────

  handlePendingPermission = (data) => { this.setState({ globalPermission: data }); };
  handlePendingPlanApproval = (data) => { this.setState({ globalPlanApproval: data }); };

  // 拖拽上传逻辑已上提到 AppBase；Mobile 仅 override 两个分发钩子：终端可见时落入
  // terminalPendingImages（图片队列），否则落入 pendingUploadPaths。toTerminal 在 drop
  // 时刻捕获（经基类 _onDrop 的 _captureDropContext），保证上传期间切换终端不改变目标。
  _captureDropContext() { return { toTerminal: this.state.mobileTerminalVisible && !this.state.sdkMode }; }

  _dispatchUploadedFiles(results, ctx) {
    const uploaded = results.filter(Boolean);
    if (!uploaded.length) return;
    if (ctx?.toTerminal) {
      this.setState(prev => ({
        terminalPendingImages: [...prev.terminalPendingImages, ...uploaded.map(r => ({ path: r.path, source: 'drop' }))],
      }));
    } else {
      this.setState(prev => ({
        pendingUploadPaths: [...(prev.pendingUploadPaths || []), ...uploaded.map(r => `"${r.path}"`)],
      }));
    }
  }

  _handleTerminalFilePath = (path) => {
    this.setState(prev => ({
      terminalPendingImages: [...prev.terminalPendingImages, { path, source: 'terminal' }],
    }));
  };

  _handleRemoveTerminalImage = (idx) => {
    this.setState(prev => ({
      terminalPendingImages: prev.terminalPendingImages.filter((_, i) => i !== idx),
    }));
  };

  _handleClearTerminalImages = () => {
    this.setState({ terminalPendingImages: [] });
  };

  render() {
    const { filteredRequests, selectedRequest, fileLoading, fileLoadingCount, mainAgentSessions } = this.renderPrepare();
    const prefs = this._prefValues();
    // 「仅展示当前会话」锁定：切到「以 pin 会话结尾」（与 App 同口径，见 _displaySessionsFor）。
    const { sessions: displaySessions, upperBoundTs: sessionUpperBoundTs } = this._displaySessionsFor(mainAgentSessions);

    // 工作区选择器模式
    if (this.state.workspaceMode) {
      return this.renderWorkspaceMode();
    }

    const mobileIsLocalLog = !!this._isLocalLog;
    const showHistoricalRequests = mobileIsLocalLog && mainAgentSessions.length === 0 && filteredRequests.length > 0;
    // Header identity follows the conversation actually displayed after the
    // current-session/pin slice, rather than whichever request happened to be
    // the global log tail.
    const mobileDisplayAnchor = (!mobileIsLocalLog && prefs.onlyCurrentSession && sessionUpperBoundTs != null)
      ? displaySessions[displaySessions.length - 1]
      : getLatestSessionByActivity(displaySessions);
    const mobileModelName = getDisplayedSessionModelName(displaySessions, mobileDisplayAnchor);

    // contextPercent 计算抽到 render 顶部：header 血条 + 抽屉里的 CachePopoverContent 都要用同一份。
    // 与原 IIFE 同语义；side effect（_lastContextPercent 更新）也搬上来一次性做完。
    // 反向找最后一条带 usage 的 MainAgent 一次，contextPercent 与 mobileContextTokens 共用
    // （以前 mobileContextTokens 单独扫 + fallback 分支再扫，是 2*O(N)）
    let mobileContextPercent = 0;
    let mobileContextTokens = 0, lastMainAgent = null;
    if (!mobileIsLocalLog) {
      const contextWindow = this.state.contextWindow;
      if (filteredRequests.length > 0) {
        for (let i = filteredRequests.length - 1; i >= 0; i--) {
          if (isMainAgent(filteredRequests[i]) && filteredRequests[i].response?.body?.usage) {
            lastMainAgent = filteredRequests[i];
            break;
          }
        }
      }
      // Native per-turn window math shared with the desktop header via
      // utils/helpers.computeContextPercent.
      mobileContextTokens = sumUsageContextTokens(contextUsageForView({ contextWindow, lastMainAgent }));
      mobileContextPercent = computeContextPercent({
        contextWindow,
        lastMainAgent,
      });
      // /clear 后 contextBarLocked 强制血条 0K (0%)，直到用户发出非 /clear 消息（详见 AppBase）。
      if (this.state.contextBarLocked) {
        this._lastContextPercent = 0;
        mobileContextPercent = 0;
        mobileContextTokens = 0;
      } else {
        if (this.state.contextBarOptimistic) mobileContextPercent = OPTIMISTIC_CLEAR_PERCENT;
      }
    }

    const wsOpen = !mobileIsLocalLog;

    return (
      <TerminalWsProvider open={wsOpen}>
      <ApprovalModal
        enabled={isPad && this.state.approvalPrefs.modalEnabled}
        soundEnabled={this.state.approvalPrefs.soundEnabled}
        voicePackPrefs={this.state.approvalPrefs.voicePack}
        approvalGlobal={this.state.approvalGlobal}
        dismissedIds={this.state.approvalDismissedIds}
        onDismiss={this.handleApprovalDismiss}
        onJumpTab={this.handleApprovalJumpTab}
        otherTabs={this.state.approvalOtherTabs}
      >
      <ConfigProvider theme={this.themeConfig}>
      <div className={styles.mobileCLIRoot} ref={this._layoutRef} onDragOver={this._onDragOver} onDragLeave={this._onDragLeave} onDrop={this._onDrop}>
        {this.state.isDragging && (
          <div className={styles.dragOverlay}>
            <div className={styles.dragOverlayContent}>
              <UploadOutlined className={styles.dragIcon} />
              <p>{t('ui.dragDropHint')}</p>
            </div>
          </div>
        )}
        <div className={styles.mobileCLIHeader}>
          <div className={styles.mobileCLIHeaderLeft}>
            <button
              className={styles.mobileMenuBtn}
              onClick={() => {
                const opening = !this.state.mobileMenuVisible;
                this.setState(prev => ({ mobileMenuVisible: !prev.mobileMenuVisible }));
                if (opening) this._refreshPluginPanels();
              }}
              aria-label={t('ui.mobileMenu')}
              aria-expanded={this.state.mobileMenuVisible}
              aria-haspopup="menu"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            {!mobileIsLocalLog ? (() => {
              // 移动端（含 iPad）：渲染与 PC 一致的上下文血条。contextPercent 已在 render 顶部计算。
              const contextPercent = mobileContextPercent;
              const ctxColor = contextSeverityColor(contextPercent);
              const ctxLabel = `${t('ui.liveMonitoring')}${this.state.projectName ? `: ${this.state.projectName}` : ''}`;
              // ctxLabel is also used in `title` (PC hover tooltip). Alias is
              // only rendered in the VISIBLE content via MobileCtxLabelText
              // (using useProjectAlias for cross-tab reactivity); the tooltip
              // can stay alias-less since mobile has no hover anyway.
              // 血条本体——iPad 与手机一致，作为按钮触发左侧抽屉（mobileCachePanelOverlay）。
              // mobileCachePanelVisible=true 时才 mount CachePopoverContent，维持 commit 0914cc5
              // 的"打开才解析 200 条"性能修复。
              const ctxTag = (
                <span
                  className={styles.mobileCtxTag}
                  style={{ borderColor: ctxColor, color: ctxColor, cursor: 'pointer' }}
                  title={ctxLabel}
                  role="button"
                  tabIndex={0}
                  aria-label={t('ui.openCachePanel')}
                  onClick={() => this.setState(prev => ({
                    ...this._closeAllMobileOverlays(),
                    mobileCachePanelVisible: !prev.mobileCachePanelVisible,
                  }), () => this._onCachePanelOpenChange(this.state.mobileCachePanelVisible))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      this.setState(prev => ({
                        ...this._closeAllMobileOverlays(),
                        mobileCachePanelVisible: !prev.mobileCachePanelVisible,
                      }), () => this._onCachePanelOpenChange(this.state.mobileCachePanelVisible));
                    }
                  }}
                >
                  <span className={styles.mobileCtxTagFill} style={{ width: `${contextPercent ?? 0}%`, backgroundColor: ctxColor }} />
                  <span className={styles.mobileCtxTagContent}>
                    <MobileCtxLabelText projectName={this.state.projectName} />
                  </span>
                </span>
              );
              return ctxTag;
            })() : (
              <>
                <Badge status="processing" color="green" />
                <span className={styles.mobileCLIStatusLabel}>{t('ui.historyLog', { file: this._localLogFile })}</span>
              </>
            )}
          </div>
          <div className={styles.mobileCLIHeaderRight}>
            {mobileIsLocalLog ? (
              <Button
                type="text"
                size="small"
                icon={<RollbackOutlined />}
                onClick={() => history.back()}
                className={styles.mobileNavBtn}
              >
                {t('ui.mobileGoBack')}
              </Button>
            ) : this.state.hasGit ? (
              <Button
                type="text"
                size="small"
                icon={<BranchesOutlined />}
                onClick={() => this.setState(prev => ({ ...this._closeAllMobileOverlays(), mobileGitDiffVisible: !prev.mobileGitDiffVisible }))}
                style={{ color: this.state.mobileGitDiffVisible ? 'var(--color-primary)' : 'var(--text-tertiary)', fontSize: 12 }}
              >
                {this.state.mobileGitDiffVisible ? t('ui.mobileGitDiffExit') : t('ui.mobileGitDiffBrowse')}
              </Button>
            ) : null}
            {!mobileIsLocalLog && (
              <Button
                type="text"
                size="small"
                icon={<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" /></svg>}
                onClick={() => this.setState(prev => ({ ...this._closeAllMobileOverlays(), mobileTerminalVisible: !prev.mobileTerminalVisible }))}
                style={{ color: this.state.mobileTerminalVisible ? 'var(--color-primary)' : 'var(--text-tertiary)', fontSize: 12 }}
              >
                {this.state.mobileTerminalVisible ? t('ui.mobileTerminalExit') : t('ui.mobileTerminalBrowse')}
              </Button>
            )}
          </div>
          {this.state.mobileMenuVisible && (
            <>
              <div className={styles.mobileMenuOverlay} onClick={() => this.setState({ mobileMenuVisible: false })} />
              <div className={styles.mobileMenuDropdown}>
                {/* 1. 项目文件夹 (mobile 独有, 置顶, 仅在非 local-log 模式可见) */}
                {!mobileIsLocalLog && (
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), mobileFileExplorerVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                  </svg>
                  {t('ui.projectFolder')}
                </button>
                )}
                {/* 2. 日志管理 — 对应 PC 「日志管理工具」 */}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), mobileLogMgmtVisible: true }); this.handleImportLocalLogs(); }}
                >
                  <FileTextOutlined aria-hidden="true" style={{ fontSize: 16, flexShrink: 0 }} />
                  {t('ui.logManagement')}
                </button>
                {/* /resume — global session switcher (mirrors the PC sidebar /resume flyout) */}
                {!mobileIsLocalLog && this.state.sdkMode && (
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), mobileResumeVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M12 7v5l4 2" />
                  </svg>
                  {t('ui.resume.navTitle')}
                </button>
                )}
                {!mobileIsLocalLog && (this.state.sdkMode || this.state.ptyMode) && (typeof window === 'undefined' || !window.tabBridge) && (
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), workspaceManagerVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="14" height="14" rx="2" />
                    <line x1="3" y1="9" x2="17" y2="9" />
                    <path d="M21 8v10a2 2 0 0 1-2 2H7" />
                  </svg>
                  {t('ui.workspaceManager.title')}
                </button>
                )}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => {
                    this.setState({ ...this._closeAllMobileOverlays(), mobilePromptVisible: true, viewMode: 'chat' });
                    void this.loadAllHistory();
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="12" y1="18" x2="12" y2="12" />
                    <line x1="12" y1="12" x2="9" y2="15" />
                    <line x1="12" y1="12" x2="15" y2="15" />
                  </svg>
                  {t('ui.userPrompt')}
                </button>
                {/* 3. 插件管理 */}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), pluginModalVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="2" width="6" height="6" rx="1" />
                    <rect x="2" y="9" width="6" height="6" rx="1" />
                    <rect x="16" y="9" width="6" height="6" rx="1" />
                    <rect x="9" y="16" width="6" height="6" rx="1" />
                  </svg>
                  {t('ui.pluginManagement')}
                </button>
                {/* 4.x remote plugin panels - dynamic items; desktopOnly panels are hidden on mobile */}
                {this.state.pluginPanels.filter(p => p.entryUrl && !p.desktopOnly).map(p => (
                  <button
                    key={`plugin-panel:${p.name}`}
                    className={styles.mobileMenuItem}
                    onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), activePluginPanel: p, pluginPanelAttempt: 0 }); }}
                  >
                    <PanelIcon name={p.icon} style={{ fontSize: 16 }} />
                    {panelTitle(p)}
                  </button>
                ))}
                {/* 4. CXV 进程管理 */}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), processModalVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 2v4" />
                    <path d="M12 18v4" />
                    <path d="m4.93 4.93 2.83 2.83" />
                    <path d="m16.24 16.24 2.83 2.83" />
                    <path d="M2 12h4" />
                    <path d="M18 12h4" />
                    <path d="m4.93 19.07 2.83-2.83" />
                    <path d="m16.24 7.76 2.83-2.83" />
                  </svg>
                  {t('ui.processManagement')}
                </button>
                {/* 5. 代理热切换 */}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), proxyModalVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="17 1 21 5 17 9" />
                    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                    <polyline points="7 23 3 19 7 15" />
                    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                  </svg>
                  {t('ui.proxySwitch')}
                </button>
                {/* 6-7 块前的 divider — 与 PC 「代理热切换」与「项目统计」之间分隔线一致 */}
                <div className={styles.mobileMenuDivider} />
                {/* 6. 数据统计 — 对应 PC 「项目统计」 */}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), mobileStatsVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="7" height="7" />
                    <rect x="14" y="3" width="7" height="7" />
                    <rect x="3" y="14" width="7" height="7" />
                    <rect x="14" y="14" width="7" height="7" />
                  </svg>
                  {t('ui.tokenStats')}
                </button>
                {/* 7. 偏好设置 — mobile 独有 drawer (mobileSettingsVisible),不引入 PC 的 viewMode 条件 */}
                <button
                  className={styles.mobileMenuItem}
                  onClick={() => { this.setState({ ...this._closeAllMobileOverlays(), mobileSettingsVisible: true }); }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                  {t('ui.settings')}
                </button>
              </div>
            </>
          )}
        </div>
        <div className={styles.mobileCLIBody} ref={this.mobileBodyRef}>
          <>
              {fileLoading && (
                <div className={styles.mobileLoadingOverlay}>
                  <div className={styles.mobileLoadingSpinner} />
                  <div className={styles.mobileLoadingLabel}>{t('ui.loadingChat')}{fileLoadingCount > 0 ? ` (${fileLoadingCount})` : ''}</div>
                </div>
              )}
                <div className={styles.mobileChatInner}>
                  {showHistoricalRequests ? (
                    <>
                      <Select
                        aria-label={t('ui.requestList')}
                        value={this.state.selectedIndex}
                        options={filteredRequests.map((request, index) => ({
                          value: index,
                          label: `${new Date(request.timestamp).toLocaleTimeString()} · ${request.method || ''} ${request.url}`,
                        }))}
                        onChange={this.handleSelectRequest}
                      />
                      <DetailPanel
                        request={selectedRequest}
                        requests={filteredRequests}
                        allRequests={this.state.requests}
                        selectedIndex={this.state.selectedIndex}
                        currentTab={this.state.currentTab}
                        onTabChange={currentTab => this.setState({ currentTab })}
                        expandDiff={prefs.expandDiff}
                        archiveFile={this._isLocalLog && this._v2Archive ? this._localLogFile : null}
                        hydrateRequest={this._v2Archive ? this.hydrateV2Request : null}
                      />
                    </>
                  ) : <ChatView
                    {...this._settingsProps()}
                    requests={filteredRequests}
                    mainAgentSessions={displaySessions}
                    sessionUpperBoundTs={sessionUpperBoundTs}
                    streamingLatest={this.state.streamingLatest}
                    userProfile={this.props.userProfile}
                    collapseToolResults={prefs.collapseToolResults}
                    expandThinking={prefs.expandThinking}
                    showFullToolContent={prefs.showFullToolContent} minimalChat={prefs.minimalChat}
                    onlyCurrentSession={mobileIsLocalLog ? false : prefs.onlyCurrentSession}
                    isLocalLog={mobileIsLocalLog}
                    showThinkingSummaries={prefs.showThinkingSummaries}
                    onViewRequest={null}
                    scrollToTimestamp={null}
                    onScrollTsDone={() => {}}
                    cliMode={this.state.cliMode}
                    sdkMode={this.state.sdkMode}
                    ptyQueueAvailable={!mobileIsLocalLog && this.state.ptyQueueAvailable}
                    sdkResumeId={this.state.sdkResumeId}
                    sdkModel={this.state.sdkModel} sdkReasoningEffort={this.state.sdkReasoningEffort} sdkServiceTier={this.state.sdkServiceTier}
                    proxyProfiles={this.state.proxyProfiles}
                    activeProxyId={this.state.activeProxyId} proxyRoles={this.state.proxyRoles} proxyOfficialDefault={this.state.proxyOfficialDefault} proxyRoleRouting={this.state.proxyRoleRouting}
                    defaultConfig={this.state.defaultConfig}
                    proxyProfilesLoadError={this.state.proxyProfilesLoadError}
                    onProxyProfileChange={this.handleProxyProfileChange}
                    terminalVisible={this.state.mobileTerminalVisible}
                    mobileChatVisible={true}
                    fileLoading={this.state.fileLoading}
                    isStreaming={this.state.isStreaming}
                    shards={this.state.shards} shardPrependCount={this.state.shardPrependCount} hasMoreHistory={this.state.hasMoreHistory}
                    loadingMore={this.state.loadingMore}
                    onLoadMoreHistory={this.loadMoreHistory}
                    mobilePromptNavigation={this.state.mobilePromptVisible ? {
                      host: this.mobileBodyRef.current,
                      onClose: () => this.setState({ mobilePromptVisible: false }),
                    } : null}
                    loadingSessionId={this.state.loadingSessionId}
                    onLoadSession={(sid) => this.loadSession(sid)}
                    onPendingPermission={this.handlePendingPermission}
                    onPendingPlanApproval={this.handlePendingPlanApproval}
                    onPendingAsk={this.handleApprovalAsk}
                    onPendingPtyPlan={this.handleApprovalPtyPlan}
                    approvalsReviewer={this.state.approvalsReviewer}
                    onApprovalsReviewerChange={this.handleApprovalsReviewerChange}
                    onApprovalsReviewerSynced={this.handleApprovalsReviewerSynced}
                    planAutoApproveSeconds={this.state.approvalPrefs?.planAutoApproveSeconds}
                    onPlanAutoApproveChange={this.handlePlanAutoApproveChange} askAutoAnswerMinutes={this.state.approvalPrefs?.askAutoAnswerMinutes} onAskAutoAnswerChange={this.handleAskAutoAnswerChange}
                    ownTabId={this.state.ownTabId}
                    projectName={this.state.projectName}
                    suppressInlineApprovalPanels={true}
                    pendingUploadPaths={this.state.pendingUploadPaths}
                    onUploadPathsConsumed={this.handleUploadPathsConsumed}
                    uploadingDrop={this.state.uploadingDrop}
                    onMobileOpenFile={this._handleMobileOpenFile}
                    onClearContextOptimistic={this.handleClearContextOptimistic}
                    onLaunchWorkspace={this.handleWorkspaceLaunch} onUserMessageSent={this.handleUserMessageSent}
                  />}
                </div>
          </>
          {!mobileIsLocalLog && (
            <div className={`${styles.mobileChatOverlay} ${this.state.mobileTerminalVisible ? styles.mobileChatOverlayVisible : ''}`}>
              <TerminalPanel
                key={this.state.sdkMode ? 'sdk-scratch' : 'pty'}
                scratchOnly={this.state.sdkMode}
                scratchOpen={this.state.mobileTerminalVisible}
                {...this._settingsProps()}
                modelName={mobileModelName}
                onFilePath={this._handleTerminalFilePath}
                pendingImages={this.state.terminalPendingImages}
                onRemovePendingImage={this._handleRemoveTerminalImage}
                onClearPendingImages={this._handleClearTerminalImages}
                onClearContextOptimistic={this.handleClearContextOptimistic}
                approvalsReviewer={this.state.approvalsReviewer}
                onApprovalsReviewerChange={this.handleApprovalsReviewerChange}
                planAutoApproveSeconds={this.state.approvalPrefs?.planAutoApproveSeconds}
                onPlanAutoApproveChange={this.handlePlanAutoApproveChange} askAutoAnswerMinutes={this.state.approvalPrefs?.askAutoAnswerMinutes} onAskAutoAnswerChange={this.handleAskAutoAnswerChange}
              />
            </div>
          )}
          <div className={`${styles.mobileGitDiffOverlay} ${this.state.mobileGitDiffVisible ? styles.mobileGitDiffOverlayVisible : ''}`}>
            <div className={styles.mobileGitDiffInner}>
              <MobileGitDiff visible={this.state.mobileGitDiffVisible} onClose={() => this.setState({ mobileGitDiffVisible: false })} />
            </div>
          </div>
          {/* 移动端（含 iPad）血条点击 → 从左侧划出的上下文管理抽屉。
              内层 zoom 0.6 在 :global(html.pad-mode) 下被覆写为 1（见 App.module.css）。
              visible 时才 mount CachePopoverContent 以保留懒加载语义；关闭按钮放标题行右侧。 */}
          <div className={`${styles.mobileCachePanelOverlay} ${this.state.mobileCachePanelVisible ? styles.mobileCachePanelOverlayVisible : ''}`}>
            <div className={styles.mobileCachePanelInner}>
              <div className={styles.mobileCachePanelHeader}>
                <span className={styles.mobileCachePanelTitle}>{t('ui.contextManagement')}</span>
                <button
                  className={styles.mobileCachePanelClose}
                  onClick={() => this.setState({ mobileCachePanelVisible: false }, () => this._onCachePanelOpenChange(false))}
                  aria-label={t('ui.closeCachePanel')}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              <div className={styles.mobileCachePanelBody}>
                {this.state.mobileCachePanelVisible && (
                  <CachePopoverContent
                    inDrawer
                    requests={filteredRequests}
                    toolRequests={this.state.requests}
                    contextCompactionRequests={this.state.requests}
                    contextCompactionAnchorEpoch={mobileDisplayAnchor?.sessionId || null}
                    contextPercent={mobileContextPercent}
                    contextTokens={mobileContextTokens}
                    fsSkills={this.state._fsSkills}
                    onSkillImported={this.reloadFsSkills}
                    onOpenSkillsModal={this.handleOpenSkillsModal}
                    memory={this.state._memory}
                    memoryRefreshing={this.state._memoryRefreshing}
                    codexMd={this.state._codexMd}
                    onOpenMemoryDetail={this.loadMemoryDetail}
                    onOpenCodexMd={this.loadCodexMdDetail}
                    onRefreshMemory={this.handleRefreshMemory}
                    contextCompactionSuppressed={this.state.contextBarLocked}
                    contextCompactionExcludedEpoch={mobileIsLocalLog ? null : this._contextCompactionExcludedEpoch}
                  />
                )}
              </div>
            </div>
          </div>
          <MemoryDetailModal
            detail={this.state._memoryDetail}
            onClose={() => this.setState({ _memoryDetail: null })}
            onOpenMemoryDetail={this.loadMemoryDetail}
          />
          <MemoryDetailModal
            detail={this.state._codexMdDetail}
            onClose={() => this.setState({ _codexMdDetail: null })}
            onOpenFolder={this.openCodexMdFolder}
            linkMode="passthrough"
          />
          {this.state._targetBrowser && (
            <FileBrowserModal open target={this.state._targetBrowser.target}
              rootLabel={this.state._targetBrowser.label} project={this.state.projectName}
              instance={this.state._targetBrowser.instance} zIndex={1120} onClose={this.closeTargetBrowser} />
          )}
          <SkillsManagerModal
            open={this.state._skillsModal?.open || false}
            loading={this.state._skillsModal?.loading || false}
            error={this.state._skillsModal?.error || null}
            skills={this.state._skillsModal?.skills || []}
            toggling={this.state._skillsModal?.toggling}
            onToggle={(s) => this.handleToggleSkill(s)}
            onDelete={(s) => this.handleDeleteSkill(s)}
            onOpenFolder={this.openSkillFolder}
            onClose={() => this.setState(prev => ({ _skillsModal: { ...prev._skillsModal, open: false } }))}
          />
          <ProjectPrefsManagerModal
            open={this.state.projectPrefsModalOpen}
            onClose={() => this.setState({ projectPrefsModalOpen: false })}
            onChanged={this.refreshAllPrefs}
          />
          {/* PC 端对齐的 3 个 modal —— 与 AppHeader 共用同款 self-contained 组件。
              proxyProfiles / activeProxyId / defaultConfig / handleProxyProfileChange 由 AppBase 持有,
              Mobile 继承直接读到。 */}
          <PluginModal
            open={this.state.pluginModalVisible}
            onClose={this._handlePluginModalClose}
          />
          <PluginPanelModal
            panel={this.state.activePluginPanel}
            open={!!this.state.activePluginPanel}
            onClose={this._handlePluginPanelClose}
            attempt={this.state.pluginPanelAttempt}
            onRetry={() => this.setState(s => ({ pluginPanelAttempt: s.pluginPanelAttempt + 1 }))}
            theme={this.state.themeColor}
            lang={getLang()}
            project={this.state.projectName || null}
            instance={new URLSearchParams(window.location.search).get('instance')}
          />
          <ProcessModal
            open={this.state.processModalVisible}
            onClose={() => this.setState({ processModalVisible: false })}
          />
          <ProxyModal
            open={this.state.proxyModalVisible}
            onClose={() => this.setState({ proxyModalVisible: false })}
            proxyProfiles={this.state.proxyProfiles}
            activeProxyId={this.state.activeProxyId} proxyRoles={this.state.proxyRoles} proxyOfficialDefault={this.state.proxyOfficialDefault} proxyRoleRouting={this.state.proxyRoleRouting}
            proxyProfilesLoadError={this.state.proxyProfilesLoadError}
            defaultConfig={this.state.defaultConfig}
            onProxyProfileChange={this.handleProxyProfileChange}
          />
          <div className={`${styles.mobileFileExplorerOverlay} ${this.state.mobileFileExplorerVisible ? styles.mobileFileExplorerOverlayVisible : ''}`}>
            <div className={styles.mobileFileExplorerInner}>
              <MobileFileExplorer visible={this.state.mobileFileExplorerVisible} onClose={() => this.setState({ mobileFileExplorerVisible: false, mobileFileExplorerTarget: null })} targetFile={this.state.mobileFileExplorerTarget} projectName={this.state.projectName} />
            </div>
          </div>
          <div className={`${styles.mobileStatsOverlay} ${this.state.mobileStatsVisible ? styles.mobileStatsOverlayVisible : ''}`}>
            <div className={styles.mobileStatsInner}>
              <MobileStats
                requests={filteredRequests}
                visible={this.state.mobileStatsVisible}
                onClose={() => this.setState({ mobileStatsVisible: false })}
              />
            </div>
          </div>
          <div className={`${styles.mobileLogMgmtOverlay} ${this.state.mobileLogMgmtVisible ? styles.mobileLogMgmtOverlayVisible : ''}`}>
            <div className={styles.mobileLogMgmtHeader}>
              <span className={styles.mobileLogMgmtTitle}><OpenFolderIcon apiEndpoint={apiUrl('/api/open-log-dir')} title={t('ui.openLogDir')} size={14} />{t('ui.importLocalLogs')}</span>
              <button className={styles.mobileLogMgmtClose} onClick={() => this.setState({ mobileLogMgmtVisible: false, selectedLogs: new Set() })}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <div className={styles.mobileLogMgmtActions}>
              <Select
                size="small"
                aria-label={t('ui.projectAlias.projectLabel')}
                value={this.state.logViewProject || this.state.currentProject || undefined}
                options={this.state.allLogProjects.map(project => ({ value: project, label: project }))}
                onChange={this.handleLogProjectChange}
                style={{ flex: 1, minWidth: 0 }}
              />
              <Button
                size="small"
                icon={<DeleteOutlined />}
                disabled={this.state.selectedLogs.size === 0}
                onClick={this.handleDeleteLogs}
                style={this.state.selectedLogs.size === 0 ? { color: 'var(--text-muted)', borderColor: 'var(--border-light)' } : { color: 'var(--color-error-light)', borderColor: 'var(--color-error-light)' }}
              >
                {t('ui.deleteLogs')}
              </Button>
            </div>
            <div className={styles.mobileLogMgmtBody}>
              {this.state.localLogsLoading ? (
                <div className={styles.spinCenter}><Spin /></div>
              ) : (() => {
                const currentLogs = this.state.localLogs;
                if (!currentLogs || currentLogs.length === 0) {
                  return (
                    <div className={styles.emptyCenter}>
                      {t('ui.noLogs')}
                    </div>
                  );
                }
                return (
                  <div className={styles.logListContainer}>
                    {this.renderLogTable(currentLogs, true)}
                  </div>
                );
              })()}
            </div>
          </div>
          <div className={`${styles.mobileSettingsOverlay} ${this.state.mobileSettingsVisible ? styles.mobileSettingsOverlayVisible : ''}`}>
            <div className={styles.mobileLogMgmtHeader}>
              <span className={styles.mobileLogMgmtTitle}>{t('ui.settings')}</span>
              <button className={styles.mobileLogMgmtClose} onClick={() => this.setState({ mobileSettingsVisible: false })}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <div className={styles.mobileSettingsBody}>
              <div className={styles.mobileSettingsGroup}>
                <div className={styles.mobileSettingsSectionTitle}>{t('ui.chatDisplay')}</div>
                <div className={styles.mobileSettingsRow}>
                  <span className={styles.mobileSettingsLabel}>
                    {t('ui.permission.reviewer.setting')}
                    <Tooltip title={t('ui.permission.reviewer.help')} trigger="click">
                      <QuestionCircleOutlined className={styles.mobileSettingsHelpIcon} />
                    </Tooltip>
                  </span>
                  <Select
                    size="small"
                    value={this.state.approvalsReviewer}
                    onChange={this.handleApprovalsReviewerChange}
                    options={approvalReviewerSelectOptions(t)}
                    style={{ width: 150 }}
                  />
                </div>
                {this.state.approvalPrefs && (
                  <div className={styles.mobileSettingsRow}>
                    <span className={styles.mobileSettingsLabel}>
                      {t('ui.approval.settings.planAutoApprove')}
                      <Tooltip title={t('ui.approval.settings.planAutoApproveHelp')} trigger="click">
                        <QuestionCircleOutlined className={styles.mobileSettingsHelpIcon} />
                      </Tooltip>
                    </span>
                    <Select
                      size="small"
                      value={this.state.approvalPrefs.planAutoApproveSeconds || 0}
                      onChange={(value) => this.handleApprovalPrefsChange({ planAutoApproveSeconds: value })}
                      options={autoApproveSelectOptions(PLAN_AUTO_APPROVE_OPTIONS, t)}
                      style={{ width: 100 }}
                    />
                  </div>
                )}
                {this.state.approvalPrefs && (
                  <div className={styles.mobileSettingsRow}>
                    <span className={styles.mobileSettingsLabel}>
                      {t('ui.askAutoAnswer.setting')}
                      <Tooltip title={t('ui.askAutoAnswer.help')} trigger="click" overlayInnerStyle={{ whiteSpace: 'pre-line' }}>
                        <QuestionCircleOutlined className={styles.mobileSettingsHelpIcon} />
                      </Tooltip>
                    </span>
                    <Select
                      size="small"
                      value={askAutoAnswerUiValue(this.state.approvalPrefs.askAutoAnswerMinutes)}
                      onChange={(value) => this.handleApprovalPrefsChange({ askAutoAnswerMinutes: askAutoAnswerPrefValue(value) })}
                      options={askAutoAnswerSelectOptions(t)}
                      style={{ width: 100 }}
                    />
                  </div>
                )}
                {isPad && this.state.approvalPrefs && (
                  <>
                    <div className={styles.mobileSettingsRow}>
                      <span className={styles.mobileSettingsLabel}>{t('ui.approval.settings.modalEnabled')}</span>
                      <Switch
                        checked={this.state.approvalPrefs.modalEnabled !== false}
                        onChange={(checked) => this.handleApprovalPrefsChange({ modalEnabled: checked })}
                      />
                    </div>
                    {/* notifyOnlyWhenHidden 依赖 electron main 进程的 OS Notification + 窗口聚焦判断,
                        纯 web 模式下 main.js 路径不存在,开关无效果 → 仅 electron 启动模式显示。 */}
                    {typeof window !== 'undefined' && window.tabBridge && (
                      <div className={styles.mobileSettingsRow}>
                        <span className={styles.mobileSettingsLabel}>{t('ui.approval.settings.notifyOnlyWhenHidden')}</span>
                        <Switch
                          checked={this.state.approvalPrefs.notifyOnlyWhenHidden !== false}
                          onChange={(checked) => this.handleApprovalPrefsChange({ notifyOnlyWhenHidden: checked })}
                        />
                      </div>
                    )}
                  </>
                )}
                {/* 「审批提示音」合并开关 — 暴露给 phone + iPad（phone 也需要 plan/ask/turnEnd 音频提示）。
                    OFF 时下方 VoicePackSettings 整组隐藏。 */}
                {this.state.approvalPrefs && (
                  <div className={styles.mobileSettingsRow}>
                    <span className={styles.mobileSettingsLabel}>{t('ui.approval.settings.soundEnabled')}</span>
                    <Switch
                      checked={!!this.state.approvalPrefs.soundEnabled}
                      onChange={(checked) => this.handleApprovalSoundToggle(checked)}
                    />
                  </div>
                )}
                {this.state.approvalPrefs && this.state.approvalPrefs.soundEnabled && (
                  <VoicePackSettings
                    prefs={this.state.approvalPrefs.voicePack}
                    onChange={this.handleVoicePackChange}
                    embedded
                  />
                )}
                <div className={styles.mobileSettingsRow}>
                  <span className={styles.mobileSettingsLabel}>{t('ui.expandThinking')}</span>
                  <Switch
                    checked={prefs.expandThinking}
                    onChange={this.handleExpandThinkingChange}
                  />
                </div>
                <div className={styles.mobileSettingsRow}>
                  <span className={styles.mobileSettingsLabel}>{t('ui.showFullToolContent')}</span>
                  <Switch
                    checked={prefs.showFullToolContent}
                    onChange={this.handleShowFullToolContentChange}
                  />
                </div>
                {prefs.showFullToolContent && (
                  <div className={styles.mobileSettingsRow}>
                    <span className={styles.mobileSettingsLabel}>{t('ui.collapseToolResults')}</span>
                    <Switch
                      checked={prefs.collapseToolResults}
                      onChange={this.handleCollapseToolResultsChange}
                    />
                  </div>
                )}
                {!prefs.showFullToolContent && (
                  <div className={styles.mobileSettingsRow}>
                    <span className={styles.mobileSettingsLabel}>{t('ui.minimalChat')}</span>
                    <Switch
                      checked={prefs.minimalChat !== false}
                      onChange={this.handleMinimalChatChange}
                    />
                  </div>
                )}
                {/* logfile 只读模式强制全量展示所有 session，隐藏该开关 */}
                {!mobileIsLocalLog && (
                  <div className={styles.mobileSettingsRow}>
                    <span className={styles.mobileSettingsLabel}>
                      {t('ui.onlyCurrentSession')}
                      <Tooltip title={t('ui.onlyCurrentSession.help')} trigger="click">
                        <QuestionCircleOutlined className={styles.mobileSettingsHelpIcon} />
                      </Tooltip>
                    </span>
                    <Switch
                      checked={prefs.onlyCurrentSession}
                      onChange={this.handleOnlyCurrentSessionChange}
                    />
                  </div>
                )}
              </div>
              <div className={styles.mobileSettingsGroup}>
                <div className={styles.mobileSettingsSectionTitle}>{t('ui.themeStyle')}</div>
                <div className={styles.mobileSettingsRow}>
                  <span className={styles.mobileSettingsLabel}>{t('ui.themeColor')}</span>
                  <Select
                    size="small"
                    value={this.state.themeColor || 'light'}
                    onChange={this.handleThemeColorChange}
                    options={[
                      { label: t('ui.themeColor.dark'), value: 'dark' },
                      { label: t('ui.themeColor.light'), value: 'light' },
                    ]}
                    style={{ width: 140 }}
                  />
                </div>
                <div className={styles.mobileSettingsRow}>
                  <span className={styles.mobileSettingsLabel}>{t('ui.languageSettings')}</span>
                  <Select
                    size="small"
                    value={getLang()}
                    onChange={(value) => {
                      setLang(value);
                      this.handleLangChange();
                    }}
                    options={LANG_OPTIONS.map(o => ({ label: o.label, value: o.value }))}
                    style={{ width: 140 }}
                  />
                </div>
              </div>
              {/* 项目独立配置：非本机(LAN)+有真实项目 → 开关；本机+有其他项目独立配置 → 管理入口（详见 AppHeader 抽屉同款逻辑） */}
              {(() => {
                const pp = (this.context && this.context.preferences) || {};
                const showToggle = !this._isLocalLog && !!pp._projectName && pp._isLocal === false;
                const forkKeys = Array.isArray(pp._projectPrefsKeys) ? pp._projectPrefsKeys : [];
                const showManage = pp._isLocal === true && forkKeys.length > 0;
                if (!showToggle && !showManage) return null;
                return (
                  <div className={styles.mobileSettingsGroup}>
                    <div className={styles.mobileSettingsSectionTitle}>{t('ui.projectScopedPrefs.group')}</div>
                    {showToggle && (
                      <div className={styles.mobileSettingsRow}>
                        <span className={styles.mobileSettingsLabel}>
                          {t('ui.projectScopedPrefs')}
                          <Tooltip title={t('ui.projectScopedPrefs.help')}>
                            <QuestionCircleOutlined className={styles.mobileSettingsHelpIcon} />
                          </Tooltip>
                        </span>
                        <Switch
                          aria-label={t('ui.projectScopedPrefs')}
                          checked={!!pp._projectScoped}
                          onChange={(checked) => this.handleToggleProjectScoped(checked)}
                        />
                      </div>
                    )}
                    {showManage && (
                      <div className={styles.mobileSettingsRow}>
                        <span className={styles.mobileSettingsLabel}>{t('ui.projectPrefsManage')}</span>
                        <Button size="small" onClick={() => this.setState({ projectPrefsModalOpen: true })}>
                          {t('ui.projectPrefsManage.open', { count: forkKeys.length })}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
        {/* 全局权限审批浮层 — 在 mobileCLIBody 之外渲染，避免 transform 影响 position: fixed */}
        {this.state.globalPermission && (
          <ToolApprovalPanel
            toolName={this.state.globalPermission.permission.toolName}
            toolInput={this.state.globalPermission.permission.input}
            requestId={this.state.globalPermission.permission.id}
            onAllow={this.state.globalPermission.handlers.allow}
            onAllowSession={this.state.globalPermission.handlers.allowSession}
            onDeny={this.state.globalPermission.handlers.deny}
            visible={true}
            global={true}
          />
        )}
        {this.state.globalPlanApproval && (
          <ToolApprovalPanel
            toolName={CODEX_PLAN_TOOL_NAME}
            toolInput={this.state.globalPlanApproval.plan.input}
            requestId={this.state.globalPlanApproval.plan.id}
            onAllow={this.state.globalPlanApproval.handlers.approve}
            onDeny={(id) => this.state.globalPlanApproval.handlers.reject(id, '')}
            visible={true}
            global={true}
          />
        )}
        <Modal title={t('ui.resume.recentSessions')} open={this.state.mobileResumeVisible}
          onCancel={this.closeMobileResume} footer={null} destroyOnHidden>
          <ResumeSessionsList active={this.state.mobileResumeVisible}
            project={this.state.projectName} instanceKey={new URLSearchParams(window.location.search).get('instance')}
            isStreaming={this.state.isStreaming}
            onResumeSession={row => { this.closeMobileResume(); this.handleResumeSession(row); }} />
        </Modal>
        {this.renderNewProjectModal()}
        {this.state.workspaceManagerVisible && !mobileIsLocalLog && (
          <WorkspaceManagerModal
            onWorkspaceTabsChange={this.props.onWorkspaceTabsChange}
            onClose={() => this.setState({ workspaceManagerVisible: false })}
            onOpenNewProject={() => this.setState({ workspaceManagerVisible: false, newProjectOpen: true })}
          />
        )}
      </div>
      </ConfigProvider>
      </ApprovalModal>
      </TerminalWsProvider>
    );
  }
}

export default Mobile;
