import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  TurneraApiError,
  type EtaRange,
  type PatientView,
  type QueueMode,
  type TicketView,
} from '@turnera/shared';
import { client, tokenFromPath } from './api.js';

const POLL_MS = 20_000;

function clock(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function etaSentence(eta: EtaRange | null): string | null {
  if (!eta) return null;
  const earliest = clock(eta.earliest);
  const latest = clock(eta.latest);
  const range = earliest === latest ? earliest : `entre las ${earliest} y las ${latest}`;
  if (eta.confidence === 'low') {
    return `Todavía es una estimación inicial: calculamos que te toca ${range}.`;
  }
  return `Calculamos que te toca ${range}.`;
}

function statusHeadline(ticket: TicketView): string {
  switch (ticket.status) {
    case 'called':
      return '¡Te están llamando!';
    case 'in_attention':
      return 'Estás en atención.';
    case 'attended':
      return 'Terminaste tu atención.';
    case 'absent':
      return ticket.mode === 'guardia'
        ? 'No te pudimos ubicar. Seguís en la guardia.'
        : 'No pudimos ubicarte en tu turno.';
    default:
      return ticket.mode === 'guardia' ? 'Estás en la guardia.' : 'Tu turno está confirmado.';
  }
}

function statusDetail(ticket: TicketView, ahead: number | null): string {
  switch (ticket.status) {
    case 'called':
      return ticket.resourceName
        ? `Acercate a ${ticket.resourceName}. Si no podés, avisanos que estás en camino.`
        : 'Acercate al mostrador. Si no podés, avisanos que estás en camino.';
    case 'in_attention':
      return 'Estás con el equipo de salud.';
    case 'attended':
      return 'Gracias por venir. Podés cerrar esta página.';
    case 'absent':
      return ticket.mode === 'guardia'
        ? 'Acercate a enfermería para que te reevalúen: seguís dentro de la guardia.'
        : 'Podés reprogramar tu turno desde el mismo enlace o en recepción.';
    default:
      return ahead === null
        ? 'Estamos actualizando tu posición.'
        : ahead === 0
          ? 'Sos la próxima persona en ser llamada.'
          : `Hay ${ahead} ${ahead === 1 ? 'persona' : 'personas'} antes que vos.`;
  }
}

export function App() {
  const token = useMemo(() => tokenFromPath(), []);
  const [data, setData] = useState<PatientView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [busy, setBusy] = useState(false);
  const [onMyWaySent, setOnMyWaySent] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const result = await client.patient(token);
      setData(result);
      setError(null);
      setUpdatedAt(new Date());
    } catch (loadError) {
      if (
        loadError instanceof TurneraApiError &&
        (loadError.status === 401 || loadError.status === 403)
      ) {
        setError('Este enlace venció o no es válido. Pedí uno nuevo en recepción.');
      } else {
        setError((current) => current ?? 'No pudimos actualizar tu turno. Reintentamos solo.');
      }
    }
  }, [token]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const onMyWay = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await client.onMyWay(token);
      setOnMyWaySent(true);
      await load();
    } catch {
      setError('No pudimos avisar que estás en camino. Probá de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <main className="shell">
        <section className="card">
          <h1>Turnera</h1>
          <p>
            Para ver tu turno, abrí el enlace o el código QR que te entregaron en el centro de
            salud.
          </p>
          <p className="muted">
            ¿No tenés el enlace? Pedilo en recepción o consultá en la pantalla de la sala.
          </p>
        </section>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="shell">
        <section className="card">
          <h1>{error ?? 'Buscando tu turno…'}</h1>
          {error ? (
            <p className="muted">Si el problema sigue, pedí un enlace nuevo en recepción.</p>
          ) : null}
        </section>
      </main>
    );
  }

  const { ticket, aheadCount } = data;
  const eta = etaSentence(ticket.eta);
  const mode: QueueMode = ticket.mode;
  const called = ticket.status === 'called';

  return (
    <main className={`shell status-${ticket.status}`}>
      <header className="patient-head">
        <span className="brand-mark" aria-hidden="true">
          T
        </span>
        <div>
          <h1>{ticket.serviceName ?? 'Mi turno'}</h1>
          <p className="muted">{mode === 'guardia' ? 'Guardia' : 'Turno programado'}</p>
        </div>
      </header>

      <section className="hero" aria-live="polite">
        <p className="hero-code" aria-label={`Código ${ticket.code}`}>
          {ticket.code}
        </p>
        <h2>{statusHeadline(ticket)}</h2>
        <p className="hero-detail">{statusDetail(ticket, aheadCount)}</p>
        {called && ticket.resourceName ? (
          <p className="destination">{ticket.resourceName}</p>
        ) : null}
        {eta && ticket.status === 'waiting' ? <p className="eta">{eta}</p> : null}
        {ticket.status === 'called' ? (
          <p className="eta">
            Llamado a las {clock(ticket.calledAt)}
            {ticket.callCount > 1 ? ` · es el llamado número ${ticket.callCount}` : ''}.
          </p>
        ) : null}
      </section>

      {called ? (
        <section className="actions">
          <button className="primary big" onClick={() => void onMyWay()} disabled={busy}>
            {onMyWaySent ? 'Ya avisamos que estás en camino' : 'Voy en camino'}
          </button>
          {onMyWaySent ? (
            <p className="muted">Te guardamos unos minutos más. Acercate al lugar indicado.</p>
          ) : null}
        </section>
      ) : null}

      {mode === 'guardia' && ticket.status !== 'attended' ? (
        <aside className="notice" role="note">
          <strong>Quedate cerca de la guardia.</strong> Los tiempos pueden cambiar si ingresa una
          urgencia. No te vayas sin avisar.
        </aside>
      ) : null}

      {ticket.status === 'waiting' && aheadCount !== null && aheadCount > 0 ? (
        <section className="progress" aria-hidden="true">
          <div className="progress-bar">
            <div
              className="progress-fill"
              style={{ width: `${Math.max(6, 100 - Math.min(aheadCount, 10) * 9)}%` }}
            />
          </div>
          <p className="muted">
            {aheadCount} {aheadCount === 1 ? 'persona' : 'personas'} por delante
          </p>
        </section>
      ) : null}

      {error ? (
        <p className="banner" role="alert">
          {error}
        </p>
      ) : null}

      <footer className="patient-foot">
        <span>
          Actualizado {updatedAt ? clock(updatedAt.toISOString()) : '—'}
          {ticket.graceUntil && ticket.status === 'called'
            ? ` · margen hasta ${clock(ticket.graceUntil)}`
            : ''}
        </span>
        <button className="ghost" onClick={() => void load()}>
          Actualizar
        </button>
      </footer>

      <p className="install-hint">
        Podés agregar esta página a la pantalla de inicio para volver más rápido.
      </p>
    </main>
  );
}
