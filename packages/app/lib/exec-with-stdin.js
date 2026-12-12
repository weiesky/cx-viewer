import { spawn } from 'node:child_process';

// git check-ignore exits 1 when nothing is ignored; retain stdout for all exits.
export function execWithStdin(cmd, args, input, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let settled = false;
    let timer;
    const settle = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(stdout);
    };
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.resume();
    child.on('error', settle);
    child.on('close', () => settle());
    // Closing stdin does not prove the child has exited. Let close collect the
    // remaining stdout and keep the timeout active while the child is running.
    child.stdin.on('error', () => {});
    if (options?.timeout) {
      timer = setTimeout(() => {
        settle(new Error('timeout'));
        try { child.kill(); } catch {}
      }, options.timeout);
    }
    try { child.stdin.end(input); }
    catch (error) {
      settle(error);
      try { child.kill(); } catch {}
    }
  });
}
