import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, watchFile, unwatchFile } from 'node:fs';
import { join, resolve } from 'node:path';
import { atomicWriteFile } from './logger-install.js';
import { withFileLockSync } from './log-v2/storage.js';
import { ensureProjectIdForCwd, resolveProjectIdForCwd } from './log-v2/project-id.js';
import { projectArchiveDirectoryName } from './log-v2/identity.js';

const ID = /^[A-Za-z0-9._-]{1,128}$/;
const knownFiles = new Set();
const sdkBindings = new Map();
const revision = raw => raw === null ? '0' : createHash('sha256').update(raw).digest('hex');
const invalid = () => Object.assign(new Error('Workspace proxy assignment is invalid or unsafe'), { status: 409 });
function location(logDir, cwd, write = false, sessionPick = false) {
  let canonical = resolve(cwd);
  try { canonical = realpathSync(canonical); } catch {}
  const id = (write ? ensureProjectIdForCwd : resolveProjectIdForCwd)(logDir, canonical);
  return join(logDir, projectArchiveDirectoryName(id), sessionPick ? 'session-pick.json' : 'active-profile.json');
}
function read(file) {
  let raw;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 16384) throw invalid();
    raw = readFileSync(file);
    if (raw.byteLength > 16384) throw invalid();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (knownFiles.has(file)) throw invalid();
    return { revision: '0', roles: { subagent: 'follow' } };
  }
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { throw invalid(); }
  if (!data || Array.isArray(data) || typeof data !== 'object' || (data.version !== undefined && data.version !== 1)
      || (data.activeId !== undefined && (typeof data.activeId !== 'string' || !ID.test(data.activeId)))
      || (data.roles !== undefined && (!data.roles || typeof data.roles !== 'object' || Array.isArray(data.roles)))
      || (data.roles?.subagent !== undefined && (typeof data.roles.subagent !== 'string' || !ID.test(data.roles.subagent)))) throw invalid();
  knownFiles.add(file);
  return { ...(data.activeId ? { activeId: data.activeId } : {}), roles: { subagent: data.roles?.subagent || 'follow' }, revision: revision(raw) };
}
export function readWorkspaceProxy(logDir, cwd) { return read(location(logDir, cwd)); }
export function workspaceProxyFile(logDir, cwd) { return location(logDir, cwd); }
export function watchWorkspaceProxy(file, listener) {
  watchFile(file, { interval: 1500, persistent: false }, listener);
  return () => unwatchFile(file, listener);
}

// The catalogue's own credential/CAS lock is always acquired before this lock.
// A caller may keep it across catalogue persistence via commit(state).
export function withWorkspaceProxyUpdate({ logDir, cwd, expectedRevision, activeId, roles, profiles, sessionPick = false }, commit) {
  const file = location(logDir, cwd, true, sessionPick);
  return withFileLockSync(`${file}.lock`, () => {
    const state = read(file);
    if (typeof expectedRevision !== 'string' || state.revision !== expectedRevision) {
      throw Object.assign(new Error('Workspace proxy assignment changed in another window or process'), { status: 409 });
    }
    const ids = new Set(profiles.map(p => p.id));
    if (activeId !== undefined && (typeof activeId !== 'string' || !ids.has(activeId))) throw new TypeError('Invalid workspace main proxy');
    if (roles !== undefined && (!roles || typeof roles !== 'object' || Array.isArray(roles)
        || Object.keys(roles).some(key => key !== 'subagent'))) throw new TypeError('Only the native subagent role is supported');
    const next = { version: 1, ...(state.activeId ? { activeId: state.activeId } : {}), roles: { ...state.roles } };
    if (activeId !== undefined) next.activeId = activeId;
    if (roles && Object.hasOwn(roles, 'subagent')) {
      const value = roles.subagent;
      next.roles.subagent = typeof value === 'string' && (value === 'follow' || ids.has(value)) ? value : 'follow';
    }
    // Validate all state before changing either file. The callback owns any
    // catalogue update; its failure leaves this assignment untouched.
    commit?.(next);
    const raw = JSON.stringify(next, null, 2) + '\n';
    atomicWriteFile(file, raw, { mode: 0o600 });
    knownFiles.add(file);
    return { ...next, revision: revision(raw) };
  }, { timeoutMs: 0, staleMs: 60000 });
}

export function resolveWorkspaceProxy(data, workspace, role, { officialDefault = false } = {}) {
  const activeId = workspace.activeId || data.active;
  const main = data.profiles.find(p => p.id === activeId);
  if (!main) throw Object.assign(new Error('Assigned main proxy profile no longer exists'), { status: 409 });
  const profile = main.id === 'max' ? null : main;
  if (role !== 'subagent' || (main.id === 'max' && officialDefault)) return profile;
  const id = workspace.roles.subagent;
  if (!id || id === 'follow') return profile;
  if (id === 'max') return null;
  return data.profiles.find(p => p.id === id) || profile;
}


// Session picks seed a new SDK owner once. Workspace defaults and catalogue
// reloads cannot change the selection of a running owner.
export function seedSdkProxy(logDir, cwd, instanceKey) {
  try {
    const pick = read(location(logDir, cwd, false, true));
    if (pick.revision !== '0') setSdkProxy(cwd, instanceKey, pick.activeId, pick.roles);
  } catch (error) {
    sdkBindings.set(instanceKey, { cwd, error });
  }
}

export function getSdkProxy(cwd, instanceKey) {
  const binding = sdkBindings.get(instanceKey);
  if (binding?.cwd !== cwd) return null;
  if (binding.error) throw binding.error;
  return binding;
}

export function setSdkProxy(cwd, instanceKey, activeId, roles) {
  const selection = { activeId, roles: { ...roles } };
  sdkBindings.set(instanceKey, { cwd, ...selection, revision: revision(JSON.stringify(selection)) });
}

export function clearSdkProxy(instanceKey) { sdkBindings.delete(instanceKey); }

export function persistSdkProxy({ logDir, cwd, activeId, roles, profiles }) {
  const { revision: expectedRevision } = read(location(logDir, cwd, false, true));
  return withWorkspaceProxyUpdate({ logDir, cwd, expectedRevision, activeId, roles, profiles, sessionPick: true });
}
