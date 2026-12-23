// Safe .zip extraction for the "Extract here" file-browser action.
//
// Two passes over the central directory:
//   pass 1 (no disk writes): sanitize every entry path, reject symlinks /
//     encrypted entries, pre-check declared sizes (zip-bomb), detect in-archive
//     duplicates (both directions) and disk conflicts, and lstat every existing
//     ancestor so a pre-planted symlink directory inside destDir cannot redirect
//     a write.
//   pass 2 (writes): stream each planned file entry through yauzl, re-resolve
//     the real parent directory after mkdir to narrow the symlink race, and
//     create files with 'wx' so an existing file is never overwritten. If a
//     write fails mid-pass, the files this call already created are removed in
//     reverse order (best-effort) so no half-extracted tree is left behind.
import {
  constants, openSync, closeSync, fstatSync, lstatSync, mkdirSync, realpathSync, createWriteStream, unlinkSync, rmdirSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { assertNativeFilePath, isWriteAllowed } from './file-access-policy.js';
import { resolveFilePath } from './file-api.js';
import { insidePath } from './target-scope.js';

// Kept in the same ballpark as the web vendor archive reader
// (apps/web/src/vendor/archive/index.js DEFAULT_LIMITS: 5000 entries / 8MB per
// entry / 32MB total) so preview and extraction agree on limits.
export const MAX_ZIP_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_ENTRIES = 5000;
export const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_SEGMENT_BYTES = 255;
const MAX_RELPATH_BYTES = 4096;
const MAX_DEPTH = 32;
const MAX_REPORTED_CONFLICTS = 50;

// Same protected-dir set as delete-file (files-fs.js): a zip must not create
// or write into these directories.
const PROTECTED_DIRS = new Set(['node_modules', '.git', '.svn', '.hg']);

// Windows device names: rejected for any segment (basename before the first
// dot), so archives stay portable and cannot smuggle ADS/device targets.
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function extractError(status, code, message, extra = {}) {
  return Object.assign(new Error(message), { status, code, ...extra });
}

function isSymlinkEntry(entry) {
  // Unix mode bits live in the high 16 bits of externalFileAttributes.
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (unixMode & 0o170000) === 0o120000;
}

// An entry is a directory when its name ends in '/' (the canonical zip marker)
// OR when its attributes say so without the trailing slash: Unix S_IFDIR in the
// high mode bits, or the DOS directory bit (0x10) some tools set instead.
function isDirEntry(entry, nameEndsWithSlash) {
  if (nameEndsWithSlash) return true;
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  if ((unixMode & 0o170000) === 0o040000) return true; // S_IFDIR
  return (entry.externalFileAttributes & 0x10) !== 0;  // DOS directory attribute
}

// Decode the raw file name: UTF-8 when the language-encoding flag is set,
// otherwise strict UTF-8 with a GBK fallback (Windows' built-in zipper writes
// GBK without setting the flag). Never throws on full-icu Node/Electron builds
// (the project's supported runtime).
export function decodeEntryName(entry) {
  const raw = entry.fileNameRaw;
  if ((entry.generalPurposeBitFlag & 0x800) !== 0) return new TextDecoder('utf-8').decode(raw);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return new TextDecoder('gbk').decode(raw);
  }
}

// Normalize + validate one entry name into a safe relative path.
// Returns { rel, dir } or throws UNSAFE_ENTRY. Mirrors the skills.js upload
// hygiene (NFKC, control chars, zero-width/bidi marks) plus Windows-specific
// escapes (trailing dot/space segments, drive letters, ADS characters).
export function sanitizeEntryPath(rawName, dirAttr = false) {
  let name = String(rawName).normalize('NFKC');
  const isDir = dirAttr || /[\\/]$/.test(name);
  if (/[\\/]$/.test(name)) name = name.replace(/[\\/]+$/, '');
  name = name.replace(/[\x00-\x1f]/g, '').replace(/[​-‏‪-‮⁠﻿]/g, '');
  if (!name) return null; // directory-of-root or empty: nothing to write
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) {
    throw extractError(400, 'UNSAFE_ENTRY', `Absolute path entry not allowed: ${name.slice(0, 200)}`);
  }
  const segments = name.split('/');
  if (segments.length > MAX_DEPTH) {
    throw extractError(400, 'UNSAFE_ENTRY', `Entry path too deep: ${name.slice(0, 200)}`);
  }
  for (const seg of segments) {
    // Backslash is a Windows path separator: a zip entry must never carry it,
    // even inside a segment (defense in depth — yauzl strictFileNames also
    // rejects these, but only when decodeStrings is on; we run with it off).
    if (!seg || seg === '.' || seg === '..' || seg.includes('\\')) {
      throw extractError(400, 'UNSAFE_ENTRY', `Invalid path segment in entry: ${name.slice(0, 200)}`);
    }
    // Win32 strips trailing dots/spaces per segment, so "a. ", "a..", and even
    // ".. " all alias a name without that suffix (".. " resolves to the parent
    // dir). Reject every segment whose stripped form is empty or a dot-segment,
    // and any trailing dot/space at all so in-archive de-dup matches on-disk
    // reality on Windows.
    if (/[. ]$/.test(seg)) {
      throw extractError(400, 'UNSAFE_ENTRY', `Invalid trailing characters in entry: ${name.slice(0, 200)}`);
    }
    if (/[:<>"|?*]/.test(seg)) {
      throw extractError(400, 'UNSAFE_ENTRY', `Illegal character in entry: ${name.slice(0, 200)}`);
    }
    if (Buffer.byteLength(seg, 'utf8') > MAX_SEGMENT_BYTES) {
      throw extractError(400, 'UNSAFE_ENTRY', `Path segment too long in entry: ${name.slice(0, 200)}`);
    }
    if (WINDOWS_RESERVED.test(seg.split('.')[0])) {
      throw extractError(400, 'UNSAFE_ENTRY', `Reserved device name in entry: ${name.slice(0, 200)}`);
    }
    if (PROTECTED_DIRS.has(seg.toLowerCase())) {
      throw extractError(400, 'UNSAFE_ENTRY', `Protected directory in entry: ${name.slice(0, 200)}`);
    }
  }
  const rel = segments.join('/');
  if (Buffer.byteLength(rel, 'utf8') > MAX_RELPATH_BYTES) {
    throw extractError(400, 'UNSAFE_ENTRY', `Entry path too long: ${rel.slice(0, 200)}`);
  }
  return { rel, dir: isDir };
}

// lstat every existing ancestor of target between destDir and the entry itself:
// a symlink or non-directory ancestor means the write would escape destDir.
// rootReal must be realpathSync(destDir) resolved by the caller.
function assertAncestorsSafe(destDir, rootReal, rel) {
  const segments = rel.split('/');
  let cursor = destDir;
  for (let i = 0; i < segments.length - 1; i++) {
    cursor = join(cursor, segments[i]);
    const lst = lstatSync(cursor, { throwIfNoEntry: false });
    if (!lst) return;
    if (lst.isSymbolicLink() || !lst.isDirectory()) {
      throw extractError(400, 'UNSAFE_ENTRY', `Unsafe existing ancestor for entry: ${rel.slice(0, 200)}`);
    }
    const real = realpathSync(cursor);
    if (!insidePath(real, rootReal)) {
      throw extractError(400, 'UNSAFE_ENTRY', `Ancestor escapes destination for entry: ${rel.slice(0, 200)}`);
    }
  }
}

export async function extractArchive(cwd, path) {
  if (typeof path !== 'string' || !path || path.startsWith('/') || /[\\:\0]/.test(path) || path.split('/').includes('..')) {
    throw extractError(400, 'INVALID_PATH', 'Invalid archive path');
  }
  if (!/\.zip$/i.test(path)) throw extractError(415, 'NOT_ZIP', 'Only ZIP archives are supported');
  const zipPath = resolveFilePath(cwd, path, false);
  // resolveFilePath follows links. A link to a ZIP would change "here" to the target's directory.
  if (lstatSync(join(cwd, path), { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw extractError(400, 'UNSAFE_ENTRY', 'Archive links are not supported');
  }
  const destDir = dirname(zipPath);
  const { fromFdPromise } = await import('yauzl');
  // Keep one descriptor from preflight through extraction, even if the path changes.
  let fd, zip;
  try {
    fd = openSync(zipPath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = fstatSync(fd);
    assertNativeFilePath(zipPath, stat);
    if (!stat.isFile()) throw extractError(404, 'NOT_FOUND', 'Archive not found');
    if (stat.size > MAX_ZIP_FILE_BYTES) throw extractError(413, 'TOO_LARGE', 'Archive too large');
    zip = await fromFdPromise(fd, { autoClose: false, decodeStrings: false, validateEntrySizes: true });
  } catch (err) {
    if (fd !== undefined) closeSync(fd);
    if (err.status) throw err;
    if (err.code === 'ENOENT') throw extractError(404, 'NOT_FOUND', 'Archive not found');
    throw extractError(400, 'INVALID_ZIP', 'Invalid zip archive');
  }
  try {
    return await extractZipToDir(zip, destDir, cwd);
  } finally {
    zip.close();
  }
}

async function extractZipToDir(zip, destDir, cwd) {
  // Pass 1 — central directory only, zero disk writes.
  const planned = [];
  const seen = new Set();        // cleaned rel paths, case-folded (files + dirs)
  const fileRels = new Set();    // cleaned rel paths of file entries
  const dirPaths = new Set();    // case-folded ancestor dirs every planned write needs
  const conflicts = [];
  let totalConflicts = 0;
  let declaredTotal = 0;
  let iterated = 0;
  let rootReal;
  const noteConflict = (rel) => {
    totalConflicts++;
    if (conflicts.length < MAX_REPORTED_CONFLICTS) conflicts.push(rel);
  };
  try {
    rootReal = realpathSync(destDir);
    for await (const entry of zip.eachEntry()) {
      // Count EVERY iterated entry toward the cap (not just the cleanly planned
      // ones) so a flood of duplicate/invalid names can't bypass MAX_ENTRIES.
      if (++iterated > MAX_ENTRIES) {
        throw extractError(413, 'ZIP_BOMB', `Too many entries (max ${MAX_ENTRIES})`);
      }
      if (entry.isEncrypted()) {
        throw extractError(400, 'ENCRYPTED', 'Encrypted archives are not supported');
      }
      if (isSymlinkEntry(entry)) {
        throw extractError(400, 'UNSAFE_ENTRY', 'Symlink entries are not allowed');
      }
      const cleaned = sanitizeEntryPath(decodeEntryName(entry), isDirEntry(entry, false));
      if (!cleaned) continue;
      const { rel, dir } = cleaned;
      if (!dir) {
        if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
          throw extractError(413, 'ZIP_BOMB', `Entry too large (max ${MAX_ENTRY_BYTES} bytes): ${rel.slice(0, 200)}`);
        }
        declaredTotal += entry.uncompressedSize;
        if (declaredTotal > MAX_TOTAL_BYTES) {
          throw extractError(413, 'ZIP_BOMB', `Archive expands too large (max ${MAX_TOTAL_BYTES} bytes)`);
        }
      }
      const folded = rel.toLowerCase();
      // Duplicates, and file-vs-dir collisions in BOTH directions: a file "a"
      // collides with the entry "a/b" (its ancestor), and a file "a" collides
      // with an earlier "a/b" (a is then in dirPaths). Catch both in pass 1.
      if (seen.has(folded) || (!dir && dirPaths.has(folded))) { noteConflict(rel); continue; }
      let prefix = '';
      let clash = false;
      for (const seg of rel.split('/').slice(0, -1)) {
        prefix = prefix ? `${prefix}/${seg}` : seg;
        if (fileRels.has(prefix.toLowerCase())) { clash = true; break; }
      }
      if (clash) { noteConflict(rel); continue; }
      seen.add(folded);
      if (!dir) {
        fileRels.add(folded);
        // Register every ancestor this file needs so a later "a" file is caught.
        let p = '';
        for (const seg of rel.split('/').slice(0, -1)) {
          p = p ? `${p}/${seg}` : seg;
          dirPaths.add(p.toLowerCase());
        }
      } else {
        let p = '';
        for (const seg of rel.split('/')) { p = p ? `${p}/${seg}` : seg; dirPaths.add(p.toLowerCase()); }
      }
      assertAncestorsSafe(destDir, rootReal, rel);
      const target = join(destDir, rel);
      const existing = lstatSync(target, { throwIfNoEntry: false });
      if (existing && !(dir && existing.isDirectory())) { noteConflict(rel); continue; }
      if (!isWriteAllowed(target, { cwd }).ok) throw extractError(403, 'ACCESS_DENIED', 'Path not allowed');
      planned.push({ entry, rel, dir });
    }
  } catch (err) {
    if (err.status) throw err;
    throw extractError(400, 'INVALID_ZIP', 'Invalid zip archive');
  }

  if (totalConflicts) {
    throw extractError(409, 'CONFLICT', `Destination has ${totalConflicts} conflicting path(s)`, {
      conflicts, totalConflicts,
    });
  }

  // Only roll back entries we created, and never unlink a replacement or a
  // competing writer's file. Empty directories are removed in reverse order.
  // yauzl validates sizes only. Older supported Node versions lack zlib.crc32.
  const crc32 = zlib.crc32 ?? (await import('jszip/lib/crc32.js')).default;
  const created = [];
  let files = 0, dirs = 0, bytes = 0;
  const remember = (target, stat) => created.push({ target, stat });
  try {
    for (const { entry, rel, dir } of planned) {
      const target = join(destDir, rel);
      const parent = dir ? target : dirname(target);
      if (realpathSync(destDir) !== rootReal) throw extractError(400, 'UNSAFE_ENTRY', 'Directory changed');
      // Recursive mkdir only identifies its first new directory. Record each
      // successful creation separately so rollback cannot claim another writer's directory.
      let cursor = destDir;
      for (const segment of rel.split('/').slice(0, dir ? undefined : -1)) {
        cursor = join(cursor, segment);
        let stat = lstatSync(cursor, { throwIfNoEntry: false });
        if (!stat) {
          try {
            mkdirSync(cursor);
            stat = lstatSync(cursor);
            remember(cursor, stat);
            if (dir && cursor === target) dirs++;
          } catch (error) {
            if (error.code !== 'EEXIST') throw error;
            stat = lstatSync(cursor);
          }
        }
        if (!stat.isDirectory() || !insidePath(realpathSync(cursor), rootReal)) {
          throw extractError(400, 'UNSAFE_ENTRY', 'Directory changed');
        }
      }
      if (!insidePath(realpathSync(parent), rootReal)) throw extractError(400, 'UNSAFE_ENTRY', 'Directory changed');
      if (dir) continue;
      let fd;
      try {
        fd = openSync(target, 'wx', 0o600);
        remember(target, fstatSync(fd));
        const source = await zip.openReadStreamPromise(entry);
        const sink = createWriteStream(target, { fd });
        fd = undefined; // stream owns it
        let checksum = 0;
        source.on('data', chunk => { checksum = crc32(chunk, checksum) >>> 0; });
        await pipeline(source, sink);
        if (checksum !== entry.crc32) throw extractError(400, 'INVALID_ZIP', 'Archive checksum mismatch');
      } catch (err) {
        if (fd !== undefined) closeSync(fd);
        if (err.code === 'EEXIST') throw extractError(409, 'CONFLICT', 'Destination exists', {
          conflicts: [rel], totalConflicts: 1,
        });
        if (/too many bytes|not enough bytes|size mismatch|unexpected end/i.test(err.message)) {
          throw extractError(413, 'ZIP_BOMB', 'Archive exceeds declared size');
        }
        throw err;
      }
      files++;
      bytes += entry.uncompressedSize;
    }
    return { files, dirs, bytes };
  } catch (err) {
    for (const { target, stat } of created.reverse()) {
      try {
        const current = lstatSync(target);
        if (current.dev !== stat.dev || current.ino !== stat.ino) continue;
        if (stat.isDirectory()) rmdirSync(target);
        else unlinkSync(target);
      } catch { /* best effort, never recursively remove a populated directory */ }
    }
    throw err;
  }
}
