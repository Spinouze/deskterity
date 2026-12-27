import path from 'node:path';
import type { ErrorCode, ProviderId } from '../shared/protocol.ts';
import { openFolder } from './computer.ts';
import type { FilmInstaller } from './film-install.ts';
import type { Pages } from './pages.ts';
import type { Phones } from './phones.ts';
import { SAME_PROGRAMS, type Providers } from './providers.ts';
import type { Asked, ComputerMessage } from './requests.ts';
import type { SettingsFile } from './settings.ts';
import type { Startup } from './startup.ts';
import type { OfflineVoices } from './voices.ts';

interface MachineOptions {
  startup?: Startup;
  phones?: Phones;
  voices?: OfflineVoices;
  installer?: FilmInstaller;
  providers: Providers;
  settings: SettingsFile;
  pages: Pages;
  discover: (only: readonly ProviderId[]) => Promise<void>;
}

/** What Deskterity installs or changes on this computer, when the person asks for it. */
export class Machine {
  private readonly options: MachineOptions;

  constructor(options: MachineOptions) {
    this.options = options;
  }

  async receive(message: ComputerMessage): Promise<ErrorCode | undefined> {
    const { voices, installer, settings, discover } = this.options;
    const { ai } = this.options.providers.local;
    // Downloads may take an hour: the page follows them without waiting for this answer.
    switch (message.type) {
      case 'startup':
        return this.start(message.isOn);
      case 'phones':
      case 'phone-place':
      case 'remove-phone':
        return this.usePhones(message);
      case 'open-data':
        openFolder(path.dirname(settings.file));
        break;
      case 'voice':
        if (!voices) return 'invalid-request';
        if (message.action === 'download') void voices.download(message.language);
        else if (message.action === 'cancel') voices.cancel(message.language);
        else await voices.remove(message.language);
        break;
      case 'pull-model':
        void ai.pull(message.model).then(() => discover(SAME_PROGRAMS));
        break;
      case 'remove-model':
        await ai.remove(message.model);
        await discover(SAME_PROGRAMS);
        break;
      case 'cancel-pull':
        ai.cancel();
        break;
      case 'install-films':
        void installer?.install(message.disk);
        break;
      case 'films':
        await installer?.[message.action]();
        break;
    }
    return undefined;
  }

  private async start(isOn: boolean): Promise<ErrorCode | undefined> {
    const { startup, pages } = this.options;
    try {
      await startup?.set(isOn);
    } catch (error) {
      console.error('Deskterity:', error);
      return 'startup-refused';
    }
    pages.broadcast({ type: 'startup', isOn: startup?.isOn ?? null });
    return undefined;
  }

  private async usePhones(
    message: Asked<'phones' | 'phone-place' | 'remove-phone'>,
  ): Promise<ErrorCode | undefined> {
    const { phones } = this.options;
    if (!phones) return 'phones-refused';
    if (message.type === 'remove-phone') await phones.remove(message.id);
    else if (message.type === 'phones' && message.action === 'invite') await phones.invite();
    else if (message.type === 'phones' && message.action === 'hide') phones.hide();
    else {
      try {
        if (message.type === 'phone-place') await phones.choose(message.place);
        else if (message.action === 'forget') await phones.forget();
        else await phones.turn(message.action === 'on');
      } catch (error) {
        console.error('Deskterity:', error);
        return 'phones-refused';
      }
    }
    return undefined;
  }
}
