import { spawn } from 'node:child_process';
import path from 'node:path';

/** A Windows shortcut. */
export interface Link {
  /** Null: on the desktop, wherever it is. */
  file: string | null;
  target: string;
  args: string;
  folder: string;
  icon: string;
}

// The values travel in the environment, so that no name can be read as a command.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$file = if ($env:DK_FILE) { $env:DK_FILE } else { Join-Path ([Environment]::GetFolderPath('Desktop')) 'Deskterity.lnk' }
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$link.TargetPath = $env:DK_TARGET
$link.Arguments = $env:DK_ARGS
$link.WorkingDirectory = $env:DK_FOLDER
$link.IconLocation = $env:DK_ICON
$link.Description = 'Deskterity'
$link.Save()
`;

export const ICON = path.join(import.meta.dirname, 'deskterity.ico');

/** Runs a file of Deskterity without any console. */
export function hidden(entry: string, ...flags: string[]): Pick<Link, 'target' | 'args'> {
  return {
    target: path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'conhost.exe'),
    args: ['--headless', `"${process.execPath}"`, `"${entry}"`, ...flags].join(' '),
  };
}

export function makeLink({ file, target, args, folder, icon }: Link): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        DK_FILE: file ?? '',
        DK_TARGET: target,
        DK_ARGS: args,
        DK_FOLDER: folder,
        DK_ICON: icon,
      },
    });
    let problem = '';
    child.stderr.on('data', (text: Buffer) => (problem += String(text)));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(problem))));
  });
}
