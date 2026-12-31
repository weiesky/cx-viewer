import React from 'react';
import { ConfigProvider, Layout, theme, Modal, Button, Spin, Alert, message, Tooltip, Select } from 'antd';
import { UploadOutlined, DeleteOutlined } from '@ant-design/icons';
import AppBase, { styles } from './AppBase';
import { isMobile, isElectron, setViewMode } from './env';
import AppHeader from './components/dashboard/AppHeader';
import RequestList from './components/dashboard/RequestList';
import DetailPanel from './components/dashboard/DetailPanel';
import ChatView from './components/chat/ChatView';
import { AgentLoopButton } from './components/agentloop/AgentLoopButton';
import ApprovalModal from './components/approval/ApprovalModal';
import { TerminalWsProvider } from './components/terminal/TerminalWsContext';
import PanelResizer from './components/common/PanelResizer';
import OpenFolderIcon from './components/common/OpenFolderIcon';
import CountryFlag from './components/common/CountryFlag';
import UsageWindowPill from './components/dashboard/UsageWindowPill';
import SdkPlanUsagePill from './components/dashboard/SdkPlanUsagePill';
import { getPlanUsageSourceKey, shouldDisplayPlanUsage, transitionPlanUsage } from './utils/planUsageDisplay';
import { t } from './i18n';
import { filterRelevantRequests, visibleRequests, findPrevMainAgentTimestamp } from './utils/helpers';
import { isMainAgent } from "@cxv/core/contentFilter";
import { classifyRequest } from "@cxv/core/requestType";
import { apiUrl } from './utils/apiUrl';
import UpdateModal from './components/update/UpdateModal';
import RestartOverlay from './components/update/RestartOverlay';
import { restartPollDecision } from './utils/updateProgress';
import { sdkWorkspacePageUrl } from './utils/sdkWorkspaceNavigation';
import { reportSwallowed } from './utils/errorReport';
import { BLUR_MASK_STYLE } from './utils/modalMask';
import { getLatestSessionByActivity } from './utils/sessionManager';
import { uploadLogArchive } from './utils/logArchiveUpload';
import { readSdkScratchOpen, saveSdkScratchOpen } from './utils/sdkScratchOpen';

const AgentLoopModal = React.lazy(() => import('./components/agentloop/AgentLoopModal'));

class App extends AppBase {
  openAgentLoop = () => {
    this.setState({ agentLoopOpen: true });
    void this.loadAllHistory();
  };
  constructor(props) {
    super(props);
    // Desktop-only state
    Object.assign(this.state, {
      leftPanelWidth: 380,
      terminalVisible: true,
      sdkScratchOpen: readSdkScratchOpen(),
      currentTab: 'context',
      contextBarSlot: null, // DOM slot registered by TerminalPanel toolbar / ChatInputBar bottom button area; AppHeader renders the usage pill bar there via createPortal
      planUsage: null, // Plan usage snapshot from the latest response headers (live or imported history).
      installMethod: null,
      updateJob: { status: 'idle', error: null },
      restarting: false,
      restartError: null,
      restartOverlaySlow: false,
    });
    this.appHeaderRef = React.createRef();
    this._getTokenStatsContent = (closeParent) => this.appHeaderRef.current?.renderTokenStats?.(closeParent) ?? null;
  }

  handleToggleTerminal = () => {
    if (this.state.sdkMode) {
      const open = !this.state.sdkScratchOpen;
      saveSdkScratchOpen(open);
      this.setState({ sdkScratchOpen: open });
    } else {
      this.setState(prev => ({ terminalVisible: !prev.terminalVisible }));
    }
  };

  // Child components (TerminalPanel / ChatInputBar) register the usage-bar slot DOM via ref callback;
  // when terminalVisible toggles, old slot unregisters (ref(null)) → new slot registers (ref(el)),
  // and AppHeader responds to the prop change by relocating the portal.
  // Guards: 1) skip disconnected DOM nodes (defense against transient race); 2) skip setState when reference is unchanged (avoid render loop).
  setContextBarSlot = (el) => {
    if (el && !el.isConnected) return;
    if (el === this.state.contextBarSlot) return;
    this.setState({ contextBarSlot: el });
  };

  // The server owns the release metadata and update job; the client only triggers actions.
  openUpdateModal = async () => {
    this.setState({ updateModalVisible: true, installMethod: null, restartError: null });
    try {
      const [infoRes, jobRes] = await Promise.all([fetch(apiUrl('/api/version-info')), fetch(apiUrl('/api/update/status'))]);
      const info = await infoRes.json();
      this.setState({ installMethod: info.installMethod || 'npm', updateProcessId: info.processId, canRestart: info.canRestart === true });
      if (jobRes.ok) this._applyUpdateJob(await jobRes.json());
    } catch (err) { reportSwallowed('update.open', err); this.setState({ updateJob: { status: 'error', error: err.message } }); }
  };

  _applyUpdateJob = (data) => {
    if (!data?.status) return;
    this.setState(previous => {
      if (data.updatedAt && previous.updateJob?.updatedAt && data.updatedAt < previous.updateJob.updatedAt) return null;
      const patch = { updateJob: data };
      if (data.status === 'latest' || data.status === 'available') patch.updateInfo = data.status === 'latest' ? null : { type: 'major', version: data.version };
      return patch;
    });
  };

  checkUpdate = async () => {
    this.setState({ updateJob: { ...this.state.updateJob, status: 'checking', error: null } });
    try {
      const res = await fetch(apiUrl('/api/update/check'), { method: 'POST' });
      const data = await res.json();
      this._applyUpdateJob(res.ok ? data : { status: 'error', error: data.error || `HTTP ${res.status}`, errorCode: data.errorCode || data.code });
    } catch (err) { this.setState({ updateJob: { status: 'error', error: err.message } }); }
  };

  startUpdate = async ({ force = false } = {}) => {
    this.setState({ updateJob: { ...this.state.updateJob, status: this.state.updateJob.version ? 'downloading' : 'checking', error: null, errorCode: null } });
    try {
      const res = await fetch(apiUrl('/api/update/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      this._applyUpdateJob(res.ok ? data : { status: 'error', error: data.error || `HTTP ${res.status}`, errorCode: data.errorCode || data.code });
    } catch (err) { this.setState({ updateJob: { status: 'error', error: err.message } }); }
  };

  restartForUpdate = async () => {
    const { updateProcessId, updateJob: { version: targetVersion } } = this.state;
    const instance = new URLSearchParams(window.location.search).get('instance');
    const readWorkspaces = async () => {
      try {
        const response = await fetch(apiUrl('/api/workspaces'), { cache: 'no-store', signal: AbortSignal.timeout(3000) });
        const data = response.ok ? await response.json() : null;
        return Array.isArray(data?.sessions) ? data.sessions : null;
      } catch { return null; }
    };
    this.setState({ restarting: true, restartError: null, restartOverlaySlow: false });
    try {
      const cwd = instance ? (await readWorkspaces())?.find(session => session.instanceKey === instance)?.cwd : null;
      if (this._unmounted) return;
      const res = await fetch(apiUrl('/api/update/restart'), { method: 'POST' });
      if (this._unmounted) return;
      if (!res.ok) {
        const data = await res.json();
        this.setState({ restarting: false, restartError: data.error || t('ui.update.restartFailed') });
        return;
      }
      const startedAt = Date.now();
      const deadline = startedAt + 16 * 60 * 1000;
      const slowDeadline = startedAt + 2 * 60 * 1000;
      while (Date.now() < deadline) {
        if (!this.state.restartOverlaySlow && Date.now() >= slowDeadline) this.setState({ restartOverlaySlow: true });
        await new Promise(resolve => setTimeout(resolve, 500));
        if (this._unmounted) return;
        try {
          const info = await fetch(apiUrl('/api/version-info'), { cache: 'no-store', signal: AbortSignal.timeout(3000) }).then(r => r.ok ? r.json() : null);
          if (this._unmounted) return;
          const decision = restartPollDecision({ info, previousProcessId: updateProcessId, targetVersion });
          if (decision === 'reload' || (decision === 'restored' && instance)) {
            if (!instance) { window.location.reload(); return; }
            const sessions = cwd ? await readWorkspaces() : [];
            if (this._unmounted) return;
            if (!sessions) continue;
            const matches = sessions.filter(session => session.cwd === cwd);
            const nextInstance = matches.length === 1 ? matches[0].instanceKey : null;
            const target = sdkWorkspacePageUrl(window.location.href, nextInstance, { preserveLogfile: this._isLocalLog });
            if (decision === 'restored') window.history.replaceState({ cxvUpdateRestored: true }, '', target);
            else if (target !== window.location.href) window.history.replaceState(null, '', target);
            window.location.reload();
            return;
          }
          if (decision === 'restored') {
            try {
              const stateRes = await fetch(apiUrl('/api/update/status'), { signal: AbortSignal.timeout(3000) });
              if (stateRes.ok) this._applyUpdateJob(await stateRes.json());
            } catch { /* The fallback process may still be starting. */ }
            this.setState({ restarting: false, restartError: t('ui.update.restartFailed') });
            return;
          }
        } catch { /* Expected while the old process is shutting down. */ }
      }
      throw new Error(t('ui.update.restartTimeout'));
    } catch (err) {
      if (!this._unmounted) this.setState({ restarting: false, restartError: err.message });
    }
  };

  // 套餐用量来自 response.headers。V2 使用 usage-only header 摘要，legacy
  // requests 使用捕获的响应头；数据源切换时隔离旧快照，避免额度串到另一个项目/日志。
  componentDidUpdate(prevProps, prevState) {
    if (super.componentDidUpdate) super.componentDidUpdate(prevProps, prevState);
    const reqs = this.state.requests;
    const sourceKey = getPlanUsageSourceKey({
      isLocalLog: this._isLocalLog,
      localLogFile: this._localLogFile,
      projectName: this.state.projectName,
    });
    const requestsChanged = !prevState || prevState.requests !== reqs;
    const next = transitionPlanUsage({
      sourceKey: this._planUsageSourceKey,
      signature: this._planUsageSig,
      planUsage: this.state.planUsage,
    }, { sourceKey, requestsChanged, requests: reqs });
    this._planUsageSourceKey = next.sourceKey;
    this._planUsageSig = next.signature;
    if (next.shouldSetState) this.setState({ planUsage: next.planUsage });
  }

  componentDidMount() {
    super.componentDidMount();
    if (window.history.state?.cxvUpdateRestored) {
      const historyState = { ...window.history.state };
      delete historyState.cxvUpdateRestored;
      window.history.replaceState(historyState, '');
      if (new URLSearchParams(window.location.search).get('workspaces') === '1') message.warning(t('ui.update.restartFailed'));
      else void this.openUpdateModal().then(() => {
        if (!this._unmounted) this.setState({ restartError: t('ui.update.restartFailed') });
      });
    }
    // Electron：模式切换只跟随右上角开关（device mode 状态），不随窗口宽度变化；挂载时按当前状态对齐。
    // 浏览器：窗口 < 600px 时弹框提示切换到侧边栏(pad)模式。
    const inElectronTab = typeof window !== 'undefined' && !!window.tabBridge;
    if (inElectronTab) {
      this._onDeviceMode = (on) => {
        const target = on ? 'pad' : 'pc';
        if (localStorage.getItem('cxv_viewMode') !== target) setViewMode(target);
      };
      this._disposeDeviceMode = window.tabBridge.onDeviceModeChange?.(this._onDeviceMode);
      window.tabBridge.requestDeviceMode?.();
      return;
    }
    this._mqlNarrow = window.matchMedia('(max-width: 600px)');
    this._modeSwitchDialog = null;
    this._onNarrowChange = (e) => {
      if (e.matches) {
        this._modeSwitchDialog = Modal.confirm({
          title: t('ui.modeSwitchTitle'),
          content: t('ui.modeSwitchToSidebar'),
          okText: t('ui.ok'),
          onOk: () => { this._modeSwitchDialog = null; setViewMode('pad'); },
          onCancel: () => { this._modeSwitchDialog = null; },
        });
      } else if (this._modeSwitchDialog) {
        this._modeSwitchDialog.destroy();
        this._modeSwitchDialog = null;
      }
    };
    this._mqlNarrow.addEventListener('change', this._onNarrowChange);
  }

  componentWillUnmount() {
    if (this._disposeDeviceMode) { this._disposeDeviceMode(); this._disposeDeviceMode = null; }
    if (this._mqlNarrow) {
      this._mqlNarrow.removeEventListener('change', this._onNarrowChange);
    }
    if (this._modeSwitchDialog) {
      this._modeSwitchDialog.destroy();
      this._modeSwitchDialog = null;
    }
    super.componentWillUnmount();
  }

  // ─── PC 专属方法 ───────────────────────────────────────

  handleViewRequest = (index) => {
    this.setState({ viewMode: 'raw', selectedIndex: index, scrollCenter: true });
  };

  handleViewInChat = () => {
    this.setState(prev => {
      const filteredRequests = visibleRequests(prev.requests, prev.showAll);
      const selectedReq = filteredRequests[prev.selectedIndex];
      if (!selectedReq) return null;
      let targetTs = null;
      if (isMainAgent(selectedReq) && selectedReq.timestamp) {
        targetTs = selectedReq.timestamp;
      } else {
        const cls = classifyRequest(selectedReq);
        if ((cls.type === 'SubAgent' || cls.type === 'Teammate') && selectedReq.timestamp) {
          targetTs = selectedReq.timestamp;
        } else {
          const idx = prev.requests.indexOf(selectedReq);
          if (idx >= 0) {
            targetTs = findPrevMainAgentTimestamp(prev.requests, idx);
          }
        }
        if (!targetTs) {
          message.info(t('ui.cannotMap'));
        }
      }
      return { viewMode: 'chat', chatScrollToTs: targetTs };
    });
  };

  handleToggleViewMode = () => {
    this.setState(prev => {
      const newMode = prev.viewMode === 'raw' ? 'chat' : 'raw';
      if (newMode === 'raw') {
        if (prev.selectedIndex === null) {
          const filtered = visibleRequests(prev.requests, prev.showAll);
          return {
            viewMode: newMode,
            selectedIndex: filtered.length > 0 ? filtered.length - 1 : null,
            scrollCenter: true,
          };
        }
        return { viewMode: newMode, scrollCenter: true };
      }
      const filtered = visibleRequests(prev.requests, prev.showAll);
      const selectedReq = prev.selectedIndex != null ? filtered[prev.selectedIndex] : null;
      if (selectedReq) {
        let targetTs = null;
        if (isMainAgent(selectedReq) && selectedReq.timestamp) {
          targetTs = selectedReq.timestamp;
        } else {
          const cls = classifyRequest(selectedReq);
          if ((cls.type === 'SubAgent' || cls.type === 'Teammate') && selectedReq.timestamp) {
            targetTs = selectedReq.timestamp;
          } else {
            const idx = prev.requests.indexOf(selectedReq);
            if (idx >= 0) {
              targetTs = findPrevMainAgentTimestamp(prev.requests, idx);
            }
            if (!targetTs) {
              message.info(t('ui.cannotMap'));
            }
          }
        }
        return { viewMode: newMode, chatScrollToTs: targetTs };
      }
      return { viewMode: newMode, chatScrollToTs: null };
    }, () => {
      if (this.state.viewMode === 'chat' && this.state.terminalVisible && this.state.cliMode && !this.state.sdkMode && !isMobile) {
        requestAnimationFrame(() => {
          const ta = document.querySelector('.xterm-helper-textarea');
          if (ta) ta.focus();
        });
      }
    });
  };

  handleTabChange = (key) => {
    this.setState({ currentTab: key });
  };

  handleResize = (clientX) => {
    const container = this.mainContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const newWidth = Math.max(250, Math.min(800, clientX - rect.left));
    if (newWidth !== this.state.leftPanelWidth) this.setState({ leftPanelWidth: newWidth });
  };

  // ─── 文件处理 & 拖拽 ────────────────────────────────────

  handleLoadLocalLogArchive = () => {
    if (this.state.fileLoading) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.multiple = false;
    input.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      this.setState({ fileLoading: true, fileLoadingCount: 0 });
      try {
        const entries = await uploadLogArchive(file, {
          onProgress: count => this.setState({ fileLoadingCount: count }),
        });
        this._finishLocalLoad(entries, [file.name]);
      } catch (error) {
        this.setState({ fileLoading: false, fileLoadingCount: 0 });
        message.error(t('ui.logArchiveParseFailed', { reason: error?.message || 'unknown error' }));
      } finally {
        input.value = '';
      }
    };
    input.click();
  };

  // 拖拽上传（_isInternalDrag/_onDragOver/_onDragLeave/_onDrop/handleUploadPathsConsumed）
  // 与默认分发逻辑已上提到 AppBase；App 用基类默认行为（全落 pendingUploadPaths），无需 override。

  // ─── PC 渲染 ──────────────────────────────────────────

  render() {
    const { filteredRequests, selectedRequest, fileLoading, fileLoadingCount, mainAgentSessions, viewMode } = this.renderPrepare();
    // 「仅展示当前会话」锁定：把传给 ChatView 的会话切到「以 pin 会话结尾」，
    // 让 pin 会话从 ChatView 视角即最后一个会话（审批 modal 等既有逻辑原样可用）。
    const { sessions: displaySessions, upperBoundTs: sessionUpperBoundTs } = this._displaySessionsFor(mainAgentSessions);
    const { selectedIndex, leftPanelWidth, currentTab } = this.state;
    const prefs = this._prefValues();
    const contextCompactionAnchor = getLatestSessionByActivity(displaySessions);

    // 工作区选择器模式
    if (this.state.workspaceMode) {
      return this.renderWorkspaceMode();
    }

    // SDK input and approvals share this connection with PTY controls.
    const wsOpen = !this._isLocalLog;
    const isElectronTab = typeof window !== 'undefined' && !!window.tabBridge;

    return (
      <ConfigProvider theme={this.themeConfig}>
        <TerminalWsProvider open={wsOpen}>
        <ApprovalModal
          enabled={this.state.approvalPrefs.modalEnabled}
          soundEnabled={this.state.approvalPrefs.soundEnabled}
          voicePackPrefs={this.state.approvalPrefs.voicePack}
          approvalGlobal={this.state.approvalGlobal}
          dismissedIds={this.state.approvalDismissedIds}
          onDismiss={this.handleApprovalDismiss}
          onJumpTab={this.handleApprovalJumpTab}
          otherTabs={this.state.approvalOtherTabs}
        >
        {fileLoading && (
          <div className={styles.loadingOverlay}>
            <div className={styles.loadingText}>Loading...({fileLoadingCount})</div>
          </div>
        )}
        <Layout className={styles.layout} data-workspace-root data-electron-tab={isElectronTab || undefined} ref={this._layoutRef} inert={this.state.restarting ? '' : undefined} data-external-drag-zone={this.state.dragZone || undefined} onDragOver={this._onDragOver} onDragLeave={this._onDragLeave} onDrop={this._onDrop}>
          <Layout.Header className={styles.header} inert={(isElectronTab && !this.state.sdkMode) ? '' : undefined} style={(isElectronTab && !this.state.sdkMode) ? { height: 0, minHeight: 0, padding: 0, overflow: 'hidden', border: 'none', lineHeight: 0 } : undefined}>
            <AppHeader
              ref={this.appHeaderRef}
              requestCount={filteredRequests.length}
              requests={filteredRequests}
              toolRequests={this.state.requests}
              contextCompactionRequests={this.state.requests}
              contextCompactionAnchorEpoch={contextCompactionAnchor?.sessionId || null}
              viewMode={viewMode}
              onToggleViewMode={this.handleToggleViewMode}
              onLangChange={this.handleLangChange}
              onImportLocalLogs={this.handleImportLocalLogs}
              isLocalLog={!!this._isLocalLog}
              localLogFile={this._localLogFile}
              projectName={this.state.projectName}
              filterIrrelevant={!this.state.showAll}
              onFilterIrrelevantChange={this.handleFilterIrrelevantChange}
              logDir={this.state.logDir}
              onLogDirChange={this.handleLogDirChange}
              cliMode={this.state.cliMode}
              sdkMode={this.state.sdkMode}
              workspaceControls={this.renderWorkspaces()}
              terminalVisible={this.state.sdkMode ? this.state.sdkScratchOpen : this.state.terminalVisible}
              onToggleTerminal={this.handleToggleTerminal}
              onReturnToWorkspaces={this.state.cliMode ? this.handleReturnToWorkspaces : null}
              contextWindow={this.state.contextWindow}
              contextBarOptimistic={this.state.contextBarOptimistic}
              contextBarLocked={this.state.contextBarLocked}
              contextCompactionExcludedEpoch={this._contextCompactionExcludedEpoch}
              themeColor={this.state.themeColor}
              onThemeColorChange={this.handleThemeColorChange}
              displayScale={this.state.displayScale}
              onDisplayScaleChange={this.handleDisplayScaleChange}
              approvalsReviewer={this.state.approvalsReviewer}
              onApprovalsReviewerChange={this.handleApprovalsReviewerChange}
              approvalPrefs={this.state.approvalPrefs}
              onApprovalPrefsChange={this.handleApprovalPrefsChange}
              preferences={this.context?.preferences}
              onToggleProjectScoped={this.handleToggleProjectScoped}
              onRefreshProjectPrefs={this.refreshAllPrefs}
              onVoicePackChange={this.handleVoicePackChange}
              onApprovalSoundToggle={this.handleApprovalSoundToggle}
              approvalGlobal={this.state.approvalGlobal}
              approvalDismissedIds={this.state.approvalDismissedIds}
              approvalOwnPending={this.state.approvalOwnPending}
              onApprovalReopen={this.handleApprovalReopen}
              proxyProfiles={this.state.proxyProfiles}
              activeProxyId={this.state.activeProxyId} proxyRoles={this.state.proxyRoles} proxyOfficialDefault={this.state.proxyOfficialDefault} proxyRoleRouting={this.state.proxyRoleRouting}
              proxyProfilesLoadError={this.state.proxyProfilesLoadError}
              defaultConfig={this.state.defaultConfig}
              onProxyProfileChange={this.handleProxyProfileChange}
              contextBarSlot={this.state.contextBarSlot}
              codexProjectModel={this.state.codexProjectModel}
            />
          </Layout.Header>
          {this.state.codexMissing && (
            <Alert
              type="warning"
              showIcon
              banner
              message={t('ui.codexMissing.title')}
              description={<span>{t('ui.codexMissing.desc')}<br /><code style={{ background: 'var(--bg-code)', padding: '2px 6px', borderRadius: 3 }}>npm install -g @openai/codex</code> <span style={{ color: 'var(--text-muted)', margin: '0 4px' }}>{t('ui.codexMissing.or')}</span> <a href="https://developers.openai.com/codex" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-primary-light)' }}>{t('ui.codexMissing.native')}</a></span>}
            />
          )}
          <Layout.Content className={styles.content} data-workspace-pane={viewMode === 'raw' || undefined}>
            {viewMode === 'raw' && (
              filteredRequests.length === 0 ? (
                <div className={styles.guideContainer}>
                  <div className={styles.guideContent}>
                    <h2 className={styles.guideTitle}>{t('ui.guide.title')}</h2>

                    <div className={styles.guideStep}>
                      <div className={styles.guideStepNum}>1</div>
                      <div className={styles.guideStepBody}>
                        <p className={styles.guideText}>{t('ui.guide.step1')}</p>
                        <code className={styles.guideCode}>{t('ui.guide.exampleQuestion')}</code>
                      </div>
                    </div>

                    <div className={styles.guideStep}>
                      <div className={styles.guideStepNum}>2</div>
                      <div className={styles.guideStepBody}>
                        <p className={styles.guideText}>{t('ui.guide.step2')}</p>
                        <code className={styles.guideCode}>{t('ui.guide.troubleshootCmd')}</code>
                      </div>
                    </div>

                    <div className={styles.guideStep}>
                      <div className={styles.guideStepNum}>3</div>
                      <div className={styles.guideStepBody}>
                        <p className={styles.guideText}>{t('ui.guide.step3')}</p>
                        <code className={styles.guideCode}>npm install -g @openai/codex</code>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
              <div
                ref={this.mainContainerRef}
                className={styles.mainContainer}
              >
                <div className={styles.leftPanel} data-workspace-panel style={{ width: leftPanelWidth }}>
                  <div className={styles.leftPanelHeader}>
                    <span className={styles.leftPanelTitle}>
                      {t('ui.requestList')}
                      <AgentLoopButton requests={this.state.requests} onOpen={this.openAgentLoop} navBtnClass={styles.agentLoopTitleBtn} />
                    </span>
                    <span className={styles.leftPanelCount}>{t('ui.totalRequests', { count: filteredRequests.length })}</span>
                  </div>
                  <div className={styles.leftPanelBody}>
                    <RequestList
                      requests={filteredRequests}
                      selectedIndex={selectedIndex}
                      scrollCenter={this.state.scrollCenter}
                      onSelect={this.handleSelectRequest}
                      onScrollDone={this.handleScrollDone}
                    />
                  </div>
                </div>

                <PanelResizer onResize={this.handleResize} />

                <div className={styles.rightPanel}>
                  <DetailPanel
                    sdkMode={this._isLocalLog ? false : this.state.sdkMode}
                    request={selectedRequest}
                    requests={filteredRequests}
                    allRequests={this.state.requests}
                    selectedIndex={selectedIndex}
                    currentTab={currentTab}
                    onTabChange={this.handleTabChange}
                    onViewInChat={this.handleViewInChat}
                    expandDiff={prefs.expandDiff}
                    archiveFile={this._isLocalLog && this._v2Archive ? this._localLogFile : null}
                    hydrateRequest={this._v2Archive ? this.hydrateV2Request : null}
                  />
                </div>
              </div>
              )
            )}
            <div className={styles.chatViewWrapper} style={{ display: viewMode === 'chat' ? 'flex' : 'none' }}>
              <ChatView {...this._settingsProps()} getTokenStatsContent={this._getTokenStatsContent} requests={filteredRequests} mainAgentSessions={displaySessions} sessionUpperBoundTs={sessionUpperBoundTs} streamingLatest={this.state.streamingLatest} userProfile={this.props.userProfile} collapseToolResults={prefs.collapseToolResults} expandThinking={prefs.expandThinking} showFullToolContent={prefs.showFullToolContent} minimalChat={prefs.minimalChat} onlyCurrentSession={this._isLocalLog ? false : prefs.onlyCurrentSession} isLocalLog={!!this._isLocalLog} showThinkingSummaries={prefs.showThinkingSummaries} onViewRequest={this.handleViewRequest} scrollToTimestamp={this.state.chatScrollToTs} onScrollTsDone={this.handleScrollTsDone} cliMode={this._isLocalLog ? false : this.state.cliMode} sdkMode={this._isLocalLog ? false : this.state.sdkMode} ptyQueueAvailable={!this._isLocalLog && this.state.ptyQueueAvailable} sdkResumeId={this.state.sdkResumeId} sdkModel={this.state.sdkModel} sdkReasoningEffort={this.state.sdkReasoningEffort} sdkServiceTier={this.state.sdkServiceTier} proxyProfiles={this.state.proxyProfiles} activeProxyId={this.state.activeProxyId} proxyRoles={this.state.proxyRoles} proxyOfficialDefault={this.state.proxyOfficialDefault} proxyRoleRouting={this.state.proxyRoleRouting} defaultConfig={this.state.defaultConfig} proxyProfilesLoadError={this.state.proxyProfilesLoadError} onProxyProfileChange={this.handleProxyProfileChange} terminalVisible={this._isLocalLog ? false : (this.state.sdkMode ? this.state.sdkScratchOpen : this.state.terminalVisible)} onToggleTerminal={this.handleToggleTerminal} pendingUploadPaths={this.state.pendingUploadPaths} onUploadPathsConsumed={this.handleUploadPathsConsumed} uploadingDrop={this.state.uploadingDrop} fileLoading={this.state.fileLoading} isStreaming={this.state.isStreaming} shards={this.state.shards} shardPrependCount={this.state.shardPrependCount} hasMoreHistory={this.state.hasMoreHistory} loadingMore={this.state.loadingMore} onLoadMoreHistory={this.loadMoreHistory} onLoadAllHistory={this.loadAllHistory} onOpenAgentLoop={this.openAgentLoop} loadingSessionId={this.state.loadingSessionId} onLoadSession={(sid) => this.loadSession(sid)} lang={this.state.lang} approvalsReviewer={this.state.approvalsReviewer} onApprovalsReviewerChange={this.handleApprovalsReviewerChange} onApprovalsReviewerSynced={this.handleApprovalsReviewerSynced} planAutoApproveSeconds={this.state.approvalPrefs?.planAutoApproveSeconds} onPlanAutoApproveChange={this.handlePlanAutoApproveChange} askAutoAnswerMinutes={this.state.approvalPrefs?.askAutoAnswerMinutes} onAskAutoAnswerChange={this.handleAskAutoAnswerChange} onClearContextOptimistic={this.handleClearContextOptimistic} onLaunchWorkspace={this.handleWorkspaceLaunch} onUserMessageSent={this.handleUserMessageSent} onPendingAsk={this.handleApprovalAsk} onPendingPtyPlan={this.handleApprovalPtyPlan} ownTabId={this.state.ownTabId} projectName={this.state.projectName} setContextBarSlot={this.setContextBarSlot} />
            </div>
          </Layout.Content>
          <div className={styles.footer}>
            {!this._isLocalLog && this.state.proxyOfficialDefault === true && this.state.planUsage && <CountryFlag />}
            {/* SDK reads native account quota; other live views use captured headers. */}
            {!this._isLocalLog && this.state.sdkMode ? <SdkPlanUsagePill usageRef={this.props.sdkUsageRef} /> : shouldDisplayPlanUsage({ planUsage: this.state.planUsage, isLocalLog: this._isLocalLog }) && (
              <UsageWindowPill
                planUsage={this.state.planUsage}
              />
            )}
            <div className={styles.footerRight}>
              <a href="https://github.com/weiesky/cx-viewer" target="_blank" rel="noopener noreferrer" className={styles.footerLink}>
                <svg className={styles.footerIcon} viewBox="0 0 16 16" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
                GitHub
              </a>
              <span className={styles.footerSep}>|</span>
              <span className={styles.footerVersion} onClick={this.openUpdateModal} style={{ cursor: 'pointer' }}>
                v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''}
              </span>
              {this.state.updateInfo && (
                <Tooltip title={t('ui.update.newBadge')} placement="top">
                  <span
                    className={styles.newBadgeText}
                    onClick={this.openUpdateModal}
                  >
                    {t('ui.update.newBadge')}
                  </span>
                </Tooltip>
              )}
            </div>
          </div>
        </Layout>

        <UpdateModal
          open={this.state.updateModalVisible}
          onCancel={() => { if (!this.state.restarting) this.setState({ updateModalVisible: false }); }}
          currentVersion={typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''}
          method={isElectron ? 'electron' : (this.state.installMethod || 'npm')}
          state={this.state.updateJob}
          updateInfo={this.state.updateInfo}
          onCheck={this.checkUpdate}
          onStart={this.startUpdate}
          onRestart={this.restartForUpdate}
          restarting={this.state.restarting}
          canRestart={this.state.canRestart}
          restartError={this.state.restartError}
        />
        {this.state.agentLoopOpen && (
          <React.Suspense fallback={<div className={styles.spinCenter}><Spin size="large" /></div>}>
            <AgentLoopModal open requests={this.state.requests} mainAgentSessions={displaySessions}
              loading={this.state.loadingMore} onClose={() => this.setState({ agentLoopOpen: false })} />
          </React.Suspense>
        )}
        <RestartOverlay
          open={this.state.restarting}
          version={this.state.updateJob?.version}
          slow={this.state.restartOverlaySlow}
        />
        <Modal
          title={<span className={styles.modalTitleInline}><OpenFolderIcon apiEndpoint={apiUrl('/api/open-log-dir')} title={t('ui.openLogDir')} size={16} />{t('ui.importLocalLogs')}</span>}
          open={this.state.importModalVisible}
          onCancel={this.handleCloseImportModal}
          footer={null}
          width={1000}
          styles={{ body: { overflow: 'hidden' }, mask: BLUR_MASK_STYLE }}
        >
          <div className={styles.modalActions}>
            <span>{t('ui.projectAlias.projectLabel')}</span>
            <Select
              size="small"
              className={styles.logProjectSelect}
              aria-label={t('ui.projectAlias.projectLabel')}
              value={this.state.logViewProject || this.state.currentProject || undefined}
              options={this.state.allLogProjects.map(project => ({ value: project, label: project }))}
              onChange={this.handleLogProjectChange}
            />
            <Button size="small" icon={<UploadOutlined />} onClick={this.handleLoadLocalLogArchive}>
              {t('ui.loadLocalLogArchive')}
            </Button>
            <Button
              size="small"
              danger
              icon={<DeleteOutlined />}
              disabled={this.state.selectedLogs.size === 0}
              onClick={this.handleDeleteLogs}
              className={styles.btnMarginLeft}
            >
              {t('ui.deleteLogs')}
            </Button>
          </div>
          <div className={styles.logsModalContent}>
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
                  {this.renderLogTable(currentLogs, false)}
                </div>
              );
            })()}
          </div>
        </Modal>
        {this.renderNewProjectModal()}
        </ApprovalModal>
        </TerminalWsProvider>
      </ConfigProvider>
    );
  }
}

export default App;
