import type { ChatMessage, ProviderInfo } from '../shared/protocol.ts';
import { TASK } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import { faceOfRef } from './team.ts';

/** In an answer: who works with the lead for this request, and on what. */
export function CrewNote({
  request: { crew = [], isAuto },
  providers,
}: {
  request: ChatMessage;
  providers: ProviderInfo[];
}) {
  const { language, t } = usePreferences();
  const mates = crew.flatMap(({ seat, ...mate }) => (seat === 'lead' ? [] : [{ seat, ...mate }]));
  if (mates.length === 0 && !isAuto) return null;
  return (
    <div className="crew-note">
      <p>{t(mates.length === 0 ? 'aiByAuto' : isAuto ? 'crewByAuto' : 'crewWith')}</p>
      {mates.length > 0 && (
        <ul>
          {mates.map(({ seat, who, asked = [] }) => {
            const { name, color } = faceOfRef(who, providers);
            const words = asked.join(', ');
            return (
              <li key={seat + who} title={words || undefined}>
                <i style={{ background: color }} />
                <b>{name}</b>
                <span>{TASK[seat][language]}</span>
                {words && <span className="asked">{words}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
