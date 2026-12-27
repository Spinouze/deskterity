import type { Conversation, Project } from '../shared/protocol.ts';
import { seenWith } from './accounts.ts';
import { AddProject } from './AddProject.tsx';
import { Archives } from './Archives.tsx';
import { Arrange } from './Arrange.tsx';
import { ChangesWindow } from './Changes.tsx';
import { ImportOld } from './ImportOld.tsx';
import { ManageProject } from './Manage.tsx';
import { isBusy } from './model.ts';
import { wantedOf } from './ModelPicker.tsx';
import { Palette, type Action } from './Palette.tsx';
import { usePreferences } from './preferences.tsx';
import { Scheduled } from './Scheduled.tsx';
import type { SendMessage, ServerState } from './server.ts';
import { Settings } from './Settings.tsx';
import { Staff } from './Staff.tsx';
import { Tools } from './Tools.tsx';
import { Usage } from './Usage.tsx';
import { Versions } from './Versions.tsx';
import type { Windows } from './windows.ts';

interface OpenWindowsProps {
  state: ServerState;
  send: SendMessage;
  windows: Windows;
  current: Conversation | undefined;
  /** All the conversations, from the latest. */
  latest: Conversation[];
  /** As they are in the list. */
  projects: Project[];
  /** The projects and their copies, with a name. */
  places: Project[];
  actions: Action[];
  onOpen: (id: string | null) => void;
  /** The message that a search found, if it is one. */
  onFound: (id: string, messageId: string | null) => void;
  onDelete: (conversation: Conversation) => void;
  /** Prepares a message for the agents. */
  onAsk: (text: string) => void;
  /** Prepares a new request. */
  onStart: (text: string) => void;
}

/** The windows over the page, when they are open. */
export function OpenWindows({
  state,
  send,
  windows,
  current,
  latest,
  projects,
  places,
  actions,
  onOpen,
  onFound,
  onDelete,
  onAsk,
  onStart,
}: OpenWindowsProps) {
  const { t } = usePreferences();
  const { config } = state.settings;
  const versionedPlace = places.find(({ folder }) => folder === windows.versioned);
  return (
    <>
      {windows.managed && (
        <ManageProject project={windows.managed} send={send} onClose={() => windows.manage(null)} />
      )}
      {windows.has('add') && (
        <AddProject
          home={state.projectsHome}
          listing={state.listing}
          send={send}
          onClose={() => windows.hide('add')}
        />
      )}
      {windows.has('archives') && (
        <Archives
          conversations={latest.filter(({ isArchived }) => isArchived)}
          projects={state.projects}
          send={send}
          onOpen={onOpen}
          onDelete={onDelete}
          onClose={() => windows.hide('archives')}
        />
      )}
      {windows.has('search') && (
        <Palette
          actions={actions}
          conversations={latest}
          projects={state.projects}
          found={state.found}
          send={send}
          onOpen={onFound}
          onClose={() => windows.hide('search')}
        />
      )}
      {current && windows.reviewed !== null && (
        <ChangesWindow
          conversation={current}
          messageId={windows.reviewed}
          review={state.review}
          isBusy={latest.some((one) => one.folder === current.folder && isBusy(one))}
          send={send}
          onClose={() => windows.review(null)}
        />
      )}
      {versionedPlace && (
        <Versions
          folder={versionedPlace.folder}
          name={versionedPlace.name}
          news={state.git}
          conversation={
            current?.folder === windows.versioned
              ? current
              : latest.find((one) => one.folder === windows.versioned)
          }
          isCopy={!state.projects.some(({ folder }) => folder === windows.versioned)}
          send={send}
          onAsk={onAsk}
          onClose={() => windows.showVersions(null)}
        />
      )}
      {windows.has('arrange') && <Arrange onClose={() => windows.hide('arrange')} />}
      {windows.has('staff') && current && config && (
        <Staff
          conversation={current}
          config={config}
          providers={seenWith(state.providers, wantedOf(current))}
          tools={state.tools}
          direct={state.direct}
          advice={state.advice}
          send={send}
          onClose={() => windows.hide('staff')}
        />
      )}
      {windows.has('usage') && (
        <Usage
          conversations={latest}
          projects={projects}
          providers={state.providers}
          current={current}
          spent={state.spent}
          config={config}
          send={send}
          onClose={() => windows.hide('usage')}
        />
      )}
      {windows.has('tools') && (
        <Tools
          tools={state.tools}
          error={state.error}
          send={send}
          onAsk={() => onStart(t('askAnAiText'))}
          onClose={() => windows.hide('tools')}
        />
      )}
      {windows.has('scheduled') && (
        <Scheduled
          scheduled={state.scheduled}
          conversations={latest}
          projects={state.projects}
          send={send}
          onOpen={onOpen}
          onClose={() => windows.hide('scheduled')}
        />
      )}
      {windows.has('import') && (
        <ImportOld state={state} send={send} onClose={() => windows.hide('import')} />
      )}
      {windows.settings && config && (
        <Settings
          error={state.error}
          config={config}
          settings={state.settings}
          providers={state.providers}
          tools={state.tools}
          direct={state.direct}
          voices={state.voices}
          start={windows.settings}
          onImport={() => windows.show('import')}
          send={send}
          onClose={() => windows.showSettings(null)}
        />
      )}
    </>
  );
}
