import { availableParallelism } from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { verifyContentHashesSync as verifyAll } from './log-v2/storage.js';

const BATCH = 512;
const ACTION = 'verify-stats-objects';

if (workerData?.action === ACTION) {
  parentPort.on('message', ({ directory, hashes, done, slot }) => {
    let result = 1;
    try {
      verifyAll(directory, hashes);
    } catch {
      // The caller checks this batch locally to surface the original error.
      result = -1;
    }
    Atomics.store(done, slot, result);
    Atomics.notify(done, slot);
  });
}

// Used only inside the stats worker. It checks one group itself while up to
// two helpers check disjoint hashes. No decoded archive data crosses threads.
export class StatsVerifier {
  #helpers = [];
  #limit = Math.min(2, Math.max(0, availableParallelism() - 2));

  close() {
    for (const helper of this.#helpers) helper.terminate();
    this.#helpers = [];
  }

  #start() {
    while (this.#helpers.length < this.#limit) {
      const helper = new Worker(new URL(import.meta.url), {
        workerData: { action: ACTION }, execArgv: [],
      });
      helper.on('error', () => { this.#limit = 0; });
      this.#helpers.push(helper);
    }
  }

  verify(directory, hashes) {
    if (!this.#limit || !(hashes instanceof Set) || hashes.size < BATCH) return verifyAll(directory, hashes);
    const width = this.#limit + 1;
    const groups = Array.from({ length: width }, () => []);
    let n = 0;
    for (const hash of hashes) {
      groups[n++ % width].push(hash);
      if (n % (BATCH * width) !== 0 && n !== hashes.size) continue;
      if (!this.#check(directory, groups)) return verifyAll(directory, hashes);
      for (const group of groups) group.length = 0;
    }
  }

  #check(directory, groups) {
    const done = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * this.#limit));
    try {
      this.#start();
      this.#helpers.forEach((helper, slot) => {
        helper.postMessage({ directory, hashes: groups[slot], done, slot });
      });
    } catch {
      this.close();
      this.#limit = 0;
      return false;
    }
    verifyAll(directory, groups.at(-1));
    for (let i = 0; i < done.length; i++) {
      // A dead or stalled helper must never allow an unchecked publication.
      Atomics.wait(done, i, 0, 5000);
      const result = Atomics.load(done, i);
      if (result === 0) {
        this.close();
        this.#limit = 0;
        return false;
      }
      if (result < 0) {
        verifyAll(directory, groups[i]);
        throw new Error('V2 content changed during verification');
      }
    }
    return true;
  }
}
