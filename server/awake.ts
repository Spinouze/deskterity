import { spawn, type ChildProcess } from 'node:child_process';

/** Asks Windows not to sleep, for as long as this small program runs. The screen may still go off. */
const WINDOWS = `$t = Add-Type -PassThru -Name Power -Namespace Deskterity -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
if ($t::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }
[Console]::Out.WriteLine('awake')
[void][Console]::In.ReadLine()`;

function start(): ChildProcess | null {
  switch (process.platform) {
    case 'win32':
      return spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(WINDOWS, 'utf16le').toString('base64'),
        ],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] },
      );
    case 'darwin':
      return spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    default:
      return null;
  }
}

/** Keeps the computer awake while agents work. It ends with Deskterity, whatever happens. */
export class Awake {
  private readonly start: () => ChildProcess | null;
  private child: ChildProcess | null = null;

  constructor(run = start) {
    this.start = run;
  }

  set(isWanted: boolean): void {
    if (isWanted === (this.child !== null)) return;
    if (!isWanted) {
      this.child?.kill();
      this.child = null;
      return;
    }
    const child = this.start();
    child?.on('error', (error) => console.error('Deskterity:', error));
    // Closing Deskterity must not wait for it.
    child?.unref();
    this.child = child;
  }
}
