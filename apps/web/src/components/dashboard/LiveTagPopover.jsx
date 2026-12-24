import { formatContextUsage } from '../../utils/helpers';
import React, { memo, useMemo } from 'react';
import { Popover, Tag } from 'antd';
import { t } from '../../i18n';
import CachePopoverContent from './CachePopoverContent';
import styles from './LiveTagPopover.module.css';

// 静态 overlayInnerStyle 提到模块顶层 const,避免每次 render 创建新字面量。
const POPOVER_OVERLAY_STYLE = {
  background: 'var(--bg-elevated)',
  border: '1px solid var(--border-hover)',
  borderRadius: 8,
  padding: '8px 8px',
};

function LiveTagPopover({
  isLocalLog,
  localLogFile,
  cachePopoverOpen,
  onOpenChange,
  requests,
  toolRequests,
  contextCompactionRequests,
  contextCompactionAnchorEpoch,
  contextPercent,
  contextTokens,
  ctxColor,
  onSkillImported,
  fsSkills,
  memory,
  memoryRefreshing,
  codexMd,
  onOpenMemoryDetail,
  onOpenCodexMd,
  onOpenSkillsModal,
  onRefreshMemory,
  onToolsCatalogOpenChange,
  projectName,
  contextCompactionSuppressed,
  contextCompactionExcludedEpoch,
}) {
  // 用 CSS 变量替代 inline style 字面量,稳定 ctxColor / contextPercent 时 triggerStyle 引用不变。
  const triggerStyle = useMemo(() => ({
    '--ctx-color': ctxColor,
    '--ctx-percent': `${contextPercent ?? 0}%`,
  }), [ctxColor, contextPercent]);

  if (isLocalLog) {
    return (
      <Tag className={`${styles.liveTag} ${styles.liveTagHistory}`}>
        <span className={styles.liveTagText}>{t('ui.historyLog', { file: localLogFile })}</span>
      </Tag>
    );
  }

  return (
    <Popover
      content={cachePopoverOpen ? (
        <CachePopoverContent
          requests={requests}
          toolRequests={toolRequests}
          contextCompactionRequests={contextCompactionRequests}
          contextCompactionAnchorEpoch={contextCompactionAnchorEpoch}
          contextPercent={contextPercent}
          contextTokens={contextTokens}
          fsSkills={fsSkills}
          memory={memory}
          memoryRefreshing={memoryRefreshing}
          codexMd={codexMd}
          onOpenMemoryDetail={onOpenMemoryDetail}
          onOpenCodexMd={onOpenCodexMd}
          onOpenSkillsModal={onOpenSkillsModal}
          onSkillImported={onSkillImported}
          onRefreshMemory={onRefreshMemory}
          onToolsCatalogOpenChange={onToolsCatalogOpenChange}
          contextCompactionSuppressed={contextCompactionSuppressed}
          contextCompactionExcludedEpoch={contextCompactionExcludedEpoch}
        />
      ) : <div className={styles.cachePopoverPlaceholder} />}
      trigger="hover"
      placement="topRight"
      overlayInnerStyle={POPOVER_OVERLAY_STYLE}
      open={cachePopoverOpen}
      onOpenChange={onOpenChange}
    >
      <button
        type="button"
        className={styles.liveTag}
        style={triggerStyle}
        aria-haspopup="dialog"
        aria-expanded={!!cachePopoverOpen}
        aria-label={t('ui.contextManagement')}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!event.repeat) onOpenChange(!cachePopoverOpen);
          } else if (event.key === 'Tab' && cachePopoverOpen) {
            onOpenChange(false);
          }
        }}
      >
        <span className={styles.liveTagFill} />
        <span className={styles.liveTagContent}>
          <span className={styles.liveTagText}>
            {formatContextUsage(contextTokens, contextPercent)}
          </span>
        </span>
      </button>
    </Popover>
  );
}

export default memo(LiveTagPopover);
