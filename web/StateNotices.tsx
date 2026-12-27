import { useState } from 'react';
import { Alert } from './Alert.tsx';
import { usePreferences } from './preferences.tsx';
import type { ServerState } from './server.ts';

/** What the person should know about Deskterity itself. */
export function StateNotices({ isOutdated, damaged }: Pick<ServerState, 'isOutdated' | 'damaged'>) {
  const { t } = usePreferences();
  const [hasSeenDamage, setHasSeenDamage] = useState(false);
  return (
    <>
      {isOutdated && (
        <div className="notice" role="status">
          <p>{t('newVersion')}</p>
          <button className="button" onClick={() => location.reload()}>
            {t('reload')}
          </button>
        </div>
      )}
      <Alert />
      {damaged.length > 0 && !hasSeenDamage && (
        <div className="notice" role="status">
          <p>
            {t('damaged')} {damaged.join(', ')}
          </p>
          <button className="button" onClick={() => setHasSeenDamage(true)}>
            {t('close')}
          </button>
        </div>
      )}
    </>
  );
}
