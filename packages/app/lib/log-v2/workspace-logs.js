import { listV2LocalLogs } from './materializer.js';
import { resolveProjectIdForCwd } from './project-id.js';

export function listWorkspaceLogTotals(logDir, list) {
  if (!list.length) return [];
  const ids = list.map(w => {
    try { return resolveProjectIdForCwd(logDir, w.path, w.projectName); }
    catch { return null; }
  });
  const grouped = listV2LocalLogs(logDir, '', new Set(ids));
  return list
    .map((w, index) => {
      const logs = ids[index] && Object.hasOwn(grouped, ids[index]) ? grouped[ids[index]] : [];
      return { ...w, logCount: logs.length, totalSize: logs.reduce((sum, log) => sum + (log.size || 0), 0) };
    })
    .sort((a, b) => new Date(b.lastUsed) - new Date(a.lastUsed));
}
