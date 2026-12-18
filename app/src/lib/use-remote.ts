import { useCallback, useEffect, useState } from "react";
import { errorMessage, isOffline } from "./api";

// Loads something from the server when the screen opens. `reload` fetches it again
// (after a change, or on pull-to-refresh) and resolves when done. `fetcher` must be
// stable (wrap it in useCallback) or it reloads on every render.
export function useRemote<T>(fetcher: () => Promise<T>, offlineMessage: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const describe = useCallback((err: unknown) => (isOffline(err) ? offlineMessage : errorMessage(err)), [offlineMessage]);

  useEffect(() => {
    let alive = true;
    fetcher().then(
      (data) => alive && setState({ data, error: null }),
      (err: unknown) => alive && setState((s) => ({ ...s, error: describe(err) })),
    );
    return () => {
      alive = false;
    };
  }, [fetcher, describe]);

  const reload = useCallback(async () => {
    try {
      setState({ data: await fetcher(), error: null });
    } catch (err) {
      setState((s) => ({ ...s, error: describe(err) }));
    }
  }, [fetcher, describe]);

  return { ...state, reload, setData: (data: T) => setState({ data, error: null }) };
}
