import { useEffect, useState } from 'react';

/**
 * Hash routes (no router dependency; the app has two pages):
 *   #/                         document list
 *   #/documents/:id            document, latest extracted version
 *   #/documents/:id/v/:n       document, a specific version (read-only unless it is the active one)
 */
export type Route = { page: 'list' } | { page: 'document'; id: string; version: number | null };

export function parseRoute(hash: string): Route {
  const match = /^#\/documents\/([^/]+)(?:\/v\/(\d+))?\/?$/.exec(hash);
  if (!match?.[1]) return { page: 'list' };
  return { page: 'document', id: decodeURIComponent(match[1]), version: match[2] ? Number(match[2]) : null };
}

export function documentHref(id: string, version?: number | null): string {
  return `#/documents/${encodeURIComponent(id)}${version ? `/v/${version}` : ''}`;
}

export function navigate(href: string): void {
  window.location.hash = href.replace(/^#/, '');
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
