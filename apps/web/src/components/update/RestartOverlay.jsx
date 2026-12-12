import React from 'react';
import { t } from '../../i18n';
import Loading from '../common/Loading';
import styles from './RestartOverlay.module.css';

export default function RestartOverlay({ open, version, slow }) {
  if (!open) return null;
  return (
    <div className={styles.overlay}>
      <div className={styles.card} role="status" aria-live="polite" aria-atomic="true">
        <Loading size="large" />
        <div className={styles.title}>{version ? t('ui.update.restartOverlayTitle', { version }) : t('ui.update.restarting')}</div>
        <div className={styles.hint}>{slow ? t('ui.update.restartOverlaySlow') : t('ui.update.restartOverlayHint')}</div>
      </div>
    </div>
  );
}
