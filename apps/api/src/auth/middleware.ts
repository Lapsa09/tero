import type { NextFunction, Request, Response } from 'express';
import type { StaffRole } from '@turnera/shared';
import { effectiveStaffClaims, verifyToken, type StaffClaims } from './token.js';

declare global {
  // Express augments its Request through a global namespace: this is the
  // documented way to add `staff`, not a style choice.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      staff?: StaffClaims;
    }
  }
}

export const ROLE_PERMISSIONS: Record<StaffRole, string[]> = {
  admin: ['*'],
  reception: [
    'queue:read',
    'ticket:checkin',
    'ticket:call',
    'ticket:attend',
    'ticket:absent',
    'ticket:reschedule',
  ],
  nurse: [
    'queue:read',
    'ticket:checkin',
    'ticket:call',
    'ticket:attend',
    'ticket:absent',
    'ticket:reschedule',
    'ticket:triage',
  ],
  clinician: ['queue:read', 'ticket:call', 'ticket:start', 'ticket:attend'],
};

export function hasPermission(role: StaffRole, permission: string): boolean {
  const permissions = ROLE_PERMISSIONS[role];
  return permissions.includes('*') || permissions.includes(permission);
}

function readBearer(request: Request): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

export function authenticate(secret: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const token = readBearer(request);
    const claims = token ? effectiveStaffClaims(verifyToken(token, secret)) : null;
    if (!claims) {
      response.status(401).json({ error: 'unauthorized' });
      return;
    }
    request.staff = claims;
    next();
  };
}

export function requirePermission(permission: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const staff = request.staff;
    if (!staff) {
      response.status(401).json({ error: 'unauthorized' });
      return;
    }
    if (!hasPermission(staff.role, permission)) {
      response.status(403).json({ error: 'forbidden', permission });
      return;
    }
    next();
  };
}

export function requireRole(role: StaffRole) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (request.staff?.role !== role) {
      response.status(403).json({ error: 'forbidden', role });
      return;
    }
    next();
  };
}

export class EfectorAccessError extends Error {
  readonly status = 403;
  constructor(efectorId: string) {
    super(`staff is not allowed to access efector ${efectorId}`);
    this.name = 'EfectorAccessError';
  }
}

export function assertEfectorAccess(staff: StaffClaims, efectorId: string): void {
  if (staff.efectorId && staff.efectorId !== efectorId) {
    throw new EfectorAccessError(efectorId);
  }
}
