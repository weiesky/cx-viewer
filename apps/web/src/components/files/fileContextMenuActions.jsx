// Shared execution layer for the context-menu keys built in fileContextMenu.js.
// Both the sidebar (FileExplorer.jsx) and the remote file browser modal
// (FileBrowserModal.jsx) create their menu handlers through this factory, so
// behavior stays identical on both surfaces.
//
// renameMode: 'inline' — sidebar tree; renaming happens in the row label (the
//                        surface keeps its own submitRename; the factory only
//                        calls startEditing).
//             'modal'  — FileBrowserModal rows/cells; rename via Modal.confirm
//                        + Input (the modal has no inline-edit infrastructure).
import React from 'react';
import { Modal, Input, message } from 'antd';
import { t } from '../../i18n';
import { apiUrl, withViewParams, withTargetParams } from '../../utils/apiUrl';
import { copyTextToClipboard } from '../../utils/terminalClipboard';
import { launchWorkspace, isTransportError, canLaunchWorkspace } from '../../utils/workspaceLaunch';
import { extractArchiveErrorKey } from '../../utils/archiveExtractError';
import { reportSwallowed } from '../../utils/errorReport';

// Same Modal.confirm input styling used by the sidebar's new-file/new-dir flows.
const nameInputStyle = {
  background: 'var(--bg-container)',
  borderColor: 'var(--border-primary)',
  color: 'var(--text-secondary)',
  caretColor: 'var(--text-secondary)',
};

// Submit the confirm dialog when Enter is pressed inside the name input.
function confirmOnEnter() {
  document.querySelector('.ant-modal-confirm-btns .ant-btn-primary')?.click();
}

let _newWorkspaceInFlight = false;
let _extractInFlight = false;

async function missingFromParent(url, target, name) {
  const data = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    .then(res => res.ok ? res.json() : null).catch(() => null);
  const entries = target ? data?.entries : data;
  return Array.isArray(entries) && entries.every(entry => typeof entry?.name === 'string' && entry.name !== name);
}

// The UI deadline must not discard a late success. If the response is lost
// entirely, only retry the read, never the destructive request.
function followDelete(request, missing, active, notify) {
  let timer, finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (active()) notify();
  };
  request.then(response => { if (response?.ok) finish(); });
  const delays = [2000, 4000, 8000, 16000, 30000];
  const poll = async () => {
    if (finished || !active()) return;
    if (await missing()) finish();
    else if (!finished && delays.length && active()) timer = setTimeout(poll, delays.shift());
  };
  timer = setTimeout(poll, delays.shift());
}

export function createFileMenuHandler({
  path,            // childPath (node scope) or currentPath (container scope; '' = root)
  name,            // item.name (node scope) or '' (container scope)
  isDir,
  renameMode,      // 'inline' | 'modal' (node scope only)
  startEditing,    // inline rename entry point (node scope, renameMode 'inline')
  onFileRenamed,   // (oldPath|null, newPath|null) post-mutation notification
  onAttachToChat,
  onInsertPathToChat,
  onLaunchWorkspace,
  isActive = () => true,
  isViewActive = isActive, // A sidebar row may disappear before its delete response arrives.
  project, instance, target,
  onDownload,      // optional; the modal passes its downloadFile helper
}) {
  // Freeze the existing exact-instance API URLs before a static confirm modal
  // can outlive its workspace subtree. Late confirmation must never target the new view.
  const fileUrl = route => apiUrl(withViewParams(withTargetParams('/api/' + (target ? 'target-' : '') + route, target), { project, instance }));
  const urls = Object.fromEntries(['reveal-file', 'open-project-dir', 'open-terminal', 'resolve-path',
    'rename-file', 'create-file', 'create-dir', 'delete-file', 'files', 'extract-archive'].map(name => [name, fileUrl(name)]));
  const downloadUrl = apiUrl(withViewParams(withTargetParams(`/api/download-file?path=${encodeURIComponent(path)}`, target), { project, instance }));
  const workspacesUrl = apiUrl('/api/workspaces');
  return ({ key }) => {
    switch (key) {
      case 'reveal':
        // Root container uses the OS call without a path (open-project-dir takes
        // no body and never 400s on ''); any real path uses reveal-file.
        fetch(urls[target || path ? 'reveal-file' : 'open-project-dir'], {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          ...(target || path ? { body: JSON.stringify({ path }) } : {}),
        }).catch(() => {});
        break;
      case 'openTerminal':
        fetch(urls['open-terminal'], {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        }).catch(() => {});
        break;
      case 'copyPath':
        fetch(urls['resolve-path'], {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        })
          .then(r => r.json())
          .then(data => {
            if (data.fullPath) {
              // copyTextToClipboard falls back to a hidden textarea +
              // execCommand('copy') on non-secure origins (LAN HTTP) where
              // navigator.clipboard is undefined — the remote case this menu
              // primarily serves. Success toast only on actual success.
              copyTextToClipboard(data.fullPath)
                .then(ok => { if (ok) message.success(t('ui.copied')); })
                .catch(() => {});
            }
          })
          .catch(() => {});
        break;
      case 'attachToChat':
        onAttachToChat?.(path);
        break;
      case 'insertPathToChat':
        onInsertPathToChat?.(path);
        break;
      case 'extractArchive': {
        // Defense in depth: the builder already hides this item in target mode,
        // but guard here too so a future call site can't POST the project route
        // with a target-relative path.
        if (target || isDir || !isActive()) break;
        // One extraction at a time per page: a double click must not fire a
        // second request that fails on the first one's output (same re-entrancy
        // concern as newWorkspace above).
        if (_extractInFlight) break;
        _extractInFlight = true;
        // Server extracts the zip next to itself and refuses to overwrite:
        // any conflict aborts with 409 + conflicts[] (zip-relative paths).
        const hide = message.loading(t('ui.contextMenu.extracting'), 0);
        return fetch(urls['extract-archive'], {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        })
          .then(async r => {
            const d = await r.json().catch((parseErr) => { reportSwallowed('fileMenu.extractArchive.json', parseErr); return {}; });
            if (r.ok && d.ok) {
              message.success(t('ui.contextMenu.extractDone', { count: d.files }));
              // (null, null): refresh the listing only — must not remap or close
              // the ArchivePreview the user may currently have open on this zip.
              if (isActive()) onFileRenamed?.(null, null);
              return;
            }
            throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { code: d.code, conflicts: d.conflicts, totalConflicts: d.totalConflicts, httpStatus: r.status });
          })
          .catch(err => {
            // Expected, user-explainable failures (conflict, encrypted, too
            // large, invalid zip) are already surfaced via a localized toast —
            // don't also log them. Only report genuinely unexpected ones
            // (transport failure, non-JSON body, 5xx, unknown code).
            const expected = err.conflicts?.length || (err.code && extractArchiveErrorKey(err.code));
            if (!expected) reportSwallowed('fileMenu.extractArchive', err);
            if (err.conflicts?.length) {
              message.error(t('ui.contextMenu.extractConflict', { name: err.conflicts[0], count: err.totalConflicts || err.conflicts.length }));
              return;
            }
            const key = extractArchiveErrorKey(err.code);
            message.error(key ? t(key) : t('ui.contextMenu.extractFailed', { error: err.message }));
          })
          .finally(() => { _extractInFlight = false; hide(); });
      }
      case 'newWorkspace': {
        // Current-root forceNew is deferred with D2; only ordinary child folders.
        if (!path || !isDir || !onLaunchWorkspace || target || !canLaunchWorkspace() || !isActive()) break;
        if (_newWorkspaceInFlight) break;
        _newWorkspaceInFlight = true;
        const guardTimer = setTimeout(() => { _newWorkspaceInFlight = false; }, 30000);
        const hide = message.loading(t('ui.contextMenu.newWorkspaceLaunching'), 0);
        return Promise.all([
          fetch(urls['resolve-path'], {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
          }).then(r => r.json()),
          fetch(workspacesUrl).then(r => {
            if (!r.ok) { reportSwallowed('fileMenu.newWorkspace.probe', new Error(`HTTP ${r.status}`)); return null; }
            return r.json();
          }).catch(err => { reportSwallowed('fileMenu.newWorkspace.probe', err); return null; }),
        ]).then(async ([resolved, list]) => {
          if (!isActive()) return;
          if (!resolved?.fullPath) throw new Error(resolved?.error || 'resolve failed');
          const fullPath = resolved.fullPath;
          const known = list?.workspaces?.find(w => w.path === fullPath);
          const { openedElsewhere, ...data } = await launchWorkspace(fullPath, { logCount: known?.logCount || 0 });
          if (!openedElsewhere && isActive()) onLaunchWorkspace({ ...data, path: fullPath });
        }).catch(err => {
          if (!isActive()) return;
          const detail = isTransportError(err) ? t('ui.workspaces.launchFailed') : err.message;
          message.error(t('ui.contextMenu.newWorkspaceFailed', { error: detail }));
        }).finally(() => { clearTimeout(guardTimer); _newWorkspaceInFlight = false; hide(); });
      }
      case 'download': {
        if (onDownload) { onDownload(path, name); break; }
        // Browser-native download via an attachment endpoint. apiUrl carries
        // base path + ?token=.
        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        break;
      }
      case 'rename': {
        if (renameMode === 'inline') { startEditing?.(); break; }
        const inputId = `cxv-rename-${Date.now()}`;
        Modal.confirm({
          title: t('ui.contextMenu.rename'),
          content: (
            <Input id={inputId} autoFocus defaultValue={name} style={nameInputStyle} onPressEnter={confirmOnEnter} />
          ),
          okText: t('ui.contextMenu.rename'),
          // Failure throws → antd Modal.confirm keeps the dialog open for retry
          // (same pattern as newFile/newDir).
          onOk: async () => {
            const input = document.getElementById(inputId);
            const newName = (input?.value || '').trim();
            if (!newName || newName === name) return;
            let errMsg;
            try {
              const r = await fetch(urls['rename-file'], {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ oldPath: path, newName }),
              });
              const d = await r.json();
              if (r.ok) { if (onFileRenamed) onFileRenamed(path, d.newPath); return; }
              errMsg = d?.error || `HTTP ${r.status}`;
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.renameFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      }
      case 'newFile': {
        const inputId = `cxv-newfile-${Date.now()}`;
        Modal.confirm({
          title: t('ui.contextMenu.newFile'),
          content: (
            <Input id={inputId} autoFocus placeholder={t('ui.contextMenu.newFilePlaceholder')} style={nameInputStyle} onPressEnter={confirmOnEnter} />
          ),
          okText: t('ui.contextMenu.newFile'),
          onOk: async () => {
            const input = document.getElementById(inputId);
            const newName = (input?.value || '').trim();
            if (!newName) throw new Error('Empty filename');
            let errMsg;
            try {
              const r = await fetch(urls['create-file'], {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dirPath: path, name: newName }),
              });
              // Use the server's returned path (like rename uses d.newPath):
              // client-side reconstruction diverges if the server normalizes.
              const d = await r.json();
              if (r.ok) { if (onFileRenamed) onFileRenamed(null, d.path); return; }
              errMsg = d?.error || `HTTP ${r.status}`;
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.contextMenu.createFileFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      }
      case 'newDir': {
        const inputId = `cxv-newdir-${Date.now()}`;
        Modal.confirm({
          title: t('ui.contextMenu.newDir'),
          content: (
            <Input id={inputId} autoFocus placeholder={t('ui.contextMenu.newDirPlaceholder')} style={nameInputStyle} onPressEnter={confirmOnEnter} />
          ),
          okText: t('ui.contextMenu.newDir'),
          onOk: async () => {
            const input = document.getElementById(inputId);
            const newName = (input?.value || '').trim();
            if (!newName) throw new Error('Empty dir name');
            let errMsg;
            try {
              const r = await fetch(urls['create-dir'], {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dirPath: path, name: newName }),
              });
              // Use the server's returned path (like rename uses d.newPath):
              // client-side reconstruction diverges if the server normalizes.
              const d = await r.json();
              if (r.ok) { if (onFileRenamed) onFileRenamed(null, d.path); return; }
              errMsg = d?.error || `HTTP ${r.status}`;
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.contextMenu.createDirFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      }
      case 'delete':
        Modal.confirm({
          title: isDir ? t('ui.contextMenu.deleteDirConfirm', { name }) : t('ui.contextMenu.deleteConfirm', { name }),
          okType: 'danger',
          okText: t('ui.contextMenu.delete'),
          onOk: async () => {
            const active = () => isViewActive() && fileUrl('delete-file') === urls['delete-file'];
            const notify = () => onFileRenamed?.(path, null);
            const request = fetch(urls['delete-file'], {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path }),
              signal: AbortSignal.timeout(120000),
            }).catch(() => null);
            let timer;
            const deadline = new Promise(resolve => { timer = setTimeout(resolve, 15000); });
            const r = await Promise.race([request, deadline]);
            clearTimeout(timer);
            if (!active()) return;
            if (r?.ok) { notify(); return; }
            if (!r || r.status === 404 || r.status === 408 || r.status >= 500) {
              const parent = path.substring(0, path.lastIndexOf('/'));
              const listUrl = urls.files + (urls.files.includes('?') ? '&' : '?') + 'path=' + encodeURIComponent(parent);
              const missing = () => missingFromParent(listUrl, target, name);
              const removed = await missing();
              if (!active()) return;
              if (removed) { notify(); return; }
              if (!r || r.status === 408 || r.status === 502 || r.status === 504) {
                followDelete(request, missing, active, notify);
              }
              onFileRenamed?.(null, null);
              message.warning(t('ui.contextMenu.deleteUnconfirmed', { name }));
              return;
            }
            const data = await r.json().catch(() => null);
            const error = data?.error || `HTTP ${r.status}`;
            message.error(t('ui.contextMenu.deleteFailed', { error }));
            throw new Error(error);
          },
        });
        break;
    }
  };
}
