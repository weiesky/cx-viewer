import test from 'node:test';
import assert from 'node:assert/strict';
import { sdkWorkspaceAfterClose, sdkWorkspacePageUrl, sdkWorkspaceScope, viewerSessionLink, replaceLiveSessionLink, resolveViewerSessionToken } from '../src/utils/sdkWorkspaceNavigation.js';

test('workspace navigation preserves login/base path but leaves old history and selector mode', () => {
  const page = new URL(sdkWorkspacePageUrl('https://viewer.example/base/?token=secret&instance=a&workspaces=1&logfile=old&resume=1', 'b'));
  assert.equal(page.pathname, '/base/');
  assert.equal(page.searchParams.get('token'), 'secret');
  assert.equal(page.searchParams.get('instance'), 'b');
  assert.equal(page.searchParams.has('workspaces'), false);
  assert.equal(page.searchParams.has('logfile'), false);
  assert.equal(page.searchParams.has('resume'), false);
  const canonical = new URL(sdkWorkspacePageUrl('https://viewer.example/base/?logfile=history', 'a', { preserveLogfile: true }));
  assert.equal(canonical.searchParams.get('logfile'), 'history');
  const shared = new URL(sdkWorkspacePageUrl('https://viewer.example/base/#/previous-session', 'b'));
  assert.equal(shared.searchParams.get('instance'), 'b');
  assert.equal(shared.hash, '');
});

test('opening the workspace picker does not select or stop a resident session', () => {
  const page = new URL(sdkWorkspacePageUrl('http://viewer.example/?token=secret&instance=a', null));
  assert.equal(page.searchParams.get('workspaces'), '1');
  assert.equal(page.searchParams.has('instance'), false);
  assert.equal(page.searchParams.get('token'), 'secret');
});

test('closing a background tab never navigates the current browser to another workspace', () => {
  assert.equal(sdkWorkspaceAfterClose('a', 'b', 'c'), undefined);
  assert.equal(sdkWorkspaceAfterClose(null, 'a', 'b'), undefined);
  assert.equal(sdkWorkspaceAfterClose('a', 'a', 'b'), 'b');
  assert.equal(sdkWorkspaceAfterClose('a', 'a', null), null);
});

test('view identity includes exact instances, selector and archive but excludes a login token rotation', () => {
  const scope = sdkWorkspaceScope('https://viewer.example/base/?instance=a&token=old');
  assert.equal(scope, sdkWorkspaceScope('https://viewer.example/base/?instance=a&token=new'));
  for (const search of ['instance=b', 'workspaces=1', 'instance=a&logfile=archive']) {
    assert.notEqual(scope, sdkWorkspaceScope(`https://viewer.example/base/?${search}`));
  }
});

test('session hashes are distinct view identities only when no archive file is explicit', () => {
  const scope = (url) => sdkWorkspaceScope(`https://viewer.example/base/${url}`);
  assert.notEqual(scope('#/first'), scope('#/second'));
  assert.notEqual(scope(''), scope('#/first'));
  assert.notEqual(scope('?resume=1#/first'), scope('#/first'));
  assert.equal(scope('?logfile=exact#/first'), scope('?logfile=exact#/second'));
  assert.equal(scope('#details'), scope(''));
});


test('a published live hash retains its resident view only within the originating history entry', () => {
  const sessionId = '1ab12345-1111-7111-8111-111111111111';
  const location = { href: 'https://viewer.example/base/?instance=owner&token=login' };
  const history = {
    state: { existing: true },
    replaceState(state, _, url) { this.state = state; location.href = url.href; },
  };
  const win = { location, history };
  const scope = sdkWorkspaceScope(location.href, history.state);
  replaceLiveSessionLink(win, sessionId);
  const liveUrl = new URL(location.href);
  assert.equal(liveUrl.hash, '#/' + sessionId);
  assert.equal(liveUrl.searchParams.get('token'), 'login');
  assert.equal(history.state.existing, true);
  assert.equal(sdkWorkspaceScope(location.href, history.state), scope);
  assert.equal(viewerSessionLink(location.href, history.state), null);
  assert.equal(viewerSessionLink(location.href), '#/' + sessionId);
  assert.equal(viewerSessionLink(location.href.replace('instance=owner', 'instance=sibling'), history.state), '#/' + sessionId);

  location.href = liveUrl.href.replace('#/' + sessionId, '#/another-project');
  replaceLiveSessionLink(win, sessionId);
  assert.equal(new URL(location.href).hash, '#/another-project');

  location.href = liveUrl.href;
  replaceLiveSessionLink(win, null);
  assert.equal(new URL(location.href).hash, '');
  assert.deepEqual(history.state, { existing: true });
});

test('temporary links survive live reload and only bind to the confirmed conversation owner', () => {
  const owner = 'aaaaaaaa-1111-4111-8111-111111111111';
  const replacement = 'bbbbbbbb-1111-4111-8111-111111111111';
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-1111-4111-8111-111111111111';
  const storage = new Map();
  const location = { href: 'https://viewer.example/base/?instance=exact&token=login' };
  const history = {
    state: null,
    replaceState(state, _, url) { this.state = state; location.href = url.href; },
  };
  let next = 0;
  const win = { location, history, crypto: { getRandomValues: bytes => bytes.fill(++next) },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } };
  replaceLiveSessionLink(win, null, owner);
  const pendingUrl = location.href;
  const pending = new URL(pendingUrl).hash.slice(2);
  const pendingState = history.state;
  assert.match(pending, /^tmp-[a-f\d]{16}$/);
  assert.equal(viewerSessionLink(pendingUrl, pendingState), null);
  assert.equal(viewerSessionLink(pendingUrl), '#/' + pending);
  replaceLiveSessionLink(win, null, owner);
  assert.equal(location.href, pendingUrl);
  assert.equal(resolveViewerSessionToken(pending, win, 1), null);

  replaceLiveSessionLink(win, second, replacement, 1);
  assert.equal(resolveViewerSessionToken(pending, win, 2), null);
  location.href = pendingUrl;
  history.state = pendingState;
  replaceLiveSessionLink(win, first, owner, 2);
  assert.equal(resolveViewerSessionToken(pending, win, 3), first);
  assert.equal(new URL(location.href).hash, '#/' + first);
  location.href = pendingUrl;
  history.state = pendingState;
  replaceLiveSessionLink(win, second, owner, 3);
  assert.equal(resolveViewerSessionToken(pending, win, 4), first);
  assert.equal(resolveViewerSessionToken(pending, win, 7 * 24 * 60 * 60 * 1000 + 2), null);
});
