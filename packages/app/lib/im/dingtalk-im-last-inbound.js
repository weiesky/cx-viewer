import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWritePrivateFile, ensureDingTalkPrivateDirectory, getDingTalkImRoot } from './dingtalk-im-config.js';

const file = () => join(getDingTalkImRoot(), 'im-last-inbound.json');

// Only retain routing fields. Never persist the raw frame, webhook, message or credentials.
export function replyTarget(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { conversationId, conversationType, robotCode, senderStaffId } = value;
  if (!['1', '2'].includes(conversationType)
      || ![conversationId, robotCode, senderStaffId].every(id => typeof id === 'string'
        && id.trim() && id.length <= 512 && !/[\x00-\x1f\x7f]/.test(id))) return null;
  return { conversationId, conversationType, robotCode, senderStaffId };
}

export function writeLastInbound(appKey, value) {
  const target = replyTarget(value);
  if (!target) return false;
  try {
    atomicWritePrivateFile(file(), JSON.stringify({ appKey, target }));
    return true;
  } catch { return false; }
}

export function readLastInbound(appKey) {
  let fd;
  try {
    ensureDingTalkPrivateDirectory(getDingTalkImRoot());
    fd = openSync(file(), constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16384) return null;
    const value = JSON.parse(readFileSync(fd, 'utf8'));
    return value.appKey === appKey ? replyTarget(value.target) : null;
  } catch { return null; }
  finally { if (fd !== undefined) closeSync(fd); }
}
