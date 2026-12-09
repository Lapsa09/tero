import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { signToken, verifyToken } from '../src/auth/token.js';
import { hasPermission } from '../src/auth/middleware.js';

const secret = 'test-secret-that-is-long-enough-0123456789';

describe('staff and patient tokens', () => {
  it('signs and verifies staff claims', () => {
    const token = signToken(
      {
        kind: 'staff',
        sub: 'user-1',
        role: 'nurse',
        tenantId: 'tenant-1',
        efectorId: 'efector-1',
      },
      secret,
      60,
    );
    const claims = verifyToken(token, secret);
    expect(claims).toMatchObject({
      kind: 'staff',
      sub: 'user-1',
      role: 'nurse',
      tenantId: 'tenant-1',
    });
  });

  it('signs patient links scoped to one ticket', () => {
    const token = signToken(
      { kind: 'patient', ticketId: 'ticket-1', tenantId: 'tenant-1' },
      secret,
      60,
    );
    expect(verifyToken(token, secret)).toMatchObject({
      kind: 'patient',
      ticketId: 'ticket-1',
    });
  });

  it('rejects tampered and expired tokens', () => {
    const token = signToken(
      { kind: 'patient', ticketId: 'ticket-1', tenantId: 'tenant-1' },
      secret,
      -1,
    );
    expect(verifyToken(token, secret)).toBeNull();
    const valid = signToken(
      { kind: 'patient', ticketId: 'ticket-1', tenantId: 'tenant-1' },
      secret,
      60,
    );
    expect(verifyToken(`${valid}x`, secret)).toBeNull();
    expect(verifyToken(valid, 'another-secret-that-is-long-enough-0123456789')).toBeNull();
  });
});

describe('password hashing', () => {
  it('verifies the right password and rejects the wrong one', () => {
    const stored = hashPassword('Turnera123!');
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('Turnera123!', stored)).toBe(true);
    expect(verifyPassword('wrong-password', stored)).toBe(false);
    expect(verifyPassword('Turnera123!', 'garbage')).toBe(false);
  });
});

describe('role permissions', () => {
  it('limits triage to nurses and admins', () => {
    expect(hasPermission('reception', 'ticket:triage')).toBe(false);
    expect(hasPermission('nurse', 'ticket:triage')).toBe(true);
    expect(hasPermission('admin', 'ticket:triage')).toBe(true);
  });

  it('lets reception check in and call but not start attention', () => {
    expect(hasPermission('reception', 'ticket:checkin')).toBe(true);
    expect(hasPermission('reception', 'ticket:call')).toBe(true);
    expect(hasPermission('reception', 'ticket:start')).toBe(false);
  });
});
