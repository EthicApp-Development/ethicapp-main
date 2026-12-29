import { useEffect, useRef } from 'react';

/**
 * A ref that holds the latest `value`, for callbacks that run later (a
 * timer, a document listener) and must read what the last render saw.
 */
export function useLatest(value) {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}
