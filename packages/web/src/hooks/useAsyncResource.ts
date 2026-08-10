import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserFacingError } from '../api/client.js';
import { toUserFacingError } from '../api/client.js';

export interface AsyncResource<T> {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  error: UserFacingError | null;
  reload(): void;
}

export function useAsyncResource<T>(
  load: () => Promise<T>,
  dependencies: readonly unknown[],
): AsyncResource<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<UserFacingError | null>(null);
  const [generation, setGeneration] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(() => {
    setGeneration((current) => current + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    if (data === null) setLoading(true);
    else setRefreshing(true);
    void loadRef.current()
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setLoading(false);
        setRefreshing(false);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(toUserFacingError(reason));
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
    // `generation` is intentionally the only local trigger. The caller's deps
    // are spread so project/session/client changes start a fresh request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...dependencies, generation]);

  return { data, loading, refreshing, error, reload };
}
