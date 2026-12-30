import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TurneraApiError,
  type CheckInInput,
  type EfectorSummary,
  type QueueSnapshot,
  type ResourceSummary,
  type ServiceSummary,
  type StaffIdentity,
  type TicketView,
  type TriagePriority,
} from '@turnera/shared';
import { client, rememberToken } from './api.js';
import {
  flushPending,
  loadPending,
  newKey,
  savePending,
  type PendingAction,
} from './offline-queue.js';
import { Login } from './components/Login.js';
import { CheckInPanel } from './components/CheckInPanel.js';
import { QueueList } from './components/QueueList.js';
import { SidePanel } from './components/SidePanel.js';
import { PRIORITY_LABEL } from './format.js';

export interface Toast {
  id: number;
  tone: 'ok' | 'warn' | 'error';
  text: string;
}

export default function App() {
  const [user, setUser] = useState<StaffIdentity | null>(null);
  const [booting, setBooting] = useState(true);
  const [efectores, setEfectores] = useState<EfectorSummary[]>([]);
  const [efectorId, setEfectorId] = useState<string>('');
  const [services, setServices] = useState<ServiceSummary[]>([]);
  const [serviceId, setServiceId] = useState<string>('');
  const [resources, setResources] = useState<ResourceSummary[]>([]);
  const [resourceId, setResourceId] = useState<string>('');
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [pending, setPending] = useState<PendingAction[]>(() => loadPending());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busy, setBusy] = useState(false);
  const toastId = useRef(0);

  const notify = useCallback((tone: Toast['tone'], text: string) => {
    toastId.current += 1;
    const toast: Toast = { id: toastId.current, tone, text };
    setToasts((current) => [...current, toast]);
    setTimeout(
      () => {
        setToasts((current) => current.filter((item) => item.id !== toast.id));
      },
      tone === 'error' ? 7000 : 3500,
    );
  }, []);

  const service = useMemo(
    () => services.find((item) => item.id === serviceId) ?? null,
    [services, serviceId],
  );

  const refreshQueue = useCallback(async () => {
    if (!efectorId || !serviceId) return;
    try {
      const result = await client.queue(efectorId, serviceId);
      setQueue(result.queue);
    } catch (error) {
      if (error instanceof TurneraApiError && error.status === 401) {
        rememberToken(null);
        setUser(null);
      }
    }
  }, [efectorId, serviceId]);

  // ---- session ----------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = await client.me();
        if (!cancelled) setUser(me.user);
      } catch {
        rememberToken(null);
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- catalogue --------------------------------------------------------
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const result = await client.efectores();
      if (cancelled) return;
      setEfectores(result.efectores);
      const preferred =
        result.efectores.find((item) => item.id === user.efectorId) ?? result.efectores[0];
      if (preferred) setEfectorId(preferred.id);
    })().catch(() => notify('error', 'No se pudieron cargar los efectores.'));
    return () => {
      cancelled = true;
    };
  }, [user, notify]);

  useEffect(() => {
    if (!efectorId) return;
    let cancelled = false;
    (async () => {
      const [servicesResult, resourcesResult] = await Promise.all([
        client.services(efectorId),
        client.resources(efectorId),
      ]);
      if (cancelled) return;
      setServices(servicesResult.services);
      setResources(resourcesResult.resources);
      setResourceId((current) =>
        resourcesResult.resources.some((item) => item.id === current)
          ? current
          : (resourcesResult.resources[0]?.id ?? ''),
      );
      setServiceId((current) => {
        if (servicesResult.services.some((item) => item.id === current)) return current;
        return servicesResult.services[0]?.id ?? '';
      });
    })().catch(() => notify('error', 'No se pudieron cargar los servicios.'));
    return () => {
      cancelled = true;
    };
  }, [efectorId, notify]);

  // ---- live queue -------------------------------------------------------
  useEffect(() => {
    if (!efectorId || !serviceId) return;
    void refreshQueue();
    const unsubscribe = client.subscribeQueue(efectorId, serviceId, {
      onEvent: (event, data) => {
        // Escalations reach the whole efector, whatever service is on screen.
        if (event === 'ticket.escalated') {
          const { code, serviceName } = data as { code: string; serviceName: string };
          notify('error', `${code} no responde al llamado en ${serviceName}. Buscá al paciente.`);
        }
        void refreshQueue();
      },
    });
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshQueue();
    }, 15_000);
    return () => {
      unsubscribe();
      clearInterval(poll);
    };
  }, [efectorId, serviceId, notify, refreshQueue]);

  // ---- connectivity -----------------------------------------------------
  useEffect(() => {
    const goOnline = () => {
      setOnline(true);
      const current = loadPending();
      void flushPending(client, current).then((report) => {
        const next = loadPending();
        setPending(next);
        if (report.sent > 0) notify('ok', `Se sincronizaron ${report.sent} acciones.`);
        if (report.rejected > 0) {
          notify('error', `${report.rejected} acciones no se pudieron aplicar.`);
        }
        void refreshQueue();
      });
    };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, [notify, refreshQueue]);

  useEffect(() => {
    savePending(pending);
  }, [pending]);

  const enqueue = useCallback((action: PendingAction) => {
    setPending((current) => [...current, action]);
  }, []);

  const describeError = (error: unknown): string => {
    if (error instanceof TurneraApiError) {
      if (error.code === 'NO_WAITING_TICKET') return 'No hay nadie esperando en esta cola.';
      if (error.code === 'INVALID_TRANSITION') return 'Ese paso no corresponde en este momento.';
      if (error.code === 'UNKNOWN_CODE') return 'No encontramos ese código de turno.';
      return error.message || error.code;
    }
    return 'No se pudo completar la acción.';
  };

  const runOrQueue = useCallback(
    async (action: PendingAction, run: () => Promise<unknown>, success?: string) => {
      if (!navigator.onLine) {
        enqueue(action);
        notify('warn', 'Sin conexión: guardamos la acción y la enviamos al reconectar.');
        return;
      }
      try {
        await run();
        if (success) notify('ok', success);
        await refreshQueue();
      } catch (error) {
        if (error instanceof TurneraApiError) {
          notify('error', describeError(error));
          return;
        }
        enqueue(action);
        notify('warn', 'Sin conexión: guardamos la acción y la enviamos al reconectar.');
      }
    },
    [enqueue, notify, refreshQueue],
  );

  const callNext = useCallback(async () => {
    if (!efectorId || !serviceId || busy) return;
    setBusy(true);
    const input = {
      efectorId,
      serviceId,
      ...(resourceId ? { resourceId } : {}),
    };
    const action: PendingAction = { id: newKey(), kind: 'callNext', key: newKey(), input };
    await runOrQueue(
      action,
      () => client.callNext(input, action.key),
      'Llamamos al siguiente paciente.',
    );
    setBusy(false);
  }, [busy, efectorId, resourceId, runOrQueue, serviceId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        void callNext();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [callNext]);

  const doAction = async (
    ticket: TicketView,
    actionName: 'call' | 'start' | 'attend' | 'mark_absent' | 'reschedule',
  ) => {
    if (!efectorId) return;
    // Calling again keeps the room the patient was already sent to.
    const sendsRoom =
      actionName === 'call' && resourceId && !(ticket.status === 'called' && ticket.resourceId);
    const input = { efectorId, action: actionName, ...(sendsRoom ? { resourceId } : {}) };
    const action: PendingAction = {
      id: newKey(),
      kind: 'act',
      key: newKey(),
      ticketId: ticket.id,
      input,
    };
    const labels: Record<string, string> = {
      call: 'Paciente llamado de nuevo.',
      start: 'Atención iniciada.',
      attend: 'Atención cerrada.',
      mark_absent: 'Paciente marcado como ausente.',
      reschedule: 'Turno reabierto para reprogramar.',
    };
    await runOrQueue(action, () => client.act(ticket.id, input, action.key), labels[actionName]);
  };

  const doTriage = async (ticket: TicketView, priority: TriagePriority) => {
    if (!efectorId) return;
    const action: PendingAction = {
      id: newKey(),
      kind: 'retriage',
      key: newKey(),
      ticketId: ticket.id,
      efectorId,
      priority,
    };
    await runOrQueue(
      action,
      () => client.retriage(ticket.id, efectorId, priority, action.key),
      `Prioridad ${PRIORITY_LABEL[priority]}.`,
    );
  };

  const doCheckIn = async (input: CheckInInput) => {
    const action: PendingAction = { id: newKey(), kind: 'checkIn', key: newKey(), input };
    await runOrQueue(
      action,
      () => client.checkIn(input, action.key),
      'Paciente presente y en cola.',
    );
  };

  if (booting) {
    return <div className="boot">Cargando consola…</div>;
  }

  if (!user) {
    return (
      <Login
        onLogin={async (email, password) => {
          const result = await client.login(email, password);
          rememberToken(result.token);
          setUser(result.user);
        }}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            T
          </span>
          <div>
            <h1>Turnera</h1>
            <p>Consola de recepción</p>
          </div>
        </div>

        <div className="selectors">
          <label>
            <span>Efector</span>
            <select value={efectorId} onChange={(event) => setEfectorId(event.target.value)}>
              {efectores.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Servicio</span>
            <select value={serviceId} onChange={(event) => setServiceId(event.target.value)}>
              {services.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.mode === 'guardia' ? 'guardia' : 'turnos'}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Consultorio</span>
            <select value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
              <option value="">Sin asignar</option>
              {resources.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="session">
          <span className={`link-state ${online ? 'is-online' : 'is-offline'}`}>
            {online ? 'En línea' : `Sin conexión · ${pending.length} en espera`}
          </span>
          <span className="user-chip" title={user.email}>
            {user.role}
          </span>
          <button
            className="ghost"
            onClick={() => {
              rememberToken(null);
              setUser(null);
            }}
          >
            Salir
          </button>
        </div>
      </header>

      <main className="layout">
        <CheckInPanel
          mode={service?.mode ?? 'scheduled'}
          serviceId={serviceId}
          efectorId={efectorId}
          onCheckIn={doCheckIn}
          onSearch={(query) => client.search(efectorId, query)}
          onSearchPick={(ticket) =>
            doCheckIn({ efectorId, serviceId: ticket.serviceId, code: ticket.code })
          }
          notify={notify}
        />

        <QueueList
          queue={queue}
          service={service}
          user={user}
          onCallNext={() => void callNext()}
          busy={busy}
          onAction={(ticket, action) => void doAction(ticket, action)}
          onTriage={(ticket, priority) => void doTriage(ticket, priority)}
        />

        <SidePanel queue={queue} efectorId={efectorId} user={user} notify={notify} />
      </main>

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
