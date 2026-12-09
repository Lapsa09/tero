import type { EtaRange, TicketStatus, TriagePriority } from '@turnera/shared';

export const PRIORITY_LABEL: Record<TriagePriority, string> = {
  1: 'Rojo',
  2: 'Naranja',
  3: 'Amarillo',
  4: 'Verde',
  5: 'Azul',
};

export const STATUS_LABEL: Record<TicketStatus, string> = {
  waiting: 'Esperando',
  called: 'Llamado',
  in_attention: 'En atención',
  attended: 'Atendido',
  absent: 'Ausente',
};

export function waitMinutes(iso: string | null): number | null {
  if (!iso) return null;
  const diff = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.round(diff / 60_000));
}

export function formatClock(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function etaLabel(eta: EtaRange | null): string | null {
  if (!eta) return null;
  const earliest = formatClock(eta.earliest);
  const latest = formatClock(eta.latest);
  return earliest === latest ? `≈ ${earliest}` : `≈ ${earliest}–${latest}`;
}

export function etaConfidenceLabel(eta: EtaRange | null): string | null {
  if (!eta) return null;
  if (eta.confidence === 'high') return 'estimación firme';
  if (eta.confidence === 'medium') return 'estimación razonable';
  return 'estimación inicial';
}

export function shortCode(code: string): string {
  return code.replace(/^[TG]-/, '');
}
