import { useEffect, useState } from 'react';
import type { ConnectorState, QueueSnapshot, StaffIdentity } from '@turnera/shared';
import { client } from '../api.js';
import type { Toast } from '../App.js';
import { STATUS_LABEL, formatClock, shortCode } from '../format.js';

const SCREEN_BASE = import.meta.env.VITE_SCREEN_URL ?? 'http://localhost:5175';

export function SidePanel({
  queue,
  efectorId,
  user,
  notify,
}: {
  queue: QueueSnapshot | null;
  efectorId: string;
  user: StaffIdentity;
  notify: (tone: Toast['tone'], text: string) => void;
}) {
  const [connector, setConnector] = useState<ConnectorState | null>(null);
  const [link, setLink] = useState<string | null>(null);

  useEffect(() => {
    if (!efectorId || user.role !== 'admin') return;
    let cancelled = false;
    client
      .connector(efectorId)
      .then((result) => {
        if (!cancelled) setConnector(result.connector);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [efectorId, user.role]);

  const active = (queue?.tickets ?? []).filter(
    (ticket) => ticket.status === 'called' || ticket.status === 'in_attention',
  );

  const openLink = async (ticketId: string) => {
    try {
      const result = await client.link(ticketId, efectorId);
      setLink(result.url);
      await navigator.clipboard.writeText(result.url).catch(() => undefined);
      notify('ok', 'Enlace del paciente copiado.');
    } catch {
      notify('error', 'No pudimos generar el enlace.');
    }
  };

  const screenUrl = queue && efectorId ? `${SCREEN_BASE}/s/${efectorId}/${queue.serviceId}` : null;

  return (
    <aside className="card side" aria-label="Panel lateral">
      <div className="card-head">
        <h2>Ahora</h2>
        <span className="fact">{active.length} en consultorio</span>
      </div>

      {active.length === 0 ? (
        <p className="empty small">Nadie llamado en este momento.</p>
      ) : (
        <ul className="active-list">
          {active.map((ticket) => (
            <li key={ticket.id}>
              <div>
                <strong>{shortCode(ticket.code)}</strong>
                <span>{ticket.patientName ?? ticket.displayName}</span>
              </div>
              <div className="active-meta">
                <span className={`status-chip status-${ticket.status}`}>
                  {STATUS_LABEL[ticket.status]}
                </span>
                <span>{formatClock(ticket.calledAt)}</span>
                {ticket.resourceName ? <span>{ticket.resourceName}</span> : null}
              </div>
              <button className="ghost small" onClick={() => void openLink(ticket.id)}>
                Copiar enlace
              </button>
            </li>
          ))}
        </ul>
      )}

      {link ? (
        <div className="share">
          <span>Enlace del paciente</span>
          <code>{link}</code>
        </div>
      ) : null}

      {screenUrl ? (
        <div className="side-block">
          <h3>Pantalla de sala</h3>
          <a href={screenUrl} target="_blank" rel="noreferrer" className="inline-link">
            Abrir pantalla pública
          </a>
          <p className="hint">
            Muestra código y consultorio. Nunca nombre completo ni motivo de consulta.
          </p>
        </div>
      ) : null}

      {user.role === 'admin' ? (
        <div className="side-block">
          <h3>Conector HSI</h3>
          {connector ? (
            <p className="connector-state">
              <span className={`tier tier-${connector.tier}`}>Tier {connector.tier}</span>
              <span>
                {connector.tier === 0
                  ? 'Solo consola'
                  : connector.lastSyncStatus === 'ok'
                    ? `Última sync ${formatClock(connector.lastSyncAt)}`
                    : connector.lastSyncStatus === 'error'
                      ? 'Con error de sync'
                      : 'Sin sincronizar'}
              </span>
            </p>
          ) : (
            <p className="hint">Sin configuración.</p>
          )}
        </div>
      ) : null}
    </aside>
  );
}
