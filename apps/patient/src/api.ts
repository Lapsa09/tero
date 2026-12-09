import { createTurneraClient } from '@turnera/shared';

export const client = createTurneraClient({
  baseUrl: import.meta.env.VITE_API_URL ?? 'http://localhost:3000',
});

export function tokenFromPath(): string | null {
  const match = window.location.pathname.match(/^\/t\/([^/]+)\/?$/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}
