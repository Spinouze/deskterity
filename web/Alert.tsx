import { createContext, useContext } from 'react';
import type { ErrorCode } from '../shared/protocol.ts';
import { Icon } from './Icon.tsx';
import { ERROR } from './i18n.ts';
import { useOnPhone } from './phone.ts';
import { usePreferences } from './preferences.tsx';

export interface Trouble {
  /** Null when the program itself does not answer. */
  code: ErrorCode | null;
  onClose: () => void;
}
/** What just went wrong. A window over the page would hide it: each one shows it too. */
export const TroubleContext = createContext<Trouble | null>(null);

/** They are explained beside the field that they are about. */
const HAS_A_PLACE: ReadonlySet<ErrorCode> = new Set([
  'not-a-tool',
  'tool-exists',
  'key-refused',
  'service-unreachable',
  'films-not-found',
]);

export function Alert({ isInWindow = false }: { isInWindow?: boolean }) {
  const { language, t } = usePreferences();
  const isOnPhone = useOnPhone();
  const trouble = useContext(TroubleContext);
  if (!trouble) return null;
  const { code, onClose } = trouble;
  if (isInWindow && code !== null && HAS_A_PLACE.has(code)) return null;
  return (
    <div className="alert" role="alert">
      <p>
        {code !== null ? ERROR[code][language] : t(isOnPhone ? 'computerAway' : 'disconnected')}
      </p>
      {code !== null && (
        <button
          type="button"
          className="icon"
          aria-label={t('close')}
          title={t('close')}
          onClick={onClose}
        >
          <Icon name="cross" />
        </button>
      )}
    </div>
  );
}
