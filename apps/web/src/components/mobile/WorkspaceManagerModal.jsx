import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Modal, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { apiUrl } from '../../utils/apiUrl';
import { navigateSdkWorkspace } from '../../utils/sdkWorkspaceNavigation';
import { sdkWorkspaceLabels } from '../../utils/sdkWorkspaceOrder';
import Loading from '../common/Loading';
import styles from './WorkspaceManagerModal.module.css';

export default function WorkspaceManagerModal({ onClose, onOpenNewProject, onWorkspaceTabsChange }) {
  const [live, setLive] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const lifetime = new AbortController();
    let pending = false;
    let seenInstance = null;
    const load = async () => {
      if (pending || lifetime.signal.aborted) return;
      pending = true;
      try {
        const response = await fetch(apiUrl('/api/workspaces'), { signal: lifetime.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (lifetime.signal.aborted) return;
        onWorkspaceTabsChange?.(data);
        const sessions = data.sessions || [];
        const params = new URLSearchParams(window.location.search);
        const requested = params.get('instance');
        if (requested && sessions.some(session => session.instanceKey === requested)) {
          seenInstance = requested;
        } else if (requested && seenInstance === requested && !params.has('logfile')) {
          navigateSdkWorkspace(sessions[0]?.instanceKey || null);
          return;
        }
        setLive({ sessions, currentInstanceKey: data.currentInstanceKey });
        setLoadFailed(false);
      } catch {
        if (!lifetime.signal.aborted) setLoadFailed(true);
      } finally {
        pending = false;
      }
    };
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      lifetime.abort();
      clearInterval(timer);
    };
  }, []);

  let body;
  if (loadFailed) {
    body = <Alert type="warning" showIcon message={t('ui.sdkWorkspaces.failed')} />;
  } else if (!live) {
    body = <div className={styles.center}><Loading /></div>;
  } else if (live.sessions.length === 0) {
    body = <Empty description={t('ui.workspaceManager.emptyLive')} />;
  } else {
    const labels = sdkWorkspaceLabels(live.sessions);
    body = (
      <div className={styles.list}>
        {live.sessions.map(row => {
          const isViewing = row.instanceKey === live.currentInstanceKey;
          const suffix = labels.get(row.instanceKey)?.slice(row.projectName.length);
          return (
            <button
              key={row.instanceKey}
              type="button"
              className={`${styles.row}${isViewing ? ` ${styles.rowViewing}` : ''}`}
              disabled={isViewing}
              aria-current={isViewing ? 'true' : undefined}
              onClick={() => {
                navigateSdkWorkspace(row.instanceKey);
                onClose();
              }}
            >
              <span className={styles.rowMain}>
                <span className={styles.rowLabel}>
                  <span className={styles.rowName}>{row.projectName}</span>
                  {suffix && <span className={styles.rowSuffix}>{suffix}</span>}
                </span>
                {row.cwd && <span className={styles.rowCwd} title={row.cwd}>{row.cwd}</span>}
              </span>
              {isViewing && <Tag color="blue">{t('ui.workspaceManager.currentTag')}</Tag>}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <Modal
      title={t('ui.workspaceManager.title')}
      open
      onCancel={onClose}
      footer={null}
      width="min(560px, calc(100vw - 8px))"
      destroyOnHidden
      styles={{ body: { padding: '12px 16px' } }}
    >
      <p className={styles.sectionTitle}>{t('ui.workspaceManager.switchTitle')}</p>
      {body}
      <div className={styles.divider} />
      <Button
        className={styles.createRow}
        icon={<PlusOutlined />}
        onClick={onOpenNewProject}
        size="large"
      >
        {t('ui.resume.newProject')}
      </Button>
    </Modal>
  );
}
