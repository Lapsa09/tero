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
 * Patient-facing copy, also registered in WhatsApp Manager as approved templates
 * (docs/whatsapp-plantillas.md). Changing a text here means getting it approved
 * again. Guardia messages always tell the patient to stay nearby; they never
 * suggest going home.
 */
export const MESSAGE_TEMPLATES: Record<QueueMode, Record<NotificationStage, string>> = {
  scheduled: {
    estimate:
      'Turno {{1}}: atención estimada {{2}} en {{3}}. Te avisamos cuando falte poco. Te guardamos el turno durante {{4}} desde el llamado.',
    get_ready: 'Turno {{1}}: faltan pocos pacientes. Acercate a {{2}} y esperá el llamado.',
    turn: 'Turno {{1}}: es tu turno en {{2}}. Acercate ahora.',
    repeat:
      'Turno {{1}}: es tu turno en {{2}}. Repetimos el llamado: si no lo escuchaste, acercate al mostrador.',
    absence: 'Turno {{1}}: no te pudimos ubicar. Podés reprogramar tu turno desde el mismo enlace.',
  },
  guardia: {
    estimate:
      'Ticket {{1}}: prioridad {{2}}. Espera estimada {{3}}. Quedate cerca de la guardia; te avisamos cuando te llamen.',
    get_ready: 'Ticket {{1}}: falta poco para tu atención. Acercate a {{2}} y esperá el llamado.',
    turn: 'Ticket {{1}}: es tu turno en {{2}}. Acercate ahora.',
    repeat:
      'Ticket {{1}}: es tu turno en {{2}}. Repetimos el llamado: si no lo escuchaste, acercate al mostrador.',
    absence:
      'Ticket {{1}}: no te pudimos ubicar. Acercate a enfermería para que te reevalúen; seguís en la guardia.',
  },
};

function templateParameters(context: MessageContext): string[] {
  const { stage, mode, code, serviceName, destination, eta, priority, graceMinutes } = context;
  switch (stage) {
    case 'absence':
      return [code];
    case 'turn':
    case 'repeat':
      return [code, destination || 'el mostrador'];
    case 'get_ready':
      return [code, serviceName];
    case 'estimate':
      return mode === 'guardia'
        ? [code, priority ? PRIORITY_LABELS[priority] : 'a definir', etaText(eta)]
        : [
            code,
            etaText(eta),
            serviceName,
            graceMinutes ? `${graceMinutes} minutos` : 'unos minutos',
          ];
  }
}

export interface MessageTemplate {
  /** Unprefixed name, e.g. `scheduled_get_ready`. */
  name: string;
  parameters: string[];
}

export function buildTemplate(context: MessageContext): MessageTemplate {
  return {
    name: `${context.mode}_${context.stage}`,
    parameters: templateParameters(context),
  };
}

export function buildMessage(context: MessageContext): string {
  const parameters = templateParameters(context);
  return MESSAGE_TEMPLATES[context.mode][context.stage].replace(
    /\{\{(\d+)\}\}/g,
    (_, position: string) => parameters[Number(position) - 1] ?? '',
  );
}
