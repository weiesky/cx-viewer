import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { replaceUserImageRefs } from '@cxv/core/userImageRefs';
import styles from '../../App.module.css';
import { t } from '../../i18n';
import { downloadPromptText, parsePromptSegments } from '../../utils/promptSegments';

export default function MobilePromptNavigation({ rows, loading, onClose, onSelect }) {
  const [visible, setVisible] = useState(false);
  const closeRef = useRef(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setVisible(true);
      closeRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const prompts = useMemo(() => {
    const seen = new Set();
    return (rows || []).flatMap(row => {
      if (row?.props?.role !== 'user') return [];
      const { text, timestamp, images } = row.props;
      const label = t('ui.logPreviewImagePlaceholder');
      const prompt = replaceUserImageRefs(text || '', label).trim() || (images?.length ? label : '');
      if (!prompt || seen.has(prompt)) return [];
      seen.add(prompt);
      const segments = parsePromptSegments(prompt).filter(segment => segment.type === 'text');
      return segments.length ? [{ row, segments, timestamp }] : [];
    });
  }, [rows]);

  const countUnit = t('ui.promptCountUnit');
  return (
    <div className={`${styles.mobilePromptOverlay} ${visible ? styles.mobilePromptOverlayVisible : ''}`}
      role="dialog" aria-label={t('ui.userPrompt')} aria-busy={!!loading}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <div className={styles.mobileLogMgmtHeader}>
        <span className={styles.mobileLogMgmtTitle}>{t('ui.userPrompt')}</span>
        <button type="button" ref={closeRef} className={styles.mobileLogMgmtClose} aria-label={t('ui.close')} onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
      <div className={styles.mobilePromptBody}>
        {loading && <div className={styles.mobilePromptHeader} role="status">{t('ui.loadingMoreHistory')}</div>}
        {prompts.length ? <>
          <div className={styles.mobilePromptHeader}>
            <span className={styles.mobilePromptCount}>{prompts.length} {countUnit === 'ui.promptCountUnit' ? '' : countUnit}</span>
            <Button size="small" icon={<DownloadOutlined />} disabled={loading} onClick={() => downloadPromptText(prompts)}>
              {t('ui.exportPromptsTxt')}
            </Button>
          </div>
          <div className={styles.mobilePromptList}>
            {prompts.map(({ row, segments, timestamp }) => (
              <button type="button" key={row.key} className={styles.mobilePromptItem} onClick={() => onSelect(row)}>
                {timestamp && <span className={styles.mobilePromptTimestamp}>{new Date(timestamp).toLocaleString()}</span>}
                <span className={styles.mobilePromptCard}>
                  {segments.map((segment, index) => <span key={index} className={styles.mobilePromptPreText}>{segment.content}</span>)}
                </span>
              </button>
            ))}
          </div>
        </> : !loading && <div className={styles.mobilePromptEmpty}>{t('ui.noPrompt')}</div>}
      </div>
    </div>
  );
}
