import { describe, expect, it } from 'vitest';
import { buildMessage } from '../src/core/messages.js';

describe('patient messages', () => {
  it('includes the destination in the turn call', () => {
    const message = buildMessage({
      stage: 'turn',
      mode: 'scheduled',
      code: 'T-AB12',
      serviceName: 'Clínica médica',
      destination: 'Consultorio 3',
    });
    expect(message).toContain('Consultorio 3');
    expect(message).toContain('T-AB12');
  });

  it('tells guardia patients to stay nearby and never to go home', () => {
    const estimate = buildMessage({
      stage: 'estimate',
      mode: 'guardia',
      code: 'G-AB12',
      serviceName: 'Guardia',
      priority: 2,
      eta: {
        earliest: '2026-01-01T12:00:00.000Z',
        latest: '2026-01-01T12:30:00.000Z',
        confidence: 'medium',
        sampleSize: 12,
      },
    });
    expect(estimate).toMatch(/quedate cerca/i);
    expect(estimate).not.toMatch(/casa|domicilio|volvé/i);
    expect(estimate).toContain('naranja');
  });

  it('repeats a guardia call with its destination and never suggests leaving', () => {
    const message = buildMessage({
      stage: 'repeat',
      mode: 'guardia',
      code: 'G-AB12',
      serviceName: 'Guardia',
      destination: 'Box 2',
    });
    expect(message).toMatch(/repetimos el llamado/i);
    expect(message).toContain('Box 2');
    expect(message).not.toMatch(/casa|domicilio|volvé/i);
  });

  it('offers a new turn after a scheduled absence', () => {
    const message = buildMessage({
      stage: 'absence',
      mode: 'scheduled',
      code: 'T-AB12',
      serviceName: 'Clínica médica',
    });
    expect(message).toMatch(/reprogramar/i);
  });

  it('sends guardia absences back to triage', () => {
    const message = buildMessage({
      stage: 'absence',
      mode: 'guardia',
      code: 'G-AB12',
      serviceName: 'Guardia',
    });
    expect(message).toMatch(/enfermería/i);
    expect(message).toMatch(/seguís en la guardia/i);
  });
});
