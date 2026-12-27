import type { ReactNode } from 'react';
import { SignInsContext } from './accounts.ts';
import { TroubleContext } from './Alert.tsx';
import { FilmsContext } from './FilmInstall.tsx';
import { OnPhoneContext, PhonesContext } from './phone.ts';
import type { ServerState } from './server.ts';
import { StartupContext } from './Startup.tsx';

interface SurroundingsProps {
  state: ServerState;
  onErrorSeen: () => void;
  children: ReactNode;
}

/** What any part of the page may need to know, however deep it is. */
export function Surroundings({ state, onErrorSeen, children }: SurroundingsProps) {
  const { online, error, terminals } = state;
  const trouble =
    online && error === null ? null : { code: online ? error : null, onClose: onErrorSeen };
  // A program that signs in is shown with its account, not among the consoles of the person.
  const signIns = terminals?.list.filter(({ signIn }) => signIn) ?? null;
  return (
    <TroubleContext value={trouble}>
      <OnPhoneContext value={state.isPhone}>
        <SignInsContext value={signIns}>
          <PhonesContext value={state.phones}>
            <StartupContext value={state.startup}>
              <FilmsContext value={state.films}>{children}</FilmsContext>
            </StartupContext>
          </PhonesContext>
        </SignInsContext>
      </OnPhoneContext>
    </TroubleContext>
  );
}
