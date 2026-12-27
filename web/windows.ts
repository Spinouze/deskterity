import { useState } from 'react';
import type { Project } from '../shared/protocol.ts';
import type { Part } from './Settings.tsx';

/** The windows that open over the page. One may open over another. */
export type WindowName =
  'add' | 'archives' | 'arrange' | 'import' | 'scheduled' | 'search' | 'staff' | 'tools' | 'usage';

export interface Windows {
  has: (name: WindowName) => boolean;
  show: (name: WindowName) => void;
  hide: (name: WindowName) => void;
  /** The part of the settings that is shown. */
  settings: Part | null;
  showSettings: (part: Part | null) => void;
  /** The project whose name and wishes are shown. */
  managed: Project | null;
  manage: (project: Project | null) => void;
  /** The message whose changes are shown. */
  reviewed: string | null;
  review: (messageId: string | null) => void;
  /** The folder whose versions are shown: a project, or a copy of it. */
  versioned: string | null;
  showVersions: (folder: string | null) => void;
}

export function useWindows(): Windows {
  const [opened, setOpened] = useState<readonly WindowName[]>([]);
  const [settings, showSettings] = useState<Part | null>(null);
  const [managed, manage] = useState<Project | null>(null);
  const [reviewed, review] = useState<string | null>(null);
  const [versioned, showVersions] = useState<string | null>(null);
  return {
    has: (name) => opened.includes(name),
    show: (name) => setOpened((before) => [...before.filter((one) => one !== name), name]),
    hide: (name) => setOpened((before) => before.filter((one) => one !== name)),
    settings,
    showSettings,
    managed,
    manage,
    reviewed,
    review,
    versioned,
    showVersions,
  };
}
