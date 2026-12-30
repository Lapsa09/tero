import { describe, expect, it } from 'vitest';
import { nextCallStep, type CallCycle } from '../src/core/guardia-calls.js';

const calledAt = new Date('2026-01-01T12:00:00.000Z');
const after = (seconds: number) => new Date(calledAt.getTime() + seconds * 1000);
const policy = { repeatSeconds: 90, maxRepeats: 2 };

const step = (seconds: number, overrides: Partial<CallCycle> = {}) =>
  nextCallStep(
    {
      mode: 'guardia',
      status: 'called',
      callCycleAt: calledAt,
      repeatCount: 0,
      escalatedAt: null,
      onMyWayAt: null,
      ...overrides,
    },
    after(seconds),
    policy,
  );

describe('unanswered guardia calls', () => {
  it('repeats at 1:30 and 3:00 and escalates at 4:30', () => {
    expect(step(89)).toEqual({ type: 'wait' });
    expect(step(90)).toEqual({ type: 'repeat', repeatCount: 1 });
    expect(step(179, { repeatCount: 1 })).toEqual({ type: 'wait' });
    expect(step(180, { repeatCount: 1 })).toEqual({ type: 'repeat', repeatCount: 2 });
    expect(step(269, { repeatCount: 2 })).toEqual({ type: 'wait' });
    expect(step(270, { repeatCount: 2 })).toEqual({ type: 'escalate' });
    expect(step(600, { repeatCount: 2, escalatedAt: after(270) })).toEqual({ type: 'wait' });
  });

  it('catches up with a single step after an outage', () => {
    expect(step(200)).toEqual({ type: 'repeat', repeatCount: 2 });
    expect(step(3600)).toEqual({ type: 'escalate' });
  });

  it('stops repeating but still escalates when the patient says they are coming', () => {
    const onMyWayAt = after(30);
    expect(step(90, { onMyWayAt })).toEqual({ type: 'wait' });
    expect(step(180, { onMyWayAt })).toEqual({ type: 'wait' });
    expect(step(270, { onMyWayAt })).toEqual({ type: 'escalate' });
    expect(step(90, { onMyWayAt: after(-30) })).toEqual({ type: 'repeat', repeatCount: 1 });
  });

  it('leaves scheduled queues, answered calls and calls made in HSI alone', () => {
    expect(step(900, { mode: 'scheduled' })).toEqual({ type: 'wait' });
    expect(step(900, { status: 'in_attention' })).toEqual({ type: 'wait' });
    expect(step(900, { status: 'waiting' })).toEqual({ type: 'wait' });
    expect(step(900, { callCycleAt: null })).toEqual({ type: 'wait' });
  });
});
