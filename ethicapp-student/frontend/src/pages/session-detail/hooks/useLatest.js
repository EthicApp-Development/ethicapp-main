import { useLayoutEffect, useRef } from 'react';

/**
 * A ref that holds the latest `value`, for callbacks that run later (a
 * timer, a socket event) and must read what the last render saw. It is
 * brought up to date as the render commits, before any passive effect and
 * before the browser paints, so such a callback never reads an older render's
 * value; render itself never reads it (the React hooks rules).
 */
export function useLatest(value) {
  const ref = useRef(value);

  useLayoutEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}
