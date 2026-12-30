import { describe, expect, it } from 'vitest';
import { absencePolicy, transition } from '../src/core/ticket-machine.js';

describe('ticket state machine', () => {
  it('calls a waiting ticket in both modes', () => {
    expect(transition({ mode: 'scheduled', status: 'waiting', action: 'call' })).toEqual({
      ok: true,
      status: 'called',
    });
    expect(transition({ mode: 'guardia', status: 'waiting', action: 'call' })).toEqual({
      ok: true,
      status: 'called',
    });
  });

  it('calls a called ticket again but not one already in attention', () => {
    expect(transition({ mode: 'guardia', status: 'called', action: 'call' })).toEqual({
      ok: true,
      status: 'called',
    });
    expect(transition({ mode: 'guardia', status: 'in_attention', action: 'call' }).ok).toBe(false);
  });

  it('walks called -> in attention -> attended', () => {
    expect(transition({ mode: 'scheduled', status: 'called', action: 'start' })).toEqual({
      ok: true,
      status: 'in_attention',
    });
    expect(transition({ mode: 'scheduled', status: 'in_attention', action: 'attend' })).toEqual({
      ok: true,
      status: 'attended',
    });
    expect(transition({ mode: 'guardia', status: 'called', action: 'attend' })).toEqual({
      ok: true,
      status: 'attended',
    });
  });

  it('allows a scheduled no-show before the call but not in guardia', () => {
    expect(transition({ mode: 'scheduled', status: 'waiting', action: 'mark_absent' })).toEqual({
      ok: true,
      status: 'absent',
    });
    const guardia = transition({ mode: 'guardia', status: 'waiting', action: 'mark_absent' });
    expect(guardia.ok).toBe(false);
    if (!guardia.ok) expect(guardia.code).toBe('INVALID_TRANSITION');
  });

  it('rejects attending a ticket that was never called', () => {
    const result = transition({ mode: 'scheduled', status: 'waiting', action: 'attend' });
    expect(result.ok).toBe(false);
  });

  it('reschedules only absent tickets', () => {
    expect(transition({ mode: 'scheduled', status: 'absent', action: 'reschedule' })).toEqual({
      ok: true,
      status: 'waiting',
    });
    expect(transition({ mode: 'scheduled', status: 'waiting', action: 'reschedule' }).ok).toBe(
      false,
    );
  });

  it('re-triages only waiting guardia tickets', () => {
    expect(transition({ mode: 'guardia', status: 'waiting', action: 'retriage' })).toEqual({
      ok: true,
      status: 'waiting',
    });
    expect(transition({ mode: 'scheduled', status: 'waiting', action: 'retriage' }).ok).toBe(false);
    expect(transition({ mode: 'guardia', status: 'called', action: 'retriage' }).ok).toBe(false);
  });

  it('keeps terminal tickets closed except for reschedule', () => {
    expect(transition({ mode: 'scheduled', status: 'attended', action: 'call' }).ok).toBe(false);
    expect(transition({ mode: 'scheduled', status: 'absent', action: 'call' }).ok).toBe(false);
  });

  it('defines a safe absence policy per mode', () => {
    expect(absencePolicy('scheduled').outcome).toBe('reschedule');
    expect(absencePolicy('guardia').outcome).toBe('retriage');
    expect(absencePolicy('guardia').patientMessage).toMatch(/seguís en la guardia/i);
  });
});
