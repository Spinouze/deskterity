import { useMemo } from 'react';
import { drawCharacter, type Character } from './character.ts';
import { usePreferences } from './preferences.tsx';

type Props = Omit<Character, 'cast' | 'tired' | 'crop'> & {
  isTired?: boolean;
  crop?: Character['crop'];
};

/** A character, dressed like the person chose. */
export function Drawing({ seed, role, pose, isTired = false, crop = false }: Props) {
  const { cast } = usePreferences();
  // The drawing only contains our own shapes, never text from an agent.
  const html = useMemo(
    () => ({ __html: drawCharacter({ seed, role, pose, tired: isTired, crop, cast }) }),
    [seed, role, pose, isTired, crop, cast],
  );
  return <span className="drawing" dangerouslySetInnerHTML={html} />;
}
