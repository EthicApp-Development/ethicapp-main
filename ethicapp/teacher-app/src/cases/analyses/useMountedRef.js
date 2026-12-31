import { useEffect, useRef } from 'react';

/**
 * A ref that is true while the component is mounted, so that a request that
 * answers after the panel or dialog closed changes nothing.
 */
export function useMountedRef() {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
