import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { hidden, ICON, makeLink, type Link } from './links.ts';

/** Without any window: only for what was planned. */
export const BACKGROUND = '--background';

interface Options {
  /** The test version starts with another file, that changes it for the newest one. */
  starter?: string | undefined;
  /** What Windows opens when the person signs in. */
  folder?: string | undefined;
  make?: typeof makeLink;
}

const usualFolder = (): string | undefined =>
  process.platform === 'win32' && process.env.APPDATA
    ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
    : undefined;

/**
 * Starts Deskterity with Windows. It is a shortcut among those of the person, who can also see it
 * and turn it off in the settings of Windows. Nothing else remembers it: it cannot be wrong.
 */
export class Startup {
  private readonly file: string | null;
  private readonly link: Omit<Link, 'file'>;
  private readonly make: typeof makeLink;

  constructor({ starter, folder = usualFolder(), make = makeLink }: Options = {}) {
    const root = path.join(import.meta.dirname, '..');
    const launcher = path.join(root, '..', 'Deskterity.exe');
    const name = starter === undefined ? 'Deskterity' : 'Deskterity test';
    this.file = folder && existsSync(folder) ? path.join(folder, `${name}.lnk`) : null;
    this.make = make;
    const isInstalled = starter === undefined && existsSync(launcher);
    this.link = {
      ...(isInstalled
        ? { target: launcher, args: BACKGROUND }
        : hidden(starter ?? path.join(root, 'server', 'index.ts'), '--window', BACKGROUND)),
      folder: starter === undefined ? root : path.dirname(path.dirname(starter)),
      icon: isInstalled ? launcher : ICON,
    };
  }

  /** Null where it cannot be done. */
  get isOn(): boolean | null {
    return this.file === null ? null : existsSync(this.file);
  }

  async set(isOn: boolean): Promise<void> {
    if (this.file === null) throw new Error('Deskterity cannot start with this computer.');
    if (isOn) await this.make({ ...this.link, file: this.file });
    else await rm(this.file, { force: true });
  }
}
