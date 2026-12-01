// Shared picker/menu launcher. Codex continuation and native owner metadata
// retain the existing workspace contract; same-cwd forceNew is not enabled.
import { apiUrl } from './apiUrl.js';
import { buildWorkspaceCodexArgs } from '@cxv/core/cli-args';

export function isTransportError(err) {
  return err instanceof TypeError || !err?.message || err.message.startsWith('HTTP ');
}

export function canLaunchWorkspace() {
  return !window.tabBridge || typeof (window.electronAPI?.launchWorkspace || window.tabBridge.launchWorkspace) === 'function';
}

export async function launchWorkspace(path, { logCount = 0 } = {}) {
  if (!canLaunchWorkspace()) throw new TypeError('Workspace launch bridge unavailable');
  const extraArgs = buildWorkspaceCodexArgs({ resumeLast: logCount > 0 });
  const ipcLaunch = window.electronAPI?.launchWorkspace || window.tabBridge?.launchWorkspace;
  if (ipcLaunch) {
    // A renderer tab must open through main rather than re-root its own worker.
    ipcLaunch(path, extraArgs);
    return { openedElsewhere: true };
  }
  const res = await fetch(apiUrl('/api/workspaces/launch'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, extraArgs }),
  });
  const data = await res.json().catch(() => null);
  if (!data || !res.ok || data.error) throw new Error(data?.error || `HTTP ${res.status}`);
  // sdkMode/ptyMode and instanceKey are needed by the existing native navigator.
  return { ...data, openedElsewhere: false };
}
