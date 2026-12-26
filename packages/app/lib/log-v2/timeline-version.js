// A receipt describes one local O_APPEND between two fstats of the same fd.
// Keep only metadata, never records or paths. A missed notification, a gap,
// an external writer or an evicted receipt requires comparing the prefix.
export const fileId = stat => `${stat.dev}:${stat.ino}`;
export const fileStamp = stat => `${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`;

const receipts = new WeakMap();
const recent = new Map();
const MAX_RECEIPTS = 512;

export function rememberAppend(receipt) {
  if (!receipt) return;
  recent.set(receipt.fileId + ':' + receipt.before, receipt.after);
  if (recent.size > MAX_RECEIPTS) recent.delete(recent.keys().next().value);
}

export function recordAppend(ref, before, after) {
  if (after.size !== before.size + BigInt(ref.length) || fileId(before) !== fileId(after)
      || after.mtimeNs === before.mtimeNs || after.ctimeNs === before.ctimeNs) return;
  const receipt = { fileId: fileId(before), before: fileStamp(before), after: fileStamp(after) };
  receipts.set(ref, receipt);
  rememberAppend(receipt);
}

export function appendReceipt(ref) {
  return receipts.get(ref);
}

function follow(id, before, stop) {
  const key = id + ':';
  let stamp = recent.get(key + before);
  while (stamp && stamp !== stop && recent.has(key + stamp)) stamp = recent.get(key + stamp);
  return stamp || null;
}

export function appendedThrough(cursor) {
  if (!cursor?.fileVersion) return null;
  const [mtime, ctime, size] = cursor.fileVersion.split(':');
  if (Number(size) !== cursor.timelineBytes) return null;
  return follow(cursor.fileId, [mtime, ctime, size].join(':'));
}

// The parent can already be ahead of the worker. Verify only the interval
// that overlapped its final prefix comparison, accepting no gaps.
export function confirmsAppend({ fileId, before, after }) {
  return follow(fileId, before, after) === after;
}
