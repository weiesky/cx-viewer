// Worker-local only. Serialized checkpoints are never accepted from logs or
// other processes. Keep them bounded and deserialize one session at a time.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync } from 'node:fs';
import { basename } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { openRegularFileNoFollow, stableJsonStringify, verifyContentHashesSync } from './log-v2/storage.js';
import { prefixHash } from './log-v2/timeline-read.js';

function verifyPrefixes(archive, prefixes) {
  const files = new Map();
  for (const [path, { bytes, digest }] of prefixes) {
    let fd;
    try {
      fd = openRegularFileNoFollow(path, archive.sessionDir);
      const size = fstatSync(fd).size;
      if (size < bytes) return null;
      if (path !== archive.timelinePath && basename(path) === 'timeline.jsonl' && size !== bytes) return null;
      const hash = prefixHash({ fd }, bytes);
      if (hash.copy().digest('hex') !== digest) return null;
      files.set(path, { bytes, hash, size });
    } catch (error) {
      // A replaced archive may no longer use a previously referenced thread.
      // Replaying the current timeline will reject any still-missing records.
      if (error.code === 'ENOENT') return null;
      throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  return files;
}

// The timeline alone cannot attest to historical thread records or objects.
// Hash the actual bytes accepted by the scanner, including superseded rows.
// Non-contiguous references (e.g. orphan writes) remain fully readable but
// cannot be represented by a prefix, so don't cache those sessions.
function track(files, objects, state, startOffset) {
  const checkpoint = {
    objects, state, startOffset, contiguous: true,
    observe(path, offset, bytes) {
      if (!files.has(path)) files.set(path, { bytes: 0, hash: createHash('sha256') });
      const file = files.get(path);
      if (file.bytes !== offset) checkpoint.contiguous = false;
      file.hash.update(bytes);
      file.bytes += bytes.length;
    },
  };
  return checkpoint;
}

export class StatsCache {
  #sessions = new Map();
  #bytes = 0;
  #limit;
  #verifier;

  constructor(limit = 64 * 1024 * 1024, verifier = null) {
    this.#limit = limit;
    this.#verifier = verifier;
  }

  get bytes() { return this.#bytes; }

  #remove(key) {
    const old = this.#sessions.get(key);
    if (!old) return;
    this.#sessions.delete(key);
    this.#bytes -= old.proof.length + (old.replay?.length ?? 0);
  }

  #save(key, next) {
    if (next.proof.length > this.#limit) return;
    if (next.proof.length + next.replay.length > this.#limit) next.replay = null;
    const bytes = next.proof.length + (next.replay?.length ?? 0);
    // Evict revision state before losing the ability to verify and reuse
    // unchanged sessions. The next append to an evicted session replays it.
    for (const session of this.#sessions.values()) {
      if (this.#bytes + bytes <= this.#limit) break;
      if (!session.replay) continue;
      this.#bytes -= session.replay.length;
      session.replay = null;
    }
    while (this.#bytes + bytes > this.#limit || this.#sessions.size >= 4096) {
      this.#remove(this.#sessions.keys().next().value);
    }
    this.#sessions.set(key, next);
    this.#bytes += bytes;
  }

  prune(scope, live) {
    for (const [key, session] of this.#sessions) {
      if (session.scope === scope && !live.has(session.file)) this.#remove(key);
    }
  }

  // A failed replay only mutates a private copy. Save the new cursor,
  // contributions and aggregate together, after the complete suffix validates.
  read(scope, file, archive, replay) {
    const key = archive.sessionDir;
    const generation = stableJsonStringify(archive.manifest);
    const old = this.#sessions.get(key);
    const proof = old && deserialize(old.proof);
    let files = proof?.generation === generation && verifyPrefixes(archive, proof.prefixes);
    const active = files && files.get(archive.timelinePath);
    if (active && (active.size === active.bytes || old.replay)) {
      if (this.#verifier) this.#verifier.verify(key, proof.objects);
      else verifyContentHashesSync(key, proof.objects);
      if (active.size === active.bytes) return proof.summary;
    }
    const saved = active && old.replay && deserialize(inflateRawSync(old.replay));
    if (!saved) files = new Map();
    const checkpoint = track(files, saved ? proof.objects : new Set(), saved?.state, saved ? active.bytes : null);
    const winners = saved?.winners ?? new Map();
    const summary = replay(checkpoint, winners, saved ? proof.summary : null);
    this.#remove(key);
    if (summary.safe && checkpoint.contiguous && files.has(archive.timelinePath)) {
      const prefixes = new Map();
      for (const [path, { bytes, hash }] of files) prefixes.set(path, { bytes, digest: hash.digest('hex') });
      this.#save(key, {
        scope, file,
        proof: serialize({ generation, prefixes, objects: checkpoint.objects, summary }),
        replay: deflateRawSync(serialize({ state: checkpoint.state, winners }), { level: 1 }),
      });
    }
    return summary;
  }
}
