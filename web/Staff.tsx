import { useCallback, useRef, useState } from 'react';
import { fromRef, makersOf, teammatesOf, type Config, type Means } from '../shared/config.ts';
import type { Advice, ClientMessage, Conversation } from '../shared/protocol.ts';
import { isBusy } from './model.ts';
import { usePreferences } from './preferences.tsx';
import { wantedTeam } from './ModelPicker.tsx';
import { chiefNameOf } from './team.ts';
import { TeamRoom, useAdvice, type AdviceState } from './TeamRoom.tsx';
import { Window } from './Window.tsx';

interface Props extends Means {
  conversation: Conversation;
  config: Config;
  advice: AdviceState;
  send: (message: ClientMessage) => void;
  onClose: () => void;
}

/** Changes who does what in the middle of the work, alone or with the help of the lead. */
export function Staff({ conversation, config, advice, send, onClose, ...means }: Props) {
  const { t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [team, setTeam] = useState(() => wantedTeam(conversation));
  const [told, setTold] = useState<Pick<Advice, 'reasons' | 'summary'>>({
    reasons: {},
    summary: '',
  });
  const [text, setText] = useState('');
  const onAdvice = useCallback(({ team: next, reasons, summary }: Advice) => {
    setTeam(next);
    setTold({ reasons, summary });
  }, []);
  const { state, ask } = useAdvice(advice, send, onAdvice);
  const name = chiefNameOf(team.lead, means.providers);
  const isWorking = isBusy(conversation);
  const last =
    conversation.messages.findLast(({ from, isOwn }) => from === 'user' && !isOwn)?.text ?? '';
  const say = (words: string): string => words.replace('{name}', name);

  return (
    <Window ref={dialog} title={t('staffTitle')} className="wide staff" onClose={onClose}>
      <p className="hint">{t('teamHint')}</p>
      <TeamRoom
        {...means}
        config={config}
        team={team}
        reasons={told.reasons}
        send={send}
        onChange={(next) => {
          setTeam(next);
          setTold({ reasons: {}, summary: '' });
        }}
      />
      <div className="staff-ask">
        <label>
          {t('staffNext')}
          <input
            value={text}
            placeholder={t('staffExample')}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="button"
          disabled={state === 'working'}
          title={t('adviceHelp')}
          onClick={() => ask({ by: team.lead, text: text.trim() || last, lead: team.lead })}
        >
          {say(t('adviceAsk'))}
        </button>
      </div>
      <p className="hint" role="status">
        {state === 'working'
          ? say(t('adviceWorking'))
          : state === 'failed'
            ? say(t('adviceFailed'))
            : told.summary}
      </p>
      {isWorking && <p className="hint">{t('staffBusy')}</p>}
      <div className="actions">
        <button type="button" className="button" onClick={() => dialog.current?.close()}>
          {t('cancel')}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={state === 'working'}
          onClick={() => {
            const lead = fromRef(team.lead);
            send({
              type: 'staff',
              conversationId: conversation.id,
              provider: lead.provider,
              model: lead.model,
              effort: lead.effort ?? 'auto',
              team: teammatesOf(team, means.providers, means.tools),
              makers: makersOf(team),
            });
            dialog.current?.close();
          }}
        >
          {t('staffApply')}
        </button>
      </div>
    </Window>
  );
}
