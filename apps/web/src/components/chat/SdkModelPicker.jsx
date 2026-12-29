import React from 'react';
import { Alert, Button, Popover, Select, Slider, Spin, Tag, Tooltip } from 'antd';
import { RightOutlined, ThunderboltFilled } from '@ant-design/icons';
import { t } from '../../i18n';
import { cacheSdkModels, readCachedSdkModels, requestSdkModels } from '../../utils/sdkModelChip';
import styles from './ProxyChip.module.css';

const effortLabel = value => {
  const key = `ui.sdkModels.effort.${value}`, label = t(key);
  return label === key ? value : label;
};

export default class SdkModelPicker extends React.Component {
  state = { open: false, loading: false, saving: false, data: null, error: null, draftEffort: null };
  _mounted = false;
  _request = null;
  _pendingModel = null;
  _dialog = React.createRef();
  closeOnEscape = e => { if (this.state.open && e.key === 'Escape') { e.stopPropagation(); this.setOpen(false); } };
  componentDidMount() { this._mounted = true; document.addEventListener('keydown', this.closeOnEscape, true); }
  componentWillUnmount() { this._mounted = false; this._request?.abort(); document.removeEventListener('keydown', this.closeOnEscape, true); }
  componentDidUpdate(previous) {
    const changed = previous.sdkModel !== this.props.sdkModel || previous.reasoningEffort !== this.props.reasoningEffort
      || previous.serviceTier !== this.props.serviceTier;
    if (this.state.data && changed) {
      this.setState(({ data }) => ({ data: { ...data, model: this.props.sdkModel,
        reasoningEffort: this.props.reasoningEffort, serviceTier: this.props.serviceTier } }));
    }
    if (this.state.open && ((previous.busy && !this.props.busy) || changed)) {
      // A newer live selection supersedes an unsent choice, never an in-flight POST.
      if (!this.state.saving || this._pendingModel) this.load();
    }
  }
  load = async (selection, notice = null) => {
    const view = window.location.search;
    const instance = new URLSearchParams(view).get('instance');
    const restore = instance && this.state.data?.instanceKey !== instance;
    if (selection && restore) return;
    const cached = restore ? readCachedSdkModels(instance) : null;
    if (cached) {
      cached.model = this.props.sdkModel ?? cached.model;
      cached.reasoningEffort = this.props.reasoningEffort ?? cached.reasoningEffort;
      cached.serviceTier = this.props.serviceTier ?? cached.serviceTier;
    }
    this._request?.abort();
    const focused = this._dialog.current?.contains(document.activeElement) ? document.activeElement : null;
    const controller = new AbortController();
    this._request = controller;
    this._pendingModel = null;
    // Preserve any live props update already queued by componentDidUpdate.
    // Cached rows can be browsed, but only a fresh response authorizes edits.
    this.setState(prev => {
      const data = restore ? cached : prev.data;
      return { data: data && !selection ? { ...data, revision: null } : data,
        loading: !data, saving: !!selection, error: notice, draftEffort: null };
    });
    try {
      const fresh = await requestSdkModels({ instanceKey: instance || this.state.data?.instanceKey,
        selection, signal: controller.signal });
      if (this._mounted && !controller.signal.aborted && view === window.location.search) {
        cacheSdkModels(fresh);
        this.setState({ data: fresh, draftEffort: null });
        const model = this._pendingModel;
        this._pendingModel = null;
        if (model && !this.props.busy && !fresh.busy && model !== fresh.model && fresh.models.some(m => m.model === model)) {
          return this.load({ model, revision: fresh.revision });
        }
      }
    } catch (error) {
      if (this._mounted && !controller.signal.aborted && view === window.location.search) {
        if (selection && error.code === 'SDK_MODEL_STALE') return this.load(undefined, error.message);
        this.setState({ error: error.message, draftEffort: null });
      }
    } finally {
      if (this._mounted && this._request === controller && view === window.location.search) {
        this.setState({ loading: false, saving: false }, () => {
          if (this.state.open && focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true });
        });
      }
    }
  };
  setOpen = open => {
    this.setState({ open });
    if (open) this.load();
    else this._request?.abort();
  };
  select = (model, reasoningEffort, serviceTier) => {
    if (this.props.busy || this.state.loading || this.state.saving || !this.state.data || this.state.data.busy) return;
    if (!this.state.data.revision) {
      // Only an explicit model choice is independent of the previous model.
      if (reasoningEffort == null && serviceTier === undefined && !this.state.error) {
        this._pendingModel = model;
        this.setState({ saving: true });
      }
      return;
    }
    this.load({ model, ...(reasoningEffort != null ? { reasoningEffort } : {}),
      ...(serviceTier !== undefined ? { serviceTier } : {}), revision: this.state.data.revision });
  };
  render() {
    const { data, open, loading, saving, error, draftEffort } = this.state;
    const disabled = !!this.props.busy || loading || saving || !!data?.busy || (!data?.revision && !!error);
    const current = data?.models.find(m => m.model === data.model);
    const efforts = current?.supportedReasoningEfforts || [];
    const effort = draftEffort ?? data?.reasoningEffort;
    const index = efforts.findIndex(e => e.reasoningEffort === effort);
    const displayedModel = data?.model || this.props.sdkModel;
    const displayedEffort = data?.reasoningEffort || this.props.reasoningEffort;
    const fast = current?.serviceTiers?.find(tier => tier.name.toLowerCase() === 'fast' || ['priority', 'fast'].includes(tier.id));
    const displayedTier = data ? data.serviceTier : this.props.serviceTier;
    const fastEnabled = fast ? displayedTier === fast.id : ['priority', 'fast'].includes(displayedTier);
    const ratio = Math.max(0, index) / Math.max(1, efforts.length - 1);
    const content = <div ref={this._dialog} className={styles.modelPicker} role="dialog" aria-label={t('ui.sdkModels.select')}
      aria-busy={loading || saving} onKeyDownCapture={this.closeOnEscape}>
      {loading && !data ? <Spin size="small" /> : <>
        <div className={styles.modelRow}>
        {fast && <Tooltip title={fast.description || t('ui.sdkModels.fast')}>
          <Button type="text" icon={<ThunderboltFilled />} className={styles.fastToggle} data-active={fastEnabled}
            aria-label={t('ui.sdkModels.fast')} aria-pressed={fastEnabled} disabled={disabled || !data.revision}
            onClick={() => this.select(data.model, data.reasoningEffort, fastEnabled ? null : fast.id)} />
        </Tooltip>}
        <Select aria-label={t('ui.sdkModels.select')} className={styles.modelSelect} variant="borderless" suffixIcon={null}
          showSearch optionFilterProp="label" value={data?.model} disabled={disabled}
          loading={loading || saving} onChange={model => this.select(model)}
          labelRender={option => <span className={styles.modelLabel}>{option.label}
            {effort && <span className={styles.modelEffort}> {effortLabel(effort)}</span>} <RightOutlined /></span>}
          options={(data?.models || []).map(m => ({ value: m.model, label: m.displayName,
            title: m.description }))} />
        </div>
        {efforts.length > 0 && <div className={styles.effortControl}
          style={{ '--effort-progress': `calc(${ratio * 100}% + ${12 - 24 * ratio}px)` }}>
          <Slider className={styles.effortSlider} min={0} max={Math.max(1, efforts.length - 1)} step={1} value={Math.max(0, index)} dots
            marks={null}
            disabled={disabled || !data.revision || efforts.length === 1} ariaLabelForHandle={t('ui.sdkModels.effort')}
            ariaValueTextFormatterForHandle={i => effortLabel(efforts[i]?.reasoningEffort)}
            tooltip={{ formatter: i => effortLabel(efforts[i]?.reasoningEffort) }}
            onChange={i => this.setState({ draftEffort: efforts[i]?.reasoningEffort })}
            onChangeComplete={i => this.select(data.model, efforts[i]?.reasoningEffort)} />
        </div>}
      </>}
      {(this.props.busy || data?.busy) && <div className={styles.modelHint}>{t('ui.sdkModels.busy')}</div>}
      {error && <Alert type="error" role="alert" message={error}
        action={<Button size="small" onClick={() => this.load()}>{t('ui.sdkModels.retry')}</Button>} />}
    </div>;
    return <Popover trigger="click" placement="topRight" open={open} onOpenChange={this.setOpen}
      content={content} overlayClassName={styles.modelPopover} destroyOnHidden>
      <Tag className={`${styles.sdkChip} ${styles.sdkChipInteractive}`} role="button" tabIndex={0}
        aria-label={t('ui.sdkModels.select')} aria-expanded={open} aria-haspopup="dialog"
        title={t('ui.sdkModels.select')}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.setOpen(!open); }
          if (e.key === 'Escape') this.setOpen(false);
        }}>
        {fastEnabled && <ThunderboltFilled className={styles.fastIcon} aria-label={t('ui.sdkModels.fast')} />}
        {displayedModel || t('ui.sdkModels.select')}{displayedEffort ? ` · ${effortLabel(displayedEffort)}` : ''}
      </Tag>
    </Popover>;
  }
}
