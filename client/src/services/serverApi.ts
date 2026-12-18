import type { ServerStatus } from '../types/map';

// Domyślnie używamy tego samego origin (działa przez proxy Vite oraz po zbudowaniu na PC)
export function getServerBaseUrl(): string {
  const customUrl = localStorage.getItem('euromap_server_url');
  if (customUrl && customUrl.trim().length > 0) {
    return customUrl.replace(/\/+$/, '');
  }
  return window.location.origin;
}

export async function fetchServerStatus(signal?: AbortSignal): Promise<ServerStatus> {
  const baseUrl = getServerBaseUrl();
  const res = await fetch(`${baseUrl}/api/status`, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`Serwer zwrócił kod ${res.status}`);
  }

  return (await res.json()) as ServerStatus;
}
