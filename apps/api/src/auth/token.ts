import { createHmac, timingSafeEqual } from 'node:crypto';
import type { StaffRole } from '@turnera/shared';

export interface StaffClaims {
  kind: 'staff';
  sub: string;
  role: StaffRole;
  tenantId: string;
  efectorId: string | null;
  exp: number;
}

export interface PatientClaims {
  kind: 'patient';
  ticketId: string;
  tenantId: string;
  exp: number;
}

export type Claims = StaffClaims | PatientClaims;

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export type TokenInput = Omit<StaffClaims, 'exp'> | Omit<PatientClaims, 'exp'>;

export function signToken(claims: TokenInput, secret: string, ttlSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + ttlSeconds }),
  );
  const signature = sign(`${header}.${payload}`, secret);
  return `${header}.${payload}.${signature}`;
}

export function verifyToken(token: string, secret: string, now = Date.now()): Claims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  const expected = sign(`${header}.${payload}`, secret);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length) return null;
  if (!timingSafeEqual(providedBuffer, expectedBuffer)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Claims;
    if (!parsed || typeof parsed.exp !== 'number') return null;
    if (parsed.exp * 1000 <= now) return null;
    if (parsed.kind !== 'staff' && parsed.kind !== 'patient') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function effectiveStaffClaims(claims: Claims | null): StaffClaims | null {
  return claims?.kind === 'staff' ? claims : null;
}

export function effectivePatientClaims(claims: Claims | null): PatientClaims | null {
  return claims?.kind === 'patient' ? claims : null;
}
