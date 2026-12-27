import { spawn, spawnSync } from 'node:child_process';

/**
 * Runs one command, and stops all that it started as soon as Deskterity lets go of it.
 * Even when Deskterity ends at once, its line is cut: no app stays behind, hidden.
 */
const PATIENCE_MS = 2000;
const isWindows = process.platform === 'win32';
const [, , command = ''] = process.argv;

const child = spawn(command, {
  shell: true,
  windowsHide: true,
  // A group of its own, to stop its helpers with it.
  detached: !isWindows,
  stdio: ['ignore', 'inherit', 'inherit'],
});

function signal(name: NodeJS.Signals): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, name);
  } catch {
    // Nothing is left of it.
  }
}

let isStopping = false;
function stop(): void {
  if (isStopping || child.pid === undefined) return;
  isStopping = true;
  if (isWindows) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    process.exit(0);
  }
  signal('SIGTERM');
  setTimeout(() => {
    signal('SIGKILL');
    process.exit(0);
  }, PATIENCE_MS);
}

child.on('error', (error) => {
  console.error(error.message);
  process.exit(1);
});
child.on('exit', (code) => {
  if (!isWindows) signal('SIGTERM');
  process.exit(code ?? 1);
});
process.stdin.on('end', stop).on('error', stop).resume();
