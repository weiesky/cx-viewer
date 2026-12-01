import React, { useEffect, useId, useRef, useState } from 'react';
import { Modal, Button, Select, InputNumber, Alert, Spin } from 'antd';
import { t } from '../../i18n';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import styles from '../terminal/TerminalPanel.module.css';

// Entry, 800px modal skin and form classes: cc-viewer 9be2579 / 52eb7a1.
// Codex owns automatic compaction. Edit its project token limit only.
export default function CompactionSettingsModal({ open, onClose, instance, project }) {
  const thresholdId = useId();
  const [config, setConfig] = useState(null);
  const [value, setValue] = useState(null);
  const [mode, setMode] = useState('default');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    setConfig(null); setError(null); setSaved(false); setSaving(false);
    if (open) {
      setLoading(true);
      fetch(apiUrl(withViewParams('/api/context-compaction', { instance })), { signal: controller.signal, cache: 'no-store' })
        .then(async response => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error);
          if (controller.signal.aborted || generation.current !== current) return;
          setConfig(data); setValue(data.tokenLimit); setMode(data.tokenLimit === null ? 'default' : 'custom');
        })
        .catch(() => { if (!controller.signal.aborted && generation.current === current) setError('load'); })
        .finally(() => { if (generation.current === current && !controller.signal.aborted) setLoading(false); });
    }
    return () => { controller.abort(); generation.current++; };
  }, [open, instance, project, refresh]);
  const save = async () => {
    const current = generation.current;
    const url = apiUrl(withViewParams('/api/context-compaction', { instance }));
    setSaving(true); setError(null); setSaved(false);
    try {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: config.scope, revision: config.revision, tokenLimit: mode === 'default' ? null : value }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (generation.current === current) { setConfig(data); setSaved(true); }
    } catch (failure) {
      if (generation.current === current) setError(failure.message === 'COMPACTION_CONFIG_CHANGED' ? 'conflict' : 'save');
    } finally { if (generation.current === current) setSaving(false); }
  };
  const invalid = mode === 'custom' && (!Number.isSafeInteger(value) || value < 1);
  return (
    <Modal title={t('ui.contextCompaction.title')} open={open} onCancel={onClose} footer={null} width={800}
      styles={{ content: { background: 'var(--bg-elevated)', border: '1px solid var(--border-light)' }, header: { background: 'var(--bg-elevated)', borderBottom: 'none' } }}>
      <div style={{ color: 'var(--text-secondary, #888)', fontSize: 12, margin: '4px 0 10px' }}>{t('ui.contextCompaction.nativeHint')}</div>
      {loading && <Spin />}
      {config && <>
        <div style={{ color: 'var(--text-secondary, #888)', fontSize: 12, marginBottom: 10, overflowWrap: 'anywhere' }}>{config.file}</div>
        <div className={styles.presetFormField}>
          <label className={styles.presetFormLabel} htmlFor={thresholdId}>{t('ui.contextCompaction.nativeThreshold')}</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Select aria-label={t('ui.contextCompaction.nativeMode')} value={mode} disabled={saving} onChange={v => { setMode(v); setSaved(false); }} style={{ width: 200 }}
              options={[{ value: 'default', label: t('ui.contextCompaction.nativeDefault') }, { value: 'custom', label: t('ui.contextCompaction.nativeCustom') }]} />
            {mode === 'custom' && <InputNumber id={thresholdId} value={value} min={1} max={Number.MAX_SAFE_INTEGER} precision={0}
              disabled={saving} onChange={v => { setValue(v); setSaved(false); }} style={{ width: 200 }} addonAfter="tokens" />}
          </div>
        </div>
      </>}
      {error && <Alert type="error" role="alert" showIcon message={t(`ui.contextCompaction.nativeError_${error}`)} />}
      {saved && <Alert type="success" role="status" showIcon message={t('ui.contextCompaction.nativeSaved')} />}
      <div className={styles.presetActions}>
        <Button size="small" disabled={loading || saving} onClick={() => setRefresh(n => n + 1)}>{t('ui.contextCompaction.reload')}</Button>
        <Button size="small" type="primary" loading={saving} disabled={!config || loading || invalid || error === 'conflict'} onClick={save}>{t('ui.save')}</Button>
      </div>
    </Modal>
  );
}
