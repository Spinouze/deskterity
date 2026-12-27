import { createContext, useContext } from 'react';
import { usePreferences } from './preferences.tsx';
import type { SendMessage } from './server.ts';

/** Whether Deskterity starts with the computer. Null where it cannot be done. */
export const StartupContext = createContext<boolean | null>(null);

export function StartupSwitch({ send }: { send: SendMessage }) {
  const { t } = usePreferences();
  const isOn = useContext(StartupContext);
  if (isOn === null) return null;
  return (
    <label className="check" title={t('startupHelp')}>
      <input
        type="checkbox"
        checked={isOn}
        onChange={(event) => send({ type: 'startup', isOn: event.target.checked })}
      />
      {t('startup')}
    </label>
  );
}

/** What a planned request needs to leave. */
export function ScheduledHelp() {
  const { t } = usePreferences();
  const isOn = useContext(StartupContext);
  return (
    <p className="hint">
      {t('scheduledHelp')} {isOn !== true && t('scheduledRestart')}
    </p>
  );
}
