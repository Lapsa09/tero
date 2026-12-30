# Modelo de amenazas e inventario de datos

> **Estado: borrador para revisión.** Este documento debe ser revisado y aprobado por
> el referente de seguridad del efector/municipio antes del piloto (tarea 6.1).
> No reemplaza una evaluación legal ni un pentest.

## Alcance

Turnera es un overlay de certeza y ritmo de cola. No es historia clínica, no
reemplaza a HSI y nunca escribe en el sistema provincial. El alcance incluye la API,
la consola de recepción, la PWA del paciente, la pantalla de sala, el conector HSI y
la base PostgreSQL.

## Activos

| Activo                            | Por qué importa                                  |
| --------------------------------- | ------------------------------------------------ |
| Identidad y contacto del paciente | Dato personal; permite notificar y reidentificar |
| Estado de la cola                 | Puede revelar que una persona está en un efector |
| Credenciales HSI read-only        | Acceso a datos clínicos provinciales             |
| Tokens de staff y de paciente     | Acceso a la cola y a un turno puntual            |
| `AUTH_SECRET`                     | Firma tokens y cifra secretos de conector        |
| Auditoría (`queue_events`)        | Trazabilidad de quién hizo qué                   |
| Disponibilidad del efector        | Una caída no debe frenar la atención             |

## Actores y límites de confianza

| Actor                                   | Confianza                       | Acceso                                         |
| --------------------------------------- | ------------------------------- | ---------------------------------------------- |
| Personal de recepción/enfermería/médico | Alta, autenticado               | Consola según rol                              |
| Paciente con link                       | Media, token scoped             | Solo su ticket                                 |
| Público en sala                         | Baja                            | Pantalla sin datos clínicos ni nombre completo |
| Administrador de turnera                | Alta                            | Configuración, conectores, retención           |
| Proceso conector                        | Alta, token interno             | Feed de conectores y publicación de roster     |
| HSI                                     | Externa, confiable para lectura | Fuente de agenda/cola                          |
| Meta (WhatsApp Cloud API)               | Tercero                         | Teléfono y texto del aviso                     |

Límites: navegador ↔ API (HTTPS), API ↔ PostgreSQL, API ↔ conector (`/internal`),
conector ↔ HSI (HTTPS), API ↔ proveedor de mensajería.

## Amenazas y mitigaciones

| Amenaza                       | Impacto                | Mitigación implementada                                                         | Pendiente                   |
| ----------------------------- | ---------------------- | ------------------------------------------------------------------------------- | --------------------------- |
| Robo de credenciales de staff | Acceso a la cola       | scrypt, tokens HMAC con expiración, RBAC, rate limit de login                   | 2FA, bloqueo por intentos   |
| Token de paciente compartido  | Exposición de un turno | token firmado, TTL corto, solo ese ticket                                       | revocación explícita        |
| Acceso cross-tenant           | Fuga entre municipios  | `tenant_id` en todas las tablas y consultas; cross-tenant responde 404/403      | test de penetración         |
| IDOR en consola               | Ver otro efector       | `assertEfectorAccess` en cada endpoint                                          | —                           |
| Pantalla filtra datos         | Exposición pública     | solo código, alias y consultorio; sin nombre completo, documento ni diagnóstico | cartelería informativa      |
| Logs con datos sensibles      | Fuga pasiva            | logs estructurados sin payloads; conector reporta solo IDs/contadores           | revisión de logs en staging |
| Secreto HSI en reposo         | Acceso provincial      | AES-256-GCM con `AUTH_SECRET`, nunca se devuelve por API                        | rotación de claves          |
| `/internal` expuesto          | Inyección de roster    | token compartido, no se publica en Caddy                                        | mTLS o red privada          |
| Fuerza bruta / abuso          | DoS, spam de avisos    | rate limit, límites de payload Zod, simulated por defecto                       | WAF                         |
| Cola offline duplicada        | Llamados repetidos     | idempotency keys por acción, TTL 7 días                                         | —                           |
| Ausencia en guardia           | Riesgo clínico         | nunca se envía a casa; vuelve a triage                                          | validación médica           |
| Borrado incompleto            | Incumplimiento         | anonimización y purga auditada en `retention_runs`                              | acuerdo de retención        |
| Dependencia de HSI caída      | Cola frenada           | tier 0/1 opera sin HSI; degradación visible                                     | runbook probado             |

## Inventario de datos

| Tabla                                           | Datos                                                                                         | Sensibilidad | Finalidad          | Retención                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------ | ------------------ | ----------------------------------------------------------- |
| `tenants`, `efectores`, `services`, `resources` | Identificadores y nombres de efector/servicio/consultorio                                     | Baja         | Operación          | Mientras exista el contrato                                 |
| `tickets`                                       | nombre, documento, alias, teléfono, acompañante, prioridad, estado, timestamps, `external_id` | Alta         | Cola y avisos      | Se anonimizan a los `DATA_RETENTION_DAYS` (180 por defecto) |
| `queue_events`                                  | tipo, actor, rol, cambios, payload operativo                                                  | Media        | Auditoría          | Igual que el ticket; sin datos clínicos                     |
| `notifications`                                 | canal, destino, cuerpo del mensaje, estado, error, proveedor                                  | Alta         | Entrega y fallback | Cuerpos se borran en la purga                               |
| `connector_configs`                             | tier, URL, usuario, secreto cifrado, estado de sync                                           | Alta         | Integración        | Mientras el conector esté activo                            |
| `staff_users`                                   | email, hash scrypt, rol, efector, activo                                                      | Alta         | Autenticación      | Mientras el usuario exista                                  |
| `idempotency_keys`                              | clave, ruta, respuesta cacheada                                                               | Media        | Evitar duplicados  | 7 días                                                      |
| `metric_snapshots`, `retention_runs`            | agregados y resultados de purga                                                               | Baja         | Gestión            | Indefinida (sin datos personales)                           |

## Flujos de datos

1. **Check-in:** recepción → API → `tickets` + `queue_events` → SSE a consola.
2. **Llamado:** consola → API → `tickets` + `queue_events` → pantalla y canal paciente.
3. **Aviso:** API → `notifications` → transporte (simulado/WhatsApp/pantalla).
4. **Roster HSI:** conector → HSI (lectura) → ACL → `/internal/roster` → reconciliación.
5. **Purga:** scheduler → anonimiza tickets y borra cuerpos → `retention_runs`.

## Decisiones de privacidad

- La pantalla pública nunca muestra nombre completo ni motivo de consulta.
- El link del paciente es de un solo ticket y expira (24 h por defecto).
- El conector descarta contenido clínico antes de salir del proceso.
- La purga anonimiza, no solo borra: los agregados sobreviven sin identificar personas.
- `NOTIFICATIONS_MODE=simulated` es el default del piloto: ningún mensaje sale hasta
  que exista proveedor y acuerdo.

## Riesgos residuales y preguntas para el referente de seguridad

- ¿La anonimización a 180 días alcanza la política provincial?
- ¿Se permite enviar WhatsApp con código de turno a un acompañante?
- ¿WhatsApp (Meta) cumple residencia y confidencialidad?
- El aviso de guardia incluye la prioridad de triage: ¿puede pasar por Meta?
- ¿Quién responde ante un incidente y en qué plazo se notifica?
- ¿Se exige 2FA para administradores desde el día uno?

## Aprobación

| Rol                                | Nombre | Fecha | Firma |
| ---------------------------------- | ------ | ----- | ----- |
| Referente de seguridad del efector |        |       |       |
| Referente de protección de datos   |        |       |       |
| Responsable de turnera             |        |       |       |
