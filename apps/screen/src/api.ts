import { createTurneraClient } from '@turnera/shared';

export const client = createTurneraClient({
  baseUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:3000',
});

export interface ScreenTarget {
  efectorId: string;
  serviceId: string;
}

/** Accepts both `/s/:efectorId/:serviceId` and `?efectorId=&serviceId=`. */
export function screenTarget(): ScreenTarget | null {
  const match = window.location.pathname.match(/^\/s\/([^/]+)\/([^/]+)\/?$/);
  if (match?.[1] && match[2]) {
    return { efectorId: decodeURIComponent(match[1]), serviceId: decodeURIComponent(match[2]) };
  }
  const params = new URLSearchParams(window.location.search);
  const efectorId = params.get('efectorId');
  const serviceId = params.get('serviceId');
  return efectorId && serviceId ? { efectorId, serviceId } : null;
}
