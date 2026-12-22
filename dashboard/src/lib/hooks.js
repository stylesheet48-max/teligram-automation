import { useCallback, useEffect, useState } from 'react';

/**
 * Runs an async loader and exposes consistent loading / error / data states
 * with a manual `reload()` trigger. Stale responses are ignored.
 */
export function useAsync(loader, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    Promise.resolve()
      .then(() => loader())
      .then(
        (data) => {
          if (alive) setState({ data, loading: false, error: null });
        },
        (error) => {
          if (alive) setState((prev) => ({ ...prev, loading: false, error }));
        },
      );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  const setData = useCallback((updater) => {
    setState((prev) => ({ ...prev, data: typeof updater === 'function' ? updater(prev.data) : updater }));
  }, []);

  return { data: state.data, loading: state.loading, error: state.error, reload, setData };
}

/** Simple hash router: returns the path segments, e.g. `#/content/5` → ['content', '5']. */
export function parseHash(hash) {
  const raw = String(hash || '#/').replace(/^#/, '');
  const path = raw.split('?')[0] || '/';
  return path.split('/').filter(Boolean);
}

export function useHashRoute() {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(window.location.hash));
      try {
        window.scrollTo({ top: 0, behavior: 'auto' });
      } catch {
        // ignore
      }
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(path) {
  const next = String(path || '/');
  window.location.hash = next.startsWith('#') ? next : `#${next.startsWith('/') ? next : `/${next}`}`;
}
