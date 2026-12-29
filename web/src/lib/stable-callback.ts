import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * The same function every time, calling the newest `callback`; undefined while there is none.
 * For parts of the screen that only draw again when something they show changed (`memo`).
 */
export function useStableCallback<Args extends unknown[]>(
  callback: ((...args: Args) => void) | undefined,
): ((...args: Args) => void) | undefined {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  const stable = useCallback((...args: Args) => latest.current?.(...args), []);
  return callback && stable;
}
