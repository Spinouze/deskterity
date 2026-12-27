import { flushSync } from 'react-dom';
import type { Conversation, Task } from '../shared/protocol.ts';
import { seenWith } from './accounts.ts';
import { Chat } from './Chat.tsx';
import type { Sought } from './Messages.tsx';
import { usePreferences } from './preferences.tsx';
import type { SendMessage, ServerState } from './server.ts';
import { Splitter } from './Splitter.tsx';
import type { Windows } from './windows.ts';
import { Workshop } from './Workshop.tsx';

interface DiscussionProps {
  conversation: Conversation;
  state: ServerState;
  send: SendMessage;
  windows: Windows;
  /** The message that a search found. */
  sought: Sought | null;
  /** The one of the team to whom the next message goes. Null: the one that leads. */
  listener: Task | null;
  onListener: (task: Task | null) => void;
  /** On a small screen, the workshop takes the place of the discussion. */
  isAtDesks: boolean;
  onLeaveDesks: () => void;
}

/** An open conversation: the agents at their desks, and what is said. */
export function Discussion({
  conversation,
  state,
  send,
  windows,
  sought,
  listener,
  onListener,
  isAtDesks,
  onLeaveDesks,
}: DiscussionProps) {
  const { isCompact } = usePreferences();
  const providers = seenWith(state.providers, conversation);
  // The page did not receive the rest of it yet.
  if (conversation.isBrief) return <div className="zones" />;
  return (
    <div className="zones" data-only={isAtDesks ? 'desks' : 'chat'}>
      {(!isCompact || isAtDesks) && (
        <div className="stage">
          <Workshop
            conversation={conversation}
            providers={providers}
            send={send}
            onTalkTo={({ job }) => {
              onListener(job ?? null);
              flushSync(onLeaveDesks);
              document.getElementById('message')?.focus();
            }}
          />
        </div>
      )}
      {!isCompact && <Splitter zone="chat" />}
      <Chat
        conversation={conversation}
        providers={providers}
        listener={listener}
        onListener={onListener}
        error={state.error}
        onReview={windows.review}
        joined={state.joined}
        onVersions={windows.showVersions}
        sought={sought}
        names={state.names}
        config={state.settings.config}
        send={send}
      />
    </div>
  );
}
