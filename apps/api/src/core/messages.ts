import type { EtaRange, NotificationStage, QueueMode, TriagePriority } from '@turnera/shared';

export interface MessageContext {
  stage: NotificationStage;
  mode: QueueMode;
  code: string;
  serviceName: string;
  destination?: string | null;
  eta?: EtaRange | null;
  priority?: TriagePriority | null;
  graceMinutes?: number;
}

export const PRIORITY_LABELS: Record<TriagePriority, string> = {
  1: 'roja (atención inmediata)',
  2: 'naranja (urgente)',
  3: 'amarilla (demora)',
  4: 'verde (poco urgente)',
  5: 'azul (no urgente)',
};

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Argentina/Buenos_Aires',
  });
}

function etaText(eta?: EtaRange | null): string {
  if (!eta) return 'en los próximos minutos';
  return `entre las ${formatTime(eta.earliest)} y las ${formatTime(eta.latest)}`;
}

/**
 * Patient-facing copy. Guardia messages always tell the patient to stay nearby;
 * they never suggest going home.
 */
export function buildMessage(context: MessageContext): string {
  const { stage, mode, code, serviceName, destination, eta, priority, graceMinutes } = context;

  if (stage === 'absence') {
    if (mode === 'guardia') {
      return `Ticket ${code}: no te pudimos ubicar. Acercate a enfermería para que te reevalúen; seguís en la guardia.`;
    }
    return `Turno ${code}: no te pudimos ubicar. Podés reprogramar tu turno desde el mismo enlace.`;
  }

  if (stage === 'turn' || stage === 'repeat') {
    const where = destination ? ` en ${destination}` : '';
    const repeat =
      stage === 'repeat'
        ? ' Repetimos el llamado: si no lo escuchaste, acercate al mostrador.'
        : '';
    return `Turno ${code}: es tu turno${where}.${repeat}`;
  }

  if (stage === 'get_ready') {
    if (mode === 'guardia') {
      return `Ticket ${code}: falta poco para tu atención. Acercate a ${serviceName}.`;
    }
    return `Turno ${code}: faltan pocos pacientes. Acercate a ${serviceName}.`;
  }

  // estimate
  if (mode === 'guardia') {
    const label = priority ? PRIORITY_LABELS[priority] : 'a definir';
    return `Ticket ${code}: prioridad ${label}. Espera estimada ${etaText(eta)}. Quedate cerca de la guardia; te avisamos cuando te llamen.`;
  }

  const grace = graceMinutes
    ? ` Si llegás dentro de los ${graceMinutes} minutos del llamado, conservás tu turno.`
    : '';
  return `Turno ${code}: atención estimada ${etaText(eta)} en ${serviceName}. Te avisamos cuando falte poco.${grace}`;
}

/** Notifications a scheduled turn goes through, in order. */
export function stagedPlan(mode: QueueMode): NotificationStage[] {
  return mode === 'guardia' ? ['estimate', 'turn'] : ['estimate', 'get_ready', 'turn'];
}
