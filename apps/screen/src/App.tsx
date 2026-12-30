import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScreenView } from '@turnera/shared';
import { client, screenTarget } from './api.js';

const POLL_MS = 5_000;

function clock(now: Date): string {
  return now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Wall display. It only ever shows ticket code, alias and destination: never a
 * full name, document or reason for the visit. Falls back to a screen reader
 * friendly announcement when the room is noisy.
 */
export function App() {
  const target = useRef(screenTarget()).current;
  const [screen, setScreen] = useState<ScreenView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [voice, setVoice] = useState(false);
  const announced = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!target) return;
    try {
      const result = await client.screen(target.efectorId, target.serviceId);
      setScreen(result.screen);
      setError(null);
    } catch {
      setError('No pudimos actualizar la pantalla. Reintentando…');
    }
  }, [target]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => void load(), POLL_MS);
    const tick = setInterval(() => setNow(new Date()), 15_000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  useEffect(() => {
    if (!voice || !screen) return;
    const speak = (text: string) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'es-AR';
      utterance.rate = 0.92;
      speechSynthesis.speak(utterance);
    };
    for (const called of screen.called) {
      // callCount makes a repeated call a new announcement.
      const key = `${called.code}:${called.destination ?? ''}:${called.callCount}`;
      if (announced.current.has(key)) continue;
      announced.current.add(key);
      const destination = called.destination ? `, ${called.destination}` : '';
      speak(`Turno ${called.code.split('').join(' ')}${destination}.`);
    }
    if (announced.current.size > 200) announced.current.clear();
  }, [screen, voice]);

  if (!target) {
    return (
      <main className="shell">
        <section className="panel">
          <h1>Pantalla de sala</h1>
          <p>
            Abrí esta pantalla con la dirección del servicio:
            <code> /s/&lt;efector&gt;/&lt;servicio&gt;</code>.
          </p>
        </section>
      </main>
    );
  }

  const called = screen?.called ?? [];
  const [current, ...recent] = called;

  return (
    <main className="screen">
      <header className="screen-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            T
          </span>
          <div>
            <h1>{screen ? 'Sala de espera' : 'Turnera'}</h1>
            <p className="muted">
              {screen
                ? `${screen.waitingCount} ${screen.waitingCount === 1 ? 'persona esperando' : 'personas esperando'}`
                : 'Conectando…'}
            </p>
          </div>
        </div>
        <div className="head-right">
          <time className="clock" dateTime={now.toISOString()}>
            {clock(now)}
          </time>
          <button
            className={`voice ${voice ? 'is-on' : ''}`}
            aria-pressed={voice}
            onClick={() => {
              setVoice((value) => !value);
              if (!voice) {
                const utterance = new SpeechSynthesisUtterance('Avisos por voz activados.');
                utterance.lang = 'es-AR';
                speechSynthesis.speak(utterance);
              }
            }}
          >
            {voice ? 'Voz activada' : 'Activar voz'}
          </button>
        </div>
      </header>

      {current ? (
        <section
          className="current"
          aria-live="assertive"
          key={`${current.code}-${current.destination}-${current.callCount}`}
        >
          <p className="eyebrow">Ahora llamando</p>
          <p className="code">{current.code}</p>
          {current.displayName ? <p className="alias">{current.displayName}</p> : null}
          <p className="destination">{current.destination ?? 'Mostrador'}</p>
        </section>
      ) : (
        <section className="current idle">
          <p className="eyebrow">Sala de espera</p>
          <p className="idle-text">Esperando el próximo llamado</p>
          <p className="hint">Mantené tu código de turno a mano.</p>
        </section>
      )}

      {recent.length > 0 ? (
        <section className="recent" aria-label="Llamados anteriores">
          <h2>Llamados anteriores</h2>
          <ul>
            {recent.slice(0, 5).map((item) => (
              <li key={`${item.code}-${item.destination}`}>
                <span className="recent-code">{item.code}</span>
                <span className="recent-destination">{item.destination ?? 'Mostrador'}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {error ? (
        <p className="banner" role="alert">
          {error}
        </p>
      ) : null}

      <footer className="screen-foot">
        <span>
          Esta pantalla muestra solo código y consultorio. Por privacidad no publicamos nombres
          completos ni motivos de consulta.
        </span>
        <span>Turnera</span>
      </footer>
    </main>
  );
}
