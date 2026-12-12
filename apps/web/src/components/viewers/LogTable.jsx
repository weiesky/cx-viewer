import React, { useMemo } from 'react';
import { Table, Checkbox, Button, Tag, Popover } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { replaceUserImageRefs } from '@cxv/core/userImageRefs';
import { formatSize, formatTimestamp } from '../../utils/formatters';
import { ImagePlaceholderIcon } from '../common/ImagePlaceholder';
import styles from '../../App.module.css';

const EMPTY_SET = new Set();

// V2 summaries can carry image markers without an archive-bound attachment locator.
function renderPreviewText(text, compact) {
  const parts = replaceUserImageRefs(text, '[Image]').split('[Image]');
  if (parts.length === 1) return text;
  return parts.flatMap((part, index) => {
    if (index === parts.length - 1) return [part];
    return [part, <ImagePlaceholderIcon key={index}
      className={compact ? undefined : styles.previewImageFallbackIcon}
      label={t('ui.logPreviewImagePlaceholder')} />];
  });
}

function LogTable({ logs, mobile, selectedLogs = EMPTY_SET, onToggleSelect, onOpenLog, onDownloadLog, pagination = false }) {
  const columns = useMemo(() => [
    {
      title: '',
      dataIndex: 'file',
      key: 'check',
      width: 40,
      fixed: mobile ? 'left' : false,
      render: (file) => (
        <Checkbox
          checked={selectedLogs.has(file) || false}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => { e.stopPropagation(); onToggleSelect(file, e.target.checked); }}
        />
      ),
    },
    {
      title: t('ui.logTime'),
      dataIndex: 'timestamp',
      key: 'time',
      width: mobile ? 150 : 180,
      render: (ts) => <span className={styles.tableTimestampCell}>{formatTimestamp(ts, mobile)}</span>,
    },
    {
      title: t('ui.logPreview'),
      dataIndex: 'preview',
      key: 'preview',
      width: mobile ? 150 : undefined,
      ellipsis: true,
      render: (arr) => {
        const texts = Array.isArray(arr) ? arr.filter(text => typeof text === 'string' && text) : [];
        if (texts.length === 0) {
          return '—';
        }
        const first = texts[0];
        const displayText = (first.length <= 30 && texts.length > 1) ? `${first} | ${texts[1]}` : first;
        const display = renderPreviewText(displayText, true);
        if (texts.length === 1 && typeof display === 'string') {
          return <span className={styles.tablePreviewText}>{display}</span>;
        }
        return (
          <Popover
            trigger={mobile ? 'click' : ['hover', 'focus']}
            placement={mobile ? 'bottomLeft' : 'leftTop'}
            autoAdjustOverflow={{ adjustX: false, adjustY: true }}
            overlayInnerStyle={{
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-hover)',
              borderRadius: 8,
              padding: 0,
              maxHeight: 400,
              overflowY: 'auto',
            }}
            content={
              <div className={styles.previewPopover}>
                {texts.map((text, i) => (
                  <div key={i} className={styles.previewItem}>
                    <pre className={styles.previewText}>{renderPreviewText(text, false)}</pre>
                  </div>
                ))}
              </div>
            }
          >
            <span
              tabIndex={0}
              role={mobile ? 'button' : undefined}
              className={styles.tablePreviewTextClickable}
              style={{ textDecoration: mobile ? 'underline dotted #666' : 'none' }}
              onClick={mobile ? (event) => event.stopPropagation() : undefined}
              onKeyDown={mobile ? (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                event.currentTarget.click();
              } : undefined}
            >{display}</span>
          </Popover>
        );
      },
    },
    {
      title: t('ui.logSize'),
      dataIndex: 'size',
      key: 'size',
      width: 90,
      render: (v) => <Tag className={styles.tableTag}>{formatSize(v)}</Tag>,
    },
    {
      title: t('ui.logActions'),
      key: 'actions',
      width: mobile ? 120 : 130,
      render: (_, log) => (
        <span className={styles.tableActionsCell}>
          <Button size="small" type="primary" onClick={(e) => { e.stopPropagation(); onOpenLog(log.file); }}>
            {t('ui.openLog')}
          </Button>
          <Button size="small" icon={<DownloadOutlined />} title={t('ui.downloadLog')} onClick={(e) => { e.stopPropagation(); onDownloadLog(log.file); }} />
        </span>
      ),
    },
  ], [mobile, selectedLogs, onToggleSelect, onOpenLog, onDownloadLog]);

  return (
    <Table
      size="small"
      dataSource={logs}
      columns={columns}
      rowKey="file"
      pagination={pagination}
      scroll={mobile ? { x: 'max-content', y: 'calc(100vh - 220px)' } : { y: 505 }}
      onRow={(log) => ({
        onClick: () => {
          const checked = !selectedLogs.has(log.file);
          onToggleSelect(log.file, checked);
        },
        style: { cursor: 'pointer' },
      })}
    />
  );
}

export default LogTable;
