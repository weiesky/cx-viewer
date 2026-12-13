import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isProcessAlive } from './im/dingtalk-im-lock.js';
import { assertLogLayoutWritable } from './log-v2/layout.js';
import { atomicWriteJsonSync, withFileLockSync } from './log-v2/storage.js';

export const SDK_QUEUE_LIMIT = 50;
export const SDK_QUEUE_TEXT_LIMIT = 20_000;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_STORE_BYTES = 8 * 1024 * 1024;

function readStore(file, cwd) {
  let fd;
  try {
    const before = lstatSync(file);
    if (!before.isFile() || before.nlink !== 1) throw new Error('Unsafe SDK queue file');
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = fstatSync(fd);
    if (stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1
        || stat.size > MAX_STORE_BYTES || (process.platform !== 'win32' && (stat.mode & 0o077))) {
      throw new Error('Unsafe SDK queue file');
    }
    const data = JSON.parse(readFileSync(fd, 'utf8'));
    if (data?.version !== 1 || data.cwd !== cwd || !Array.isArray(data.owners)
        || data.owners.some(owner => !Number.isSafeInteger(owner?.pid) || owner.pid <= 0 || !Array.isArray(owner.items))) {
      throw new Error('Invalid SDK queue file');
    }
    return data.owners;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function restoredItem(item, now) {
  if (typeof item?.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.id)
      || typeof item.text !== 'string' || !item.text.trim() || item.text.length > SDK_QUEUE_TEXT_LIMIT
      || !Number.isSafeInteger(item.ts) || item.ts > now + 300_000 || now - item.ts > TTL_MS) return null;
  return {
    id: item.id, text: item.text, ts: item.ts, restored: true,
    ...(item.uncertain === true ? { restoredUncertain: true } : {}),
  };
}

function storeItem(item) {
  return {
    id: item.id, text: item.text, ts: item.ts,
    ...(item.restoredUncertain === true ? { uncertain: true } : {}),
  };
}

// One atomic file per exact SDK workspace. Separate owner records let two
// running Viewer processes share a log directory without overwriting queues.
export function createSdkQueueStore(logDir, cwd, instanceKey) {
  if (!/^cxv-[a-f0-9]{32}$/.test(instanceKey)) throw new TypeError('Invalid SDK queue workspace key');
  const file = join(logDir, `.sdk-queue-${instanceKey}.json`);
  function update(change) {
    assertLogLayoutWritable(logDir);
    return withFileLockSync(file + '.lock', () => {
      assertLogLayoutWritable(logDir);
      const owners = readStore(file, cwd);
      const next = change(owners);
      if (next === owners) return;
      const data = { version: 1, cwd, owners: next };
      if (Buffer.byteLength(JSON.stringify(data)) >= MAX_STORE_BYTES) throw new Error('SDK queue file exceeds its size limit');
      atomicWriteJsonSync(file, data);
    }, { timeoutMs: 1000, staleMs: 1000 });
  }

  return {
    recover() {
      const recovered = new Map();
      update(owners => {
        const now = Date.now();
        const remaining = owners.filter(owner => {
          if (owner.pid === process.pid || isProcessAlive(owner.pid)) return true;
          for (const candidate of owner.items) {
            const item = restoredItem(candidate, now);
            const previous = item && recovered.get(item.id);
            if (item && (!previous || item.restoredUncertain)) recovered.set(item.id, item);
          }
          return false;
        });
        if (remaining.length === owners.length) return owners;
        const items = [...recovered.values()].sort((a, b) => a.ts - b.ts).slice(-SDK_QUEUE_LIMIT);
        recovered.clear();
        for (const item of items) recovered.set(item.id, item);
        if (items.length) remaining.push({ pid: process.pid, items: items.map(storeItem) });
        // Owner transfer and removal of the previous copy are one rename.
        return remaining;
      });
      return [...recovered.values()];
    },
    save(items, dispatch, writing) {
      const stored = items.map(storeItem);
      if (dispatch) stored.push({ ...storeItem(dispatch), ...(writing ? { uncertain: true } : {}) });
      update(owners => {
        const remaining = owners.filter(owner => owner.pid !== process.pid);
        if (!stored.length && remaining.length === owners.length) return owners;
        if (stored.length) remaining.push({ pid: process.pid, items: stored });
        return remaining;
      });
    },
  };
}
