import React, { useState, useEffect, useId } from 'react';
import ReactDOM from 'react-dom';
import { Modal, Button, Input, Radio, Select, Tag, message } from 'antd';
import { EditOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { isMobile, isPad } from '../../env';
import { BLUR_MASK_STYLE } from '../../utils/modalMask';
import ConceptHelp from '../common/ConceptHelp';
import styles from './ProxyModal.module.css';
import appStyles from '../../App.module.css';
import MobileDrawerCloseButton from '../mobile/MobileDrawerCloseButton';

// 代理热切换 Modal —— PC + mobile 共用。
// 风格:半受控(proxyProfiles/activeProxyId 是父级跨组件共享数据 → props 注入;
// editingProxy/editForm 仅本 modal 用 → 内部 state)。受控风格判定原则见 PluginModal.jsx 头注释。
// 不持有 proxy 数据本身（来自 AppBase state，通过 props 注入）；
// 只持有交互 state：editingProxy（'__new__' / id / null）+ editForm（name/baseURL/apiKey/activeModel/effort）。
// open false→true / true→false 双向重置 editingProxy 与 editForm,避免重开残留上次表单。
//
// 删除确认改为受控 Modal（deleteConfirmTarget state）替代 Modal.confirm —— 后者 portal 到 body
// 不受父 modal 关闭联动控制 (defensive review P2-2),且在 mobile zoom:0.6 容器下不缩放。
const EMPTY_FORM = {
  name: '', baseURL: '', apiKey: '', effort: '',
  activeModel: '', wireApi: 'responses',
};

// OpenAI Responses reasoning.effort 可选值；空串 = 不注入，透传原始请求。
const EFFORT_OPTIONS = ['low', 'medium', 'high', 'xhigh', 'max'];

// profile 行/标签展示的代表模型；兼容早期从 cc-viewer 迁移来的 ANTHROPIC_* 字段。
export { profileDisplayModel } from '../../utils/proxyProfileDisplay';
import { profileDisplayModel } from '../../utils/proxyProfileDisplay';

export default function ProxyModal({
  open,
  onClose,
  proxyProfiles,
  activeProxyId,
  proxyRoles,
  proxyOfficialDefault,
  proxyRoleRouting,
  proxyProfilesLoadError,
  defaultConfig,
  onProxyProfileChange,
}) {
  const [editingProxy, setEditingProxy] = useState(null);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState(null);
  const [pending, setPending] = useState(false);
  const roleId = useId();

  // open 变化时 reset 表单状态 + 删除确认。等价于原 AppHeader.jsx:1935 onCancel 里 setState({editingProxy:null})
  useEffect(() => {
    if (!open) {
      setEditingProxy(null);
      setEditForm(EMPTY_FORM);
      setDeleteConfirmTarget(null);
    }
  }, [open]);

  const profiles = proxyProfiles || [];
  const activeId = activeProxyId || 'max';
  const roles = proxyRoles || { subagent: 'follow' };
  const hideRoles = activeId === 'max' && proxyOfficialDefault !== false;
  const canAssign = proxyRoleRouting?.supported === true;
  const sessionScope = proxyRoleRouting?.sessionScope ? { scope: 'session' } : {};
  const mainProfile = profiles.find(p => p.id === activeId);
  const followLabel = t('ui.proxy.followMainResolved', { name: mainProfile?.name || 'Default' });
  const subagentValue = roles.subagent === 'max' || profiles.some(p => p.id === roles.subagent)
    ? roles.subagent : 'follow';

  // setEditForm 必须用 prev callback,否则多字段会被单字段更新覆盖丢字段
  const updateField = (field, value) => {
    setEditForm(prev => ({ ...prev, [field]: value }));
  };

  const handleStartEdit = (p) => {
    setEditingProxy(p.id);
    setEditForm({
      name: p.name || '',
      baseURL: p.baseURL || '',
      apiKey: p.apiKey || '',
      effort: p.effort || '',
      activeModel: profileDisplayModel(p),
      wireApi: p.wireApi || 'responses',
    });
  };

  const handleStartNew = () => {
    setEditingProxy('__new__');
    setEditForm(EMPTY_FORM);
  };

  const handleCancelEdit = () => {
    if (pending) return;
    setEditingProxy(null);
  };

  // 删除确认改受控 Modal:点击删除按钮 → 弹确认 modal,父 modal 关时联动关闭
  const handleDeleteProxy = (p) => {
    setDeleteConfirmTarget(p);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirmTarget || pending) return;
    const newProfiles = profiles.filter(x => x.id !== deleteConfirmTarget.id);
    const newActive = activeId === deleteConfirmTarget.id ? 'max' : activeId;
    setPending(true);
    try {
      if (await onProxyProfileChange({ ...sessionScope, active: newActive, profiles: newProfiles,
        ...(canAssign && roles.subagent === deleteConfirmTarget.id ? { roles: { subagent: 'follow' } } : {}) })) setDeleteConfirmTarget(null);
    } finally { setPending(false); }
  };

  const handleDeleteCancel = () => {
    if (pending) return;
    setDeleteConfirmTarget(null);
  };

  const handleActivate = async (p) => {
    if ((p.id === activeId && !proxyProfilesLoadError) || pending) return;
    setPending(true);
    try { await onProxyProfileChange({ ...sessionScope, active: p.id, profiles }); }
    finally { setPending(false); }
  };

  const handleSetGlobalDefault = async () => {
    if (pending) return;
    setPending(true);
    try {
      if (await onProxyProfileChange({ scope: 'global', active: activeId, profiles })) {
        message.success(t('ui.proxy.globalDefaultSet'));
      }
    } finally { setPending(false); }
  };

  const handleRoleChange = async (role, value) => {
    if (pending || !canAssign) return;
    setPending(true);
    try { await onProxyProfileChange({ ...sessionScope, active: activeId, profiles, roles: { [role]: value } }); }
    finally { setPending(false); }
  };

  const handleSave = async () => {
    if (pending) return;
    if (!editForm.name?.trim() || !editForm.baseURL?.trim() || !editForm.apiKey?.trim()) {
      message.warning(t('ui.proxy.requiredFields'));
      return;
    }
    const updated = {
      id: editingProxy === '__new__' ? `proxy_${Date.now()}` : editingProxy,
      name: editForm.name.trim(),
      baseURL: editForm.baseURL.trim(),
      apiKey: editForm.apiKey.trim(),
      effort: editForm.effort || '',
      activeModel: (editForm.activeModel || '').trim(),
      wireApi: editForm.wireApi || 'responses',
    };
    let newProfiles;
    if (editingProxy === '__new__') {
      newProfiles = [...profiles, updated];
    } else {
      // 直接以 updated 覆盖，顺带清掉从 cc-viewer 迁移来的旧模型字段。
      newProfiles = profiles.map(p => p.id === editingProxy ? { ...updated, id: p.id } : p);
    }
    setPending(true);
    try {
      if (await onProxyProfileChange({ ...sessionScope, active: activeId, profiles: newProfiles })) setEditingProxy(null);
    } finally { setPending(false); }
  };

  const titleNode = (
    <span>
      {t('ui.proxySwitch')}{' '}
      <ConceptHelp doc="ProxySwitch" zIndex={1100} />
    </span>
  );

  const showThirdPartyWarning = activeId !== 'max';

  const globalDefault = sessionScope.scope && (
    <Button size="small" className={styles.globalDefaultBtn} onClick={handleSetGlobalDefault}
      disabled={pending || !!proxyProfilesLoadError}>{t('ui.proxy.setGlobalDefault')}</Button>
  );

  const bodyNode = (
    <div>
      {showThirdPartyWarning && <div className={styles.proxyWarning}>⚠️ {t('ui.proxy.thirdPartyWarning')}</div>}
      {hideRoles && globalDefault && <div className={styles.globalDefaultRow}>{globalDefault}</div>}
      {!hideRoles && (
        <div className={styles.roleAssignSection}>
          <div className={styles.roleAssignTitleRow}>
            <div className={styles.roleAssignTitle}>{t('ui.proxy.assignmentTitle')}</div>
            {globalDefault}
          </div>
          {!canAssign && <div className={styles.proxyEditHint} role="status">{t('ui.proxy.roleUnavailable')}</div>}
          <div className={styles.roleAssignRow}>
            <label htmlFor={`${roleId}-main`}>{t('ui.proxy.roleMain')}</label>
            <Select
              size="small"
              className={styles.fullWidthSelect}
              id={`${roleId}-main`}
              aria-label={t('ui.proxy.roleMain')}
              disabled={pending || !!proxyProfilesLoadError}
              value={activeId}
              onChange={id => handleActivate({ id })}
            >
              {profiles.map(p => <Select.Option key={p.id} value={p.id}>{p.name}</Select.Option>)}
            </Select>
          </div>
          {['subagent'].map(role => (
            <div className={styles.roleAssignRow} key={role}>
              <label htmlFor={`${roleId}-subagent`}>{t('ui.proxy.roleSubagent')}</label>
              <Select
                size="small"
                className={styles.fullWidthSelect}
                id={`${roleId}-subagent`}
                aria-label={t('ui.proxy.roleSubagent')}
                disabled={pending || !canAssign || !!proxyProfilesLoadError}
                value={subagentValue}
                onChange={v => handleRoleChange(role, v)}
              >
                <Select.Option value="follow">{followLabel}</Select.Option>
                {profiles.map(p => <Select.Option key={p.id} value={p.id}>{p.name}</Select.Option>)}
              </Select>
            </div>
          ))}
        </div>
      )}
      <div className={styles.proxyList}>
          {profiles.map(p => (
            <div key={p.id} className={`${styles.proxyItem} ${p.id === activeId ? styles.proxyItemActive : ''}`}>
              <div className={styles.proxyItemMain} onClick={() => !pending && handleActivate(p)}>
                <Radio checked={p.id === activeId} style={{ marginRight: 8 }} />
                <div className={styles.proxyItemInfo}>
                  <div className={styles.proxyItemNameRow}>
                    <span className={styles.proxyItemName}>{p.name}</span>
                    {p.id === 'max' && <Tag className={styles.proxyBuiltinTag}>{t('ui.proxy.builtin')}</Tag>}
                    {!hideRoles && p.id === activeId && <Tag className={styles.proxyRoleBadge}>{t('ui.proxy.badgeMain')}</Tag>}
                    {!hideRoles && canAssign && roles.subagent === p.id && <Tag className={styles.proxyRoleBadge}>{t('ui.proxy.badgeSubagent')}</Tag>}
                  </div>
                  {p.id === 'max' && defaultConfig && (
                    <div className={styles.proxyItemDetail}>
                      {(() => { try { return new URL(defaultConfig.origin).host; } catch { return defaultConfig.origin; } })()}
                      {defaultConfig.authType ? ` · ${defaultConfig.authType}` : ''}
                      {defaultConfig.apiKey ? ` · ${defaultConfig.apiKey}` : ''}
                      {defaultConfig.model ? ` · ${defaultConfig.model}` : ''}
                    </div>
                  )}
                  {p.id !== 'max' && p.baseURL && (
                    <div className={styles.proxyItemDetail}>
                      {(() => { try { return new URL(p.baseURL).host; } catch { return p.baseURL; } })()}
                      {profileDisplayModel(p) ? ` · ${profileDisplayModel(p)}` : ''}
                      {p.wireApi ? ` · ${p.wireApi}` : ''}
                      {p.effort ? ` · effort: ${p.effort}` : ''}
                    </div>
                  )}
                </div>
              </div>
              {p.id !== 'max' && (
                <div className={styles.proxyItemActions}>
                  <Button disabled={pending} type="text" size="small" icon={<EditOutlined />} onClick={() => handleStartEdit(p)} />
                  <Button disabled={pending} type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => handleDeleteProxy(p)} />
                </div>
              )}
            </div>
          ))}
        </div>

        <Button disabled={pending} block type="dashed" icon={<PlusOutlined />} style={{ marginTop: 12 }} onClick={handleStartNew}>
          {t('ui.proxy.addProxy')}
        </Button>
      </div>
  );

  // 编辑/新增表单 —— 二级弹窗(独立 Modal,浮于主弹窗之上),不再内联挤在列表下方。
  // 受控:open 绑定 editingProxy;父关时由 useEffect 联动重置 editingProxy → 一并关闭。
  const editModal = (
    <Modal
      title={editingProxy === '__new__' ? t('ui.proxy.addProxy') : t('ui.proxy.editProxy')}
      open={editingProxy !== null}
      onCancel={handleCancelEdit}
      closable={!pending}
      maskClosable={!pending}
      keyboard={!pending}
      onOk={handleSave}
      confirmLoading={pending}
      okText={t('ui.proxy.save')}
      cancelText={t('ui.proxy.cancel')}
      styles={{ body: isMobile ? { zoom: 0.6 } : {} }}
    >
      <div className={styles.proxyEditRow}>
        <label>{t('ui.proxy.name')} <span className={styles.proxyRequired}>*</span></label>
        <Input size="small" value={editForm.name} onChange={e => updateField('name', e.target.value)} />
      </div>
      <div className={styles.proxyEditRow}>
        <label>{t('ui.proxy.baseURL')} <span className={styles.proxyRequired}>*</span></label>
        <Input size="small" value={editForm.baseURL} onChange={e => updateField('baseURL', e.target.value)} placeholder="https://api.example.com" />
      </div>
      <div className={styles.proxyEditRow}>
        <label>{t('ui.proxy.apiKey')} <span className={styles.proxyRequired}>*</span></label>
        <Input.Password size="small" value={editForm.apiKey} onChange={e => updateField('apiKey', e.target.value)} placeholder="sk-..." />
      </div>
      <div className={styles.proxyEditDivider} />
      <div className={styles.proxyEditRow}>
        <label>{t('ui.proxy.protocol')}</label>
        <Select size="small" className={styles.fullWidthSelect} value={editForm.wireApi} onChange={v => updateField('wireApi', v)}>
          <Select.Option value="responses">{t('ui.proxy.protocol.responses')}</Select.Option>
          <Select.Option value="chat-completions">{t('ui.proxy.protocol.chat')}</Select.Option>
        </Select>
      </div>
      {editForm.wireApi === 'chat-completions' && (
        <div className={styles.proxyEditHint}>{t('ui.proxy.chatLimitHint')}</div>
      )}
      <div className={styles.proxyEditRow}>
        <label>{t('ui.proxy.activeModel')}</label>
        <Input size="small" value={editForm.activeModel} onChange={e => updateField('activeModel', e.target.value)} placeholder="gpt-5.4" />
      </div>
      <div className={styles.proxyEditHint}>{t('ui.proxy.modelMapHint')}</div>
      <div className={styles.proxyEditRow}>
        <label>{t('ui.proxy.effort')}</label>
        <Select size="small" className={styles.fullWidthSelect} value={editForm.effort || ''} onChange={v => updateField('effort', v)} allowClear onClear={() => updateField('effort', '')}>
          <Select.Option value="">{t('ui.proxy.effortDefault')}</Select.Option>
          {EFFORT_OPTIONS.map(e => (
            <Select.Option key={e} value={e}>{`effort: ${e}`}</Select.Option>
          ))}
        </Select>
      </div>
    </Modal>
  );

  const deleteConfirmModal = (
    /* 受控 Modal,父关时通过 useEffect 联动关闭,避免孤儿态 */
    <Modal
      title={t('ui.proxy.deleteProxy')}
      open={deleteConfirmTarget !== null}
      onCancel={handleDeleteCancel}
      closable={!pending}
      maskClosable={!pending}
      keyboard={!pending}
      onOk={handleDeleteConfirm}
      confirmLoading={pending}
      okText={t('ui.common.confirmYes')}
      cancelText={t('ui.common.confirmCancel')}
      okType="danger"
      styles={{ body: isMobile ? { zoom: 0.6 } : {} }}
    >
      {deleteConfirmTarget && t('ui.proxy.deleteConfirm', { name: deleteConfirmTarget.name })}
    </Modal>
  );

  if (isMobile) {
    const drawer = (
      <>
        <div className={`${appStyles.mobileDrawerOverlay} ${open ? appStyles.mobileDrawerOverlayVisible : ''}`}
          inert={!open ? '' : undefined} aria-hidden={!open}>
          <div className={appStyles.mobileLogMgmtHeader}>
            <span className={appStyles.mobileLogMgmtTitle}>{titleNode}</span>
            <MobileDrawerCloseButton onClose={() => { if (!pending) onClose(); }} />
          </div>
          <div className={appStyles.mobileDrawerInner}>
            <div className={styles.proxyModalScroll}>
              {bodyNode}
            </div>
          </div>
        </div>
        {editModal}
        {deleteConfirmModal}
      </>
    );
    return isPad ? ReactDOM.createPortal(drawer, document.body) : drawer;
  }

  return (
    <>
      <Modal
        title={titleNode}
        open={open}
        onCancel={() => { if (!pending) onClose(); }}
        closable={!pending}
        maskClosable={!pending}
        keyboard={!pending}
        footer={null}
        width={520}
        styles={{ body: isMobile ? { zoom: 0.6 } : {}, mask: BLUR_MASK_STYLE }}
      >
        {bodyNode}
      </Modal>
      {editModal}
      {deleteConfirmModal}
    </>
  );
}
