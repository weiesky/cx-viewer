export function sdkWorkspacePageUrl(href, instanceKey, { preserveLogfile = false } = {}) {
  const target = new URL(href);
  target.searchParams.delete('resume');
  if (!preserveLogfile) {
    target.searchParams.delete('logfile');
    if (target.hash.startsWith('#/')) target.hash = '';
  }
  if (instanceKey) {
    target.searchParams.set('instance', instanceKey);
    target.searchParams.delete('workspaces');
  } else {
    target.searchParams.delete('instance');
    target.searchParams.set('workspaces', '1');
  }
  return target.href;
}

export function sdkWorkspaceAfterClose(currentInstanceKey, closedInstanceKey, survivorInstanceKey) {
  return currentInstanceKey === closedInstanceKey ? (survivorInstanceKey || null) : undefined;
}

const SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function liveSessionStamp(url) {
  return JSON.stringify([url.searchParams.get('instance'), url.searchParams.get('workspaces'), url.hash]);
}

export function viewerSessionLink(href, historyState) {
  const url = new URL(href);
  return !url.searchParams.get('logfile') && url.hash.startsWith('#/')
    && historyState?.cxvLiveSessionLink !== liveSessionStamp(url) ? url.hash : null;
}

export function sdkWorkspaceScope(href, historyState) {
  const { searchParams } = new URL(href);
  const sessionLink = viewerSessionLink(href, historyState);
  return JSON.stringify([searchParams.get('instance'), searchParams.get('workspaces'), searchParams.get('logfile'),
    sessionLink, sessionLink ? searchParams.get('resume') : null]);
}

// A copied URL opens as an archive. This entry's state keeps a live viewer on
// its own workspace when reloaded, without granting a hash control authority.
export function replaceLiveSessionLink(win, sessionId) {
  if (sessionId != null && (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId))) return;
  const target = new URL(win.location.href);
  const state = win.history.state;
  const isLiveLink = state?.cxvLiveSessionLink === liveSessionStamp(target);
  if (target.searchParams.has('logfile') || (target.hash && !isLiveLink) || (!sessionId && !isLiveLink)) return;
  const hash = sessionId ? '#/' + sessionId.toLowerCase() : '';
  if (target.hash === hash) return;
  target.hash = hash;
  const nextState = { ...state };
  if (hash) nextState.cxvLiveSessionLink = liveSessionStamp(target);
  else delete nextState.cxvLiveSessionLink;
  win.history.replaceState(nextState, '', target);
}

export function navigateSdkWorkspace(instanceKey) {
  const target = sdkWorkspacePageUrl(window.location.href, instanceKey);
  if (target === window.location.href) return;
  window.history.pushState(null, '', target);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
