import { createTurneraClient } from '@turnera/shared';

export const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export const TOKEN_KEY = 'turnera.console.token';

export const client = createTurneraClient({
  baseUrl: API_BASE,
  token: localStorage.getItem(TOKEN_KEY),
});

export function rememberToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  client.setToken(token);
}
