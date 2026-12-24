import { flushSync } from 'react-dom';
import React, { useEffect, useRef, useState } from 'react';
import { SettingsProvider } from '../../contexts/SettingsContext';
import { sdkWorkspaceScope } from '../../utils/sdkWorkspaceNavigation';

// The SDK scopes HTTP/SSE/WS and config reads to the URL at initialization.
// Reuse their existing mount/unmount boundary when the viewed instance changes;
// server-owned sessions and scratch processes remain alive independently.
export default function WorkspaceRoot({ children }) {
  const [scope, setScope] = useState(() => sdkWorkspaceScope(window.location.href, window.history.state));
  const approvalDismissals = useRef(new Map()).current;
  // Keep just the most recent tab strip above the scoped transport boundary.
  // Never carry a transcript, preferences, approval handlers or sockets across.
  const registry = useRef(null);
  const workspaceLayoutRef = useRef({ viewMode: 'chat', scrollLeft: 0 });
  useEffect(() => {
    const changed = () => flushSync(() => setScope(sdkWorkspaceScope(window.location.href, window.history.state)));
    window.addEventListener('popstate', changed);
    window.addEventListener('hashchange', changed);
    return () => {
      window.removeEventListener('popstate', changed);
      window.removeEventListener('hashchange', changed);
    };
  }, []);
  const [instance, picker, logfile, sessionLink] = JSON.parse(scope);
  const liveSdkView = !!instance && !logfile && !sessionLink;
  const target = liveSdkView && !picker && registry.current?.sessions.find(row => row.instanceKey === instance);
  const rememberTabs = ({ sessions, sdkMode, ptyMode }) => {
    if (scope !== sdkWorkspaceScope(window.location.href, window.history.state)) return;
    if (!Array.isArray(sessions) || (!sdkMode && !ptyMode)) return;
    registry.current = {
      sdkMode: !!sdkMode, ptyMode: !!ptyMode,
      sessions: sessions.map(({ instanceKey, projectName, cwd, busy }) => ({ instanceKey, projectName, cwd, busy })),
    };
  };
  const rememberDismissals = ids => {
    if (!liveSdkView) return;
    const copy = new Set([...ids].filter(id => typeof id === 'string' && /^(ask|ptyPlan):/.test(id)).slice(0, 256));
    approvalDismissals.delete(scope);
    if (copy.size) approvalDismissals.set(scope, copy);
    if (approvalDismissals.size > 64) approvalDismissals.delete(approvalDismissals.keys().next().value);
  };
  // Preserve only UI IDs across the existing keyed teardown. Pending approval
  // data and action closures must always come from the new instance's replay.
  const view = React.isValidElement(children) ? React.cloneElement(children, {
    initialWorkspace: target ? { ...registry.current, target, viewMode: workspaceLayoutRef.current.viewMode } : undefined,
    workspaceLayoutRef,
    onWorkspaceTabsChange: rememberTabs,
    initialApprovalDismissedIds: liveSdkView ? approvalDismissals.get(scope) : undefined,
    onApprovalDismissedIdsChange: rememberDismissals,
    onForgetApprovalDismissals: () => approvalDismissals.delete(scope),
  }) : children;
  return <SettingsProvider key={scope}>{view}</SettingsProvider>;
}
