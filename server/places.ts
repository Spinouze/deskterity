import os from 'node:os';
import type { Conversation, ErrorCode } from '../shared/protocol.ts';
import { createFolder, isFolder, listFolder, openFolder } from './computer.ts';
import type { Copies } from './copies.ts';
import { FileNames } from './files.ts';
import type { Pages, Send } from './pages.ts';
import type { Projects } from './projects.ts';
import type { Asked, PlaceMessage } from './requests.ts';

interface PlacesOptions {
  projects: Projects;
  copies?: Copies;
  pages: Pages;
  conversations: () => Conversation[];
  /** The conversations of a project go with it. */
  empty: (project: string) => Promise<void>;
}

/** The projects of the person, and what a page can see of the folders. */
export class Places {
  private readonly options: PlacesOptions;
  private readonly names = new FileNames();

  constructor(options: PlacesOptions) {
    this.options = options;
  }

  async receive(message: PlaceMessage, send: Send): Promise<ErrorCode | undefined> {
    switch (message.type) {
      case 'browse':
        return this.browse(message.path || os.homedir(), send);
      case 'create-folder': {
        if (!(await isFolder(message.path))) return 'folder-not-found';
        const folder = await createFolder(message.path, message.name).catch(() => null);
        return folder === null ? 'folder-refused' : this.browse(folder, send);
      }
      case 'create-project': {
        const created = await this.options.projects.create(message.name).catch(() => null);
        if (!created) return 'folder-refused';
        this.show();
        return undefined;
      }
      case 'add-project': {
        const listing = await listFolder(message.folder);
        if (!listing) return 'folder-not-found';
        if (listing.isTooWide) return 'invalid-request';
        await this.options.projects.add(listing.path);
        this.show();
        return undefined;
      }
      case 'open-folder': {
        // Only known places: the page cannot open any folder of the computer.
        const folder = this.find(message.folder);
        if (folder === null) return 'invalid-request';
        if (!(await isFolder(folder))) return 'folder-not-found';
        openFolder(folder);
        return undefined;
      }
      case 'files': {
        const folder = this.find(message.folder);
        if (folder === null) return 'invalid-request';
        send({ ...message, files: await this.names.find(folder, message.text) });
        return undefined;
      }
      case 'copy-look': {
        const { folder } = message;
        const { projects, copies } = this.options;
        const project = projects.find(folder);
        if (!project || !copies) return 'invalid-request';
        send({ type: 'copy', folder, check: await copies.check(project.folder) });
        return undefined;
      }
      default:
        return this.change(message);
    }
  }

  /** The page cannot name another folder than those of the projects and of their copies. */
  find(folder: string): string | null {
    const project = this.options.projects.find(folder);
    if (project) return project.folder;
    const isCopy = this.options
      .conversations()
      .some((conversation) => conversation.apart && conversation.folder === folder);
    return isCopy ? folder : null;
  }

  show(): void {
    this.options.pages.broadcast({ type: 'projects', projects: this.options.projects.list });
  }

  private async browse(folder: string, send: Send): Promise<ErrorCode | undefined> {
    const listing = await listFolder(folder);
    if (!listing) return 'folder-not-found';
    send({ type: 'folder', listing });
    return undefined;
  }

  private async change(
    message: Asked<'rename-project' | 'remove-project' | 'project-wishes'>,
  ): Promise<ErrorCode | undefined> {
    const { projects, empty } = this.options;
    const project = projects.find(message.folder);
    if (!project) return 'invalid-request';
    if (message.type === 'rename-project') await projects.rename(project, message.name);
    else if (message.type === 'project-wishes') await projects.instruct(project, message.wishes);
    else {
      await empty(project.folder);
      await projects.remove(project);
    }
    this.show();
    return undefined;
  }
}
