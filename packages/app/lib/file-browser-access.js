// Frozen target/content permission chain (7a75e1be + 208f1348), composed
// with native exact-instance isolation and descriptor validation.
import { closeSync, constants, fstatSync, lstatSync, openSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';
import { isUtf8 } from 'node:buffer';
import { assertPublicFilePath } from './credential-file-policy.js';
import { isPathContained, readFileBytes } from './file-api.js';
import { getAllowedRoots, isReadAllowed, isWriteAllowed, reasonToStatus } from './file-access-policy.js';
import { insidePath, resolveTargetRoot, targetError } from './target-scope.js';

export function fileBrowserAccess(parsedUrl, cwd, {
  isAdmin, codexMdEntries, editorSession = false, write = false,
} = {}) {
  const target = parsedUrl.searchParams.has('kind');
  if ((target || editorSession) && !isAdmin) throw targetError(403, 'forbidden');
  const scope = target ? resolveTargetRoot(parsedUrl, cwd, { codexMdEntries }) : null;
  const root = scope?.rootReal || cwd;
  const external = target || editorSession;
  return { root, external,
    assertPath(path, descriptorStat) {
      const policy = (write ? isWriteAllowed : isReadAllowed)(path, { cwd });
      if (!policy.ok) throw targetError(reasonToStatus(policy.reason), 'Path not allowed');
      // A client-claimed editorSession must not escape a target's navigation root.
      if (scope && !insidePath(policy.real, scope.rootReal)) throw targetError(403, 'Path outside navigation root');
      if (descriptorStat) {
        const current = statSync(policy.real);
        if (current.dev !== descriptorStat.dev || current.ino !== descriptorStat.ino) throw targetError(403, 'File changed during access');
      }
      return policy.real;
    },
  };
}

// This exception is for a linked preview only. Never expose the temp root to
// ordinary reads, file existence probes, downloads or editor sessions.
function temporaryPreviewPath(path) {
  if (!isAbsolute(path) || resolve(path) !== path || /[\x00-\x1f]/.test(path)) return null;
  if (path.split(sep).some(part => part.startsWith('.') || part.toLowerCase() === 'cx-viewer-uploads')) return null;
  for (const root of process.platform === 'win32' ? [tmpdir()] : [tmpdir(), '/tmp']) {
    // macOS spells the same system boundary /tmp and /private/tmp. Only
    // resolve that boundary, never a link inside the temporary directory.
    const canonical = realpathSync(root);
    if (path.startsWith(canonical + sep)) return path;
    if (path.startsWith(root + sep)) return join(canonical, path.slice(root.length + 1));
  }
  return null;
}

function rasterType(ext, bytes) {
  if (ext === '.png' && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if ((ext === '.jpg' || ext === '.jpeg') && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (ext === '.gif' && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'image/gif';
  if (ext === '.webp' && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function readChatFilePreview(cwd, path, { linksFile, workspaces, head, html }) {
  if (typeof path !== 'string' || path.length > 4096) return null;
  if (html ? !/\.html?$/i.test(path) : !/\.(?:png|jpe?g|gif|webp)$/i.test(path)) return null;
  let fd;
  try {
    const file = temporaryPreviewPath(path);
    if (!file || !linksFile(path)) return null;
    const before = lstatSync(file);
    if (!before.isFile() || before.nlink !== 1 || realpathSync(file) !== file
        || (process.getuid && before.uid !== process.getuid())) return null;
    // A workspace, upload or state directory can itself be under tmp.
    // Files owned by those roots must go through their normal routes.
    if (getAllowedRoots(cwd).some(root => insidePath(file, root.real))
        || workspaces.some(view => isPathContained(file, view.cwd))) return null;
    // Retain the native state, credential and sensitive filename checks
    // with an allowlist limited to this single canonical file.
    if (!isReadAllowed(file, { cwd, roots: [{ raw: file, real: file }] }).ok) return null;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > 10 * 1024 * 1024
        || stat.dev !== before.dev || stat.ino !== before.ino || realpathSync(file) !== file) return null;
    assertPublicFilePath(file, stat);
    const size = head && !html ? Math.min(12, stat.size) : stat.size;
    const bytes = readFileBytes(fd, size);
    if (html && (!isUtf8(bytes) || bytes.includes(0))) return null;
    const type = html ? 'text/html; charset=utf-8' : rasterType(extname(file).toLowerCase(), bytes);
    const after = fstatSync(fd);
    if (!type || bytes.length !== size || after.size !== stat.size || after.ctimeMs !== stat.ctimeMs) return null;
    return { type, size: stat.size, bytes: head ? undefined : bytes };
  } catch { return null; }
  finally { if (fd !== undefined) closeSync(fd); }
}
