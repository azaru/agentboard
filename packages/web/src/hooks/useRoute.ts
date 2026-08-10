import { useCallback, useEffect, useState } from 'react';
import { parseAppRoute, type AppRoute } from '../view-models/router.js';

export function navigate(path: string): void {
  if (window.location.pathname === path) return;
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useAppRoute(): AppRoute {
  const [route, setRoute] = useState(() => parseAppRoute(window.location.pathname));
  useEffect(() => {
    const update = () => setRoute(parseAppRoute(window.location.pathname));
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return route;
}

export function useNavigate(): (path: string) => void {
  return useCallback((path: string) => navigate(path), []);
}
