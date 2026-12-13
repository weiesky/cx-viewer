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
const TEMPORARY_ID = /^tmp-[0-9a-f]{8,64}$/i;
const TEMPORARY_LINKS_KEY = 'cxv_deepLinkTmpMap';
const TEMPORARY_LINK_TTL = 7 * 24 * 60 * 60 * 1000;
const TEMPORARY_LINK_LIMIT = 50;

function temporarySessionLinks(win, now) {
  try {
    const entries = Object.entries(JSON.parse(win.localStorage.getItem(TEMPORARY_LINKS_KEY)) || {});
    return entries.filter(([id, record]) => TEMPORARY_ID.test(id) && typeof record?.sessionId === 'string' && SESSION_ID.test(record.sessionId)
      && Number.isSafeInteger(record?.ts) && record.ts <= now && now - record.ts < TEMPORARY_LINK_TTL);
  } catch { return []; }
}

export function resolveViewerSessionToken(token, win, now = Date.now()) {
  if (!TEMPORARY_ID.test(token)) return token;
  return new Map(temporarySessionLinks(win, now)).get(token.toLowerCase())?.sessionId || null;
}

function saveTemporarySessionLink(win, token, sessionId, now) {
  const entries = temporarySessionLinks(win, now);
  if (entries.some(([id]) => id === token)) return;
  entries.push([token, { sessionId, ts: now }]);
  entries.sort((a, b) => b[1].ts - a[1].ts);
  try {
    win.localStorage.setItem(TEMPORARY_LINKS_KEY, JSON.stringify(Object.fromEntries(entries.slice(0, TEMPORARY_LINK_LIMIT))));
  } catch { /* A restricted browser can still open the canonical address. */ }
}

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
export function replaceLiveSessionLink(win, sessionId, owner = null, now = Date.now()) {
  if (sessionId != null && (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId))) return;
  const target = new URL(win.location.href);
  const state = win.history.state;
  const isLiveLink = state?.cxvLiveSessionLink === liveSessionStamp(target);
  if (target.searchParams.has('logfile') || (target.hash && !isLiveLink)) return;
  const hasOwner = typeof owner === 'string' && SESSION_ID.test(owner);
  const previous = target.hash.slice(2);
  const sameOwner = hasOwner && state?.cxvSessionLinkOwner === owner;
  let token = sessionId?.toLowerCase() || '';
  if (!token && hasOwner) {
    if (target.hash && sameOwner) return;
    const random = win.crypto.getRandomValues(new Uint8Array(8));
    token = 'tmp-' + Array.from(random, byte => byte.toString(16).padStart(2, '0')).join('');
  } else if (token && sameOwner && TEMPORARY_ID.test(previous)) {
    saveTemporarySessionLink(win, previous, token, now);
  }
  const hash = token ? '#/' + token : '';
  if (target.hash === hash && (state?.cxvSessionLinkOwner ?? null) === (hasOwner ? owner : null)) return;
  target.hash = hash;
  const nextState = { ...state };
  if (hash) nextState.cxvLiveSessionLink = liveSessionStamp(target);
  else delete nextState.cxvLiveSessionLink;
  if (hasOwner) nextState.cxvSessionLinkOwner = owner;
  else delete nextState.cxvSessionLinkOwner;
  win.history.replaceState(nextState, '', target);
}

export function navigateSdkWorkspace(instanceKey) {
  const target = sdkWorkspacePageUrl(window.location.href, instanceKey);
  if (target === window.location.href) return;
  window.history.pushState(null, '', target);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
