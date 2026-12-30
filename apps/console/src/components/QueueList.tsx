import type {
  QueueSnapshot,
  ServiceSummary,
  StaffIdentity,
  TicketView,
  TriagePriority,
} from '@turnera/shared';
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  etaConfidenceLabel,
  etaLabel,
  formatClock,
  shortCode,
  waitMinutes,
} from '../format.js';

type ActionName = 'call' | 'start' | 'attend' | 'mark_absent' | 'reschedule';

const can = (role: StaffIdentity['role'], action: ActionName): boolean => {
  if (role === 'admin') return true;
  switch (action) {
    case 'call':
      return role === 'reception' || role === 'nurse' || role === 'clinician';
    case 'start':
      return role === 'clinician';
    case 'attend':
      return true;
    case 'mark_absent':
    case 'reschedule':
      return role === 'reception' || role === 'nurse';
  }
};

export function QueueList({
  queue,
  service,
  user,
  onCallNext,
  busy,
  onAction,
  onTriage,
}: {
  queue: QueueSnapshot | null;
  service: ServiceSummary | null;
  user: StaffIdentity;
  onCallNext: () => void;
  busy: boolean;
  onAction: (ticket: TicketView, action: ActionName) => void;
  onTriage: (ticket: TicketView, priority: TriagePriority) => void;
}) {
  const tickets = queue?.tickets ?? [];
  const waiting = tickets.filter((ticket) => ticket.status === 'waiting');
  const oldest = queue?.oldestWaitingSince ? waitMinutes(queue.oldestWaitingSince) : null;

  return (
    <section className="card queue" aria-label="Cola del servicio">
      <div className="card-head">
        <h2>{service?.name ?? 'Cola'}</h2>
        <div className="queue-facts">
          <span className="fact">
            <strong>{queue?.waitingCount ?? 0}</strong> esperando
          </span>
          {oldest !== null ? (
            <span className={`fact ${oldest > 45 ? 'is-warn' : ''}`}>
              el más antiguo hace <strong>{oldest}′</strong>
            </span>
          ) : null}
        </div>
      </div>

      <div className="call-bar">
        <button
          className="primary big"
          onClick={onCallNext}
          disabled={busy || waiting.length === 0}
        >
          Llamar al siguiente
          <kbd>Alt L</kbd>
        </button>
        <p className="hint">
          El botón llama al primero de la lista. Usá el teclado si lo preferís.
        </p>
      </div>

      {tickets.length === 0 ? (
        <p className="empty">La cola está vacía. Los pacientes aparecen acá al hacer check-in.</p>
      ) : (
        <ul className="ticket-list" aria-live="polite">
          {tickets.map((ticket, index) => {
            const eta = etaLabel(ticket.eta);
            const waited = waitMinutes(ticket.checkedInAt ?? ticket.createdAt);
            return (
              <li
                key={ticket.id}
                className={`ticket status-${ticket.status} ${index === 0 ? 'is-next' : ''}`}
              >
                <div className="ticket-code" aria-hidden="true">
                  {shortCode(ticket.code)}
                </div>

                <div className="ticket-body">
                  <div className="ticket-line">
                    <strong>{ticket.patientName ?? ticket.displayName}</strong>
                    {ticket.priority ? (
                      <span className={`priority-chip p-${ticket.priority}`}>
                        {PRIORITY_LABEL[ticket.priority]}
                      </span>
                    ) : null}
                    <span className={`status-chip status-${ticket.status}`}>
                      {STATUS_LABEL[ticket.status]}
                    </span>
                  </div>
                  <div className="ticket-meta">
                    <span>{ticket.code}</span>
                    <span>espera {waited}′</span>
                    {ticket.scheduledAt ? (
                      <span>turno {formatClock(ticket.scheduledAt)}</span>
                    ) : null}
                    {eta ? (
                      <span title={etaConfidenceLabel(ticket.eta) ?? undefined}>{eta}</span>
                    ) : null}
                    {ticket.callCount > 0 ? <span>llamado ×{ticket.callCount}</span> : null}
                    {ticket.remoteWaiting ? <span className="tag">remoto</span> : null}
                  </div>
                  {ticket.status === 'called' && ticket.escalatedAt ? (
                    <p className="ticket-alert" role="alert">
                      No responde (llamado {formatClock(ticket.calledAt)}). Buscá al paciente.
                    </p>
                  ) : null}
                </div>

                <div className="ticket-actions">
                  {ticket.status === 'waiting' && can(user.role, 'call') ? (
                    <button className="action" onClick={() => onAction(ticket, 'call')}>
                      Llamar
                    </button>
                  ) : null}

                  {ticket.status === 'called' && can(user.role, 'start') ? (
                    <button className="action primary" onClick={() => onAction(ticket, 'start')}>
                      Iniciar
                    </button>
                  ) : null}

                  {(ticket.status === 'called' || ticket.status === 'in_attention') &&
                  can(user.role, 'attend') ? (
                    <button className="action" onClick={() => onAction(ticket, 'attend')}>
                      Atender
                    </button>
                  ) : null}

                  {ticket.status === 'called' && can(user.role, 'call') ? (
                    <button className="action ghost" onClick={() => onAction(ticket, 'call')}>
                      Re-llamar
                    </button>
                  ) : null}

                  {(ticket.status === 'called' || ticket.status === 'in_attention') &&
                  can(user.role, 'mark_absent') ? (
                    <button
                      className="action danger"
                      onClick={() => onAction(ticket, 'mark_absent')}
                    >
                      Ausente
                    </button>
                  ) : null}

                  {ticket.status === 'waiting' && can(user.role, 'mark_absent') ? (
                    <button
                      className="action ghost"
                      onClick={() => onAction(ticket, 'mark_absent')}
                    >
                      No vino
                    </button>
                  ) : null}

                  {ticket.status === 'absent' && can(user.role, 'reschedule') ? (
                    <button className="action" onClick={() => onAction(ticket, 'reschedule')}>
                      Reabrir
                    </button>
                  ) : null}

                  {ticket.mode === 'guardia' &&
                  ticket.status === 'waiting' &&
                  (user.role === 'nurse' || user.role === 'admin') ? (
                    <div
                      className="triage-inline"
                      role="group"
                      aria-label="Re-clasificar prioridad"
                    >
                      {([1, 2, 3, 4, 5] as TriagePriority[]).map((level) => (
                        <button
                          key={level}
                          className={`priority p-${level} ${ticket.priority === level ? 'is-active' : ''}`}
                          aria-label={`Prioridad ${PRIORITY_LABEL[level]}`}
                          onClick={() => onTriage(ticket, level)}
                        >
                          {level}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
