import { useCallback, useRef } from 'react';

/** The same function at each drawing, that always does what the latest one says. */
export function useStable<Values extends unknown[], Result>(
  act: (...values: Values) => Result,
): (...values: Values) => Result {
  const latest = useRef(act);
  latest.current = act;
  return useCallback((...values: Values) => latest.current(...values), []);
}
