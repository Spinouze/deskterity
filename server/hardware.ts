import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import { promisify } from 'node:util';
import type { Disk } from '../shared/protocol.ts';

const GB = 1024 ** 3;
const run = promisify(execFile);
const ask = async (command: string, args: string[], timeout = 5000): Promise<string> =>
  (await run(command, args, { timeout, windowsHide: true })).stdout;

export interface Hardware {
  /** Memory of the largest graphics card, in GB. 0 when there is none. */
  graphics: number;
  memory: number;
}

/** Windows keeps the memory of each card, of any brand, as a hexadecimal number. */
export const readWindowsCards = (output: string): number[] =>
  [...output.matchAll(/qwMemorySize\s+REG_QWORD\s+(0x[\da-f]+)/gi)].map(
    ([, size = '0']) => Number(size) / GB,
  );

const CARDS = String.raw`HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}`;

async function readLinuxCards(): Promise<number[]> {
  const root = '/sys/class/drm';
  const amd = (await readdir(root).catch(() => [])).map(async (card) =>
    Number(await readFile(`${root}/${card}/device/mem_info_vram_total`, 'utf8').catch(() => 0)),
  );
  const nvidia = await ask('nvidia-smi', [
    '--query-gpu=memory.total',
    '--format=csv,noheader,nounits',
  ]).catch(() => '');
  return [
    ...(await Promise.all(amd)).map((size) => size / GB),
    ...nvidia.split('\n').map((size) => Number(size) / 1024),
  ];
}

export async function readHardware(): Promise<Hardware> {
  const memory = os.totalmem() / GB;
  if (process.platform === 'darwin') {
    // Apple chips share the memory: most of it may serve the graphics.
    return { graphics: process.arch === 'arm64' ? memory * 0.7 : 0, memory };
  }
  const cards =
    process.platform === 'win32'
      ? readWindowsCards(
          await ask('reg', ['query', CARDS, '/s', '/v', 'HardwareInformation.qwMemorySize']).catch(
            // One protected key makes the command fail after it printed the others.
            (error: { stdout?: string }) => error.stdout ?? '',
          ),
        )
      : await readLinuxCards();
  return { graphics: Math.max(0, ...cards), memory };
}

export interface Nvidia {
  name: string;
  /** In GB. */
  memory: number;
  /** The first number of the version of the driver. */
  driver: number;
}

/** The largest card of NVIDIA. Null when there is none. */
export async function readNvidia(): Promise<Nvidia | null> {
  const answer = await ask('nvidia-smi', [
    '--query-gpu=memory.total,driver_version,name',
    '--format=csv,noheader,nounits',
  ]).catch(() => '');
  const cards = answer.split('\n').flatMap((line): Nvidia[] => {
    const [memory = '', driver = '', ...name] = line.split(',').map((part) => part.trim());
    const size = Number.parseFloat(memory) / 1024;
    return size > 0 ? [{ name: name.join(', '), memory: size, driver: parseInt(driver, 10) }] : [];
  });
  return cards.toSorted((a, b) => b.memory - a.memory)[0] ?? null;
}

/** "F SSD/NVMe", one line for each letter. Disks of the network have none. */
const DISKS = `$kinds = @{}
Get-PhysicalDisk | ForEach-Object { $kinds[[string]$_.DeviceId] = "$($_.MediaType)/$($_.BusType)" }
Get-Partition | Where-Object DriveLetter | ForEach-Object { "$($_.DriveLetter) $($kinds[[string]$_.DiskNumber])" }`;

export function readDiskKinds(output: string): Map<string, boolean | null> {
  const kinds = [...output.matchAll(/^([A-Z]) (\S*)\s*$/gm)].map(([, letter = '', kind = '']) => {
    const isSlow = /HDD|USB/i.test(kind);
    return [letter, isSlow ? false : /SSD|NVMe/i.test(kind) ? true : null] as const;
  });
  return new Map(kinds);
}

/** The disks inside this computer, with their free space. */
export async function readDisks(): Promise<Disk[]> {
  if (process.platform !== 'win32') return [];
  const script = Buffer.from(DISKS, 'utf16le').toString('base64');
  const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', script];
  const kinds = readDiskKinds(await ask('powershell.exe', args, 20_000).catch(() => ''));
  // The disk of Windows is always there, even when nothing answers.
  if (kinds.size === 0) kinds.set((process.env.SystemDrive ?? 'C:').slice(0, 1), null);
  const disks = [...kinds].map(async ([letter, isFast]): Promise<Disk[]> => {
    if (!existsSync(`${letter}:\\`)) return [];
    const { bavail, bsize } = await statfs(`${letter}:\\`);
    return [{ letter, free: Math.floor((bavail * bsize) / 1e9), isFast }];
  });
  return (await Promise.all(disks.map((one) => one.catch(() => [])))).flat();
}
