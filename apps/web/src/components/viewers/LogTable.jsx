import React, { useMemo, useCallback, useState } from 'react';
import { Table, Checkbox, Button, Tag, Popover } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { replaceUserImageRefs } from '@cxv/core/userImageRefs';
import { formatSize, formatTimestamp } from '../../utils/formatters';
import { ImagePlaceholderIcon } from '../common/ImagePlaceholder';
import ImageLightbox from '../common/ImageLightbox';
import { apiUrl } from '../../utils/apiUrl';
import styles from '../../App.module.css';

const EMPTY_SET = new Set();

function PreviewImage({ file, prompt, image, onPreview }) {
  const src = apiUrl(`/api/log-v2/prompt-image?${new URLSearchParams({ file, prompt, image })}`);
  const [failedSrc, setFailedSrc] = useState(null);
  const label = t('ui.logPreviewImagePlaceholder');
  if (failedSrc === src) return <ImagePlaceholderIcon className={styles.previewImageFallbackIcon} label={label} />;
  return (
    <img src={src} alt={label} className={styles.previewThumb} loading="lazy" decoding="async"
      referrerPolicy="no-referrer" role="button" tabIndex={0}
      onClick={event => { event.stopPropagation(); onPreview(src); }}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        onPreview(src);
      }}
      onError={() => setFailedSrc(src)} />
  );
}

function renderPreviewText(text, archive) {
  const parts = replaceUserImageRefs(text, '[Image]').split('[Image]');
  if (parts.length === 1) return text;
  return parts.flatMap((part, index) => {
    if (index === parts.length - 1) return [part];
    return [part, archive
      ? <PreviewImage key={index} {...archive} image={index} />
      : <ImagePlaceholderIcon key={index} label={t('ui.logPreviewImagePlaceholder')} />];
  });
}

function LogTable({ logs, mobile, selectedLogs = EMPTY_SET, onToggleSelect, onOpenLog, onDownloadLog, pagination = false }) {
  const [lightboxSrc, setLightboxSrc] = useState(null);
  const closePreview = useCallback(() => setLightboxSrc(null), []);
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
      render: (arr, log) => {
        const texts = Array.isArray(arr) ? arr.flatMap((text, prompt) =>
          typeof text === 'string' && text ? [{ text, prompt }] : []) : [];
        if (texts.length === 0) {
          return '—';
        }
        const first = texts[0].text;
        const displayText = (first.length <= 30 && texts.length > 1) ? `${first} | ${texts[1].text}` : first;
        const display = renderPreviewText(displayText);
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
                {texts.map(({ text, prompt }) => (
                  <div key={prompt} className={styles.previewItem}>
                    <pre className={styles.previewText}>{renderPreviewText(text, {
                      file: log.file, prompt, onPreview: setLightboxSrc,
                    })}</pre>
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
    <>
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
      {lightboxSrc && <ImageLightbox src={lightboxSrc} alt={t('ui.logPreviewImagePlaceholder')} zIndex={1300} onClose={closePreview} />}
    </>
  );
}

export default LogTable;
