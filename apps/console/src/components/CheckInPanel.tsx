import { useState, type FormEvent } from 'react';
import {
  TurneraApiError,
  type CheckInInput,
  type QueueMode,
  type TicketView,
  type TriagePriority,
} from '@turnera/shared';
import type { Toast } from '../App.js';
import { STATUS_LABEL, formatClock } from '../format.js';

type Tab = 'code' | 'new' | 'search';

const PRIORITIES: TriagePriority[] = [1, 2, 3, 4, 5];

export function CheckInPanel({
  mode,
  serviceId,
  efectorId,
  onCheckIn,
  onSearch,
  onSearchPick,
  notify,
}: {
  mode: QueueMode;
  serviceId: string;
  efectorId: string;
  onCheckIn: (input: CheckInInput) => Promise<void>;
  onSearch: (query: string) => Promise<{ tickets: TicketView[] }>;
  onSearchPick: (ticket: TicketView) => Promise<void>;
  notify: (tone: Toast['tone'], text: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('code');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [document, setDocument] = useState('');
  const [phone, setPhone] = useState('');
  const [companionPhone, setCompanionPhone] = useState('');
  const [priority, setPriority] = useState<TriagePriority | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TicketView[]>([]);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setCode('');
    setName('');
    setDocument('');
    setPhone('');
    setCompanionPhone('');
    setPriority(null);
  };

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    try {
      await onCheckIn({
        efectorId,
        serviceId,
        code: code.trim().toUpperCase(),
        ...(phone ? { contactPhone: phone } : {}),
        ...(companionPhone ? { companionPhone } : {}),
      });
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const submitNew = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() && !document.trim()) {
      notify('error', 'Necesitamos el nombre o el documento del paciente.');
      return;
    }
    setBusy(true);
    try {
      await onCheckIn({
        efectorId,
        serviceId,
        ...(name ? { patientName: name.trim() } : {}),
        ...(document ? { patientDocument: document.trim() } : {}),
        ...(phone ? { contactPhone: phone } : {}),
        ...(companionPhone ? { companionPhone } : {}),
        ...(mode === 'guardia' && priority ? { priority } : {}),
      });
      reset();
    } finally {
      setBusy(false);
    }
  };

  const submitSearch = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    try {
      const found = await onSearch(query.trim());
      setResults(found.tickets);
      if (found.tickets.length === 0) notify('warn', 'No encontramos turnos con esa búsqueda.');
    } catch (error) {
      notify('error', error instanceof TurneraApiError ? error.message : 'Falló la búsqueda.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card checkin" aria-label="Check-in de pacientes">
      <div className="card-head">
        <h2>Check-in</h2>
        <div className="tabs" role="tablist">
          {(
            [
              ['code', 'Código'],
              ['new', 'Nuevo'],
              ['search', 'Buscar'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={tab === key}
              className={tab === key ? 'tab is-active' : 'tab'}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'code' ? (
        <form className="stack" onSubmit={submitCode}>
          <label>
            <span>Código del turno</span>
            <input
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="T-AB12"
              autoCapitalize="characters"
              autoFocus
            />
          </label>
          <label>
            <span>Teléfono para avisos (opcional)</span>
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="+54 9 11 …"
              inputMode="tel"
            />
          </label>
          <button className="primary" type="submit" disabled={busy || !code.trim()}>
            Marcar presente
          </button>
          <p className="hint">Escaneá el QR del turno o dictá el código de 4 caracteres.</p>
        </form>
      ) : null}

      {tab === 'new' ? (
        <form className="stack" onSubmit={submitNew}>
          <label>
            <span>Nombre y apellido</span>
            <input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
          </label>
          <label>
            <span>Documento</span>
            <input
              value={document}
              onChange={(event) => setDocument(event.target.value)}
              inputMode="numeric"
            />
          </label>
          <label>
            <span>Teléfono del paciente</span>
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              inputMode="tel"
              placeholder="+54 9 11 …"
            />
          </label>
          <label>
            <span>Teléfono del acompañante</span>
            <input
              value={companionPhone}
              onChange={(event) => setCompanionPhone(event.target.value)}
              inputMode="tel"
            />
          </label>

          {mode === 'guardia' ? (
            <fieldset className="priority-picker">
              <legend>Prioridad de triage</legend>
              <div className="priority-options">
                {PRIORITIES.map((level) => (
                  <button
                    type="button"
                    key={level}
                    className={`priority p-${level} ${priority === level ? 'is-active' : ''}`}
                    aria-pressed={priority === level}
                    onClick={() => setPriority(level)}
                  >
                    {level}
                  </button>
                ))}
              </div>
              <p className="hint">La asigna enfermería. Sin prioridad, el paciente no se llama.</p>
            </fieldset>
          ) : null}

          <button
            className="primary"
            type="submit"
            disabled={busy || (!name.trim() && !document.trim())}
          >
            Agregar a la cola
          </button>
        </form>
      ) : null}

      {tab === 'search' ? (
        <form className="stack" onSubmit={submitSearch}>
          <label>
            <span>Buscar por nombre, documento o código</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
          </label>
          <button className="primary" type="submit" disabled={busy || !query.trim()}>
            Buscar
          </button>

          <ul className="search-results">
            {results.map((ticket) => (
              <li key={ticket.id}>
                <div>
                  <strong>{ticket.patientName ?? ticket.displayName}</strong>
                  <span>
                    {ticket.code} · {STATUS_LABEL[ticket.status]} ·{' '}
                    {formatClock(ticket.scheduledAt)}
                  </span>
                </div>
                <button
                  type="button"
                  className="ghost"
                  onClick={async () => {
                    await onSearchPick(ticket);
                    setResults((current) => current.filter((item) => item.id !== ticket.id));
                  }}
                >
                  Marcar presente
                </button>
              </li>
            ))}
          </ul>
        </form>
      ) : null}
    </section>
  );
}
