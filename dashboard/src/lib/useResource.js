import { useCallback, useEffect, useRef, useState } from 'react';

// Loads data from an endpoint and exposes loading/data/error state plus a
// manual reload. Stale responses are discarded when dependencies change.
export function useResource(fetcher, deps = []) {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);
  const [state, setState] = useState({ loading: true, data: null, error: null });

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(async (background = false) => {
    const id = ++seq.current;
    setState((prev) => ({
      loading: true,
      error: null,
      data: background ? prev.data : null,
    }));
    try {
      const data = await fetcherRef.current();
      if (id === seq.current) {
        setState({ loading: false, data, error: null });
      }
      return data;
    } catch (error) {
      if (id === seq.current) {
        setState((prev) => ({ loading: false, data: background ? prev.data : null, error }));
      }
      return null;
    }
  }, deps);

  useEffect(() => {
    load(false);
    return () => {
      seq.current += 1;
    };
  }, [load]);

  const reload = useCallback(() => load(true), [load]);
  return { ...state, reload };
}
