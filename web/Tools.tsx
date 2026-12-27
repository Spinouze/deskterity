import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ClientMessage, ErrorCode, ToolInfo } from '../shared/protocol.ts';
import { ERROR, TOOL_STATUS } from './i18n.ts';
import { usePreferences } from './preferences.tsx';
import { useSure } from './Sure.tsx';
import { knownName, missingTools } from './tools-known.ts';
import { Window } from './Window.tsx';

interface ToolProps {
  tool: ToolInfo;
  /** Signing in here is the next thing to do. */
  isNext: boolean;
  send: (message: ClientMessage) => void;
}

function Tool({ tool, isNext, send }: ToolProps) {
  const { expert, language, t } = usePreferences();
  const { name, target, status, tools, problem, loginUrl } = tool;
  const isOn = status !== 'off';
  const title = knownName(name);
  const { ask, sure } = useSure();
  return (
    <li data-status={status}>
      <header>
        <b>{title}</b>
        <span className="status">{TOOL_STATUS[status][language]}</span>
        {status === 'login' && loginUrl !== null && (
          <a
            className={isNext ? 'button primary' : 'button'}
            href={loginUrl}
            target="_blank"
            rel="noreferrer"
          >
            {t('signIn')}
          </a>
        )}
        {status === 'failed' && (
          <button className="button" onClick={() => send({ type: 'retry-tool', name })}>
            {t('retry')}
          </button>
        )}
        <button className="button" onClick={() => send({ type: 'switch-tool', name, isOn: !isOn })}>
          {isOn ? t('switchOff') : t('switchOn')}
        </button>
        <button
          className="button"
          onClick={() =>
            ask({
              text: t('confirmRemoveTool'),
              yes: `${t('remove')} ${title}`,
              onYes: () => send({ type: 'remove-tool', name }),
            })
          }
        >
          {t('remove')}
        </button>
        {sure}
      </header>
      {expert && <code>{target}</code>}
      {problem !== null && <p className="problem">{problem}</p>}
      {tools.length > 0 && (
        <details>
          <summary>{t('abilities')}</summary>
          <p>{tools.join(', ')}</p>
        </details>
      )}
    </li>
  );
}

interface Props {
  tools: ToolInfo[];
  error: ErrorCode | null;
  send: (message: ClientMessage) => void;
  onAsk: () => void;
  onClose: () => void;
}

export function Tools({ tools, error, send, onAsk, onClose }: Props) {
  const { expert, language, t } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [name, setName] = useState('');

  // The form empties once its tool is in the list.
  const count = useRef(tools.length);
  useEffect(() => {
    if (tools.length > count.current) {
      setText('');
      setName('');
    }
    count.current = tools.length;
  }, [tools.length]);

  const known = missingTools(tools);
  const next = tools.find(({ status }) => status === 'login');

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    send({ type: 'add-tool', text, name });
  };

  return (
    <Window ref={dialog} title={t('tools')} onClose={onClose}>
      {tools.length === 0 && <p className="hint">{t('toolsHelp')}</p>}
      <ul className="tools">
        {tools.map((tool) => (
          <Tool key={tool.name} tool={tool} isNext={tool === next} send={send} />
        ))}
      </ul>
      {known.length > 0 && (
        <>
          <h3>{t('knownTools')}</h3>
          <ul className="offers">
            {known.map((one) => (
              <li key={one.id}>
                <span>
                  <b>{one.name}</b>{' '}
                  <small>
                    {one.help[language]} {one.hasAccount && t('thenSignIn')}
                  </small>
                </span>
                <button
                  type="button"
                  className="button"
                  aria-label={`${t('connect')} ${one.name}`}
                  title={one.text}
                  onClick={() => send({ type: 'add-tool', text: one.text, name: one.id })}
                >
                  {t('connect')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>{t(known.length > 0 ? 'otherTool' : 'addTool')}</h3>
      <button
        className={next ? 'button' : 'button primary'}
        title={t('askAnAiHelp')}
        onClick={() => {
          dialog.current?.close();
          onAsk();
        }}
      >
        {t('askAnAi')}
      </button>
      <details className="more" open={expert}>
        <summary>
          <b>{t('byHand')}</b>
        </summary>
        <form className="add-tool" onSubmit={submit}>
          <label>
            {t('toolText')}
            <textarea
              className="yaml"
              rows={4}
              spellCheck={false}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={'https://mcp.example.com/mcp\nnpx -y example-mcp'}
            />
          </label>
          <label>
            {t('toolName')}
            <input value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <p className="hint">{t('toolTrust')}</p>
          {(error === 'not-a-tool' || error === 'tool-exists') && (
            <p className="problem" role="alert">
              {ERROR[error][language]}
            </p>
          )}
          <div className="actions">
            <button className="button" disabled={!text.trim()}>
              {t('connectTool')}
            </button>
          </div>
        </form>
      </details>
    </Window>
  );
}
