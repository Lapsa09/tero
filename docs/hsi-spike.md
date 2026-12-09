# Spike HSI — estado y plan

> **Estado: BLOQUEADO.** No hay acceso al repositorio ni a una instancia HSI en este
> entorno, así que la tarea 5.1 queda abierta. El conector se implementó y se probó
> contra un servidor HSI falso (`apps/hsi-connector/tests/connector.test.ts`), que
> ejercita login JWT, polling, reintentos, re-login y degradación.
>
> Este documento es el contrato a completar durante el spike. Hasta confirmarlo,
> **ningún efector debe pasar a tier 1 o 2**.

## Lo que ya sabemos

- HSI es el sistema provincial de historia clínica (base PLADEMA/UNICEN, fork La Rioja, Apache 2.0).
- Backend Java 11 / Spring Boot 2.6, API REST con JWT, Swagger en `/api/swagger-ui.html`, PostgreSQL 11.
- Los eventos documentados cubren odontología e internación, **no turnos ni guardia**.
  Por eso el conector hace polling REST cada 15–30 s en lugar de suscribirse a eventos.
- Hay que confirmar la versión bonaerense y si el efector expone la cola viva o solo la agenda.

## Hipótesis a verificar (no confirmadas)

| Necesidad                | Endpoint tentativo                                  | Verificar                                       |
| ------------------------ | --------------------------------------------------- | ----------------------------------------------- |
| Login                    | `POST /api/auth/login` con `{ username, password }` | nombre de campos, forma del token, expiración   |
| Turnos programados       | `GET /api/turnos?efectorId=&fecha=`                 | filtros, paginación, zona horaria               |
| Guardia / cola viva      | `GET /api/guardia`                                  | si existe, si trae estado (llamado/en atención) |
| Servicios y consultorios | `GET /api/efectores/{id}/servicios`                 | IDs estables y nombres                          |
| Usuario read-only        | administración de HSI                               | rol mínimo, alcance por efector                 |

Los paths son configurables por entorno (`HSI_LOGIN_PATH`, `HSI_TURNOS_PATH`,
`HSI_GUARDIA_PATH`), así que confirmarlos no requiere recompilar.

## Cómo ejecutar el spike

1. Levantar HSI local siguiendo el `docker-compose` del repo provincial
   (`gitlab-publico.pladema.net/historia-clinica/sgh`) en una red aislada.
2. Crear un usuario de solo lectura y un efector/servicio de prueba con turnos.
3. Abrir `/api/swagger-ui.html` y anotar en este documento: paths reales, payload de
   login, forma de la respuesta de turnos/guardia, códigos de error.
4. Registrar el efector en turnera y configurar el conector:

   ```bash
   curl -X PUT http://localhost:3000/connectors/<efectorId> \
     -H "authorization: Bearer <token-admin>" \
     -H "content-type: application/json" \
     -d '{
       "efectorId": "<efectorId>",
       "tier": 2,
       "enabled": true,
       "baseUrl": "http://hsi-local:8080",
       "username": "turnera-readonly",
       "secret": "<clave>",
       "pollIntervalSeconds": 30
     }'
   ```

5. Correr una pasada y revisar estado:

   ```bash
   RUN_ONCE=true pnpm --filter @turnera/hsi-connector start
   curl http://localhost:3000/connectors/<efectorId> -H "authorization: Bearer <token-admin>"
   ```

   El resultado esperado es `lastSyncStatus: "ok"` y tickets visibles en la consola.

6. Probar degradación: apagar HSI, verificar que la consola sigue operando y que el
   estado pasa a `error`; encender HSI y verificar que reconcilia sin duplicar.

## Mapeo externo → interno (ACL)

El único lugar que conoce nombres externos es `apps/hsi-connector/src/mapping.ts`.
Acepta alias porque el esquema no está pinneado:

| Campo interno      | Alias aceptados                                                                      |
| ------------------ | ------------------------------------------------------------------------------------ |
| servicio.id        | `id`, `idServicio`, `servicioId`, `serviceId`, `codigo`                              |
| servicio.nombre    | `nombre`, `name`, `descripcion`, `denominacion`                                      |
| servicio.modo      | `tipo`, `mode`, `modalidad`, `tipoCola` (`guardia`/`urgencia`/`emergencia`/`triage`) |
| ticket.id          | `id`, `idTurno`, `turnoId`, `ticketId`, `codigo`                                     |
| paciente.nombre    | `nombreCompleto`, `nombrePaciente`, `patientName`, `nombre`, `apellidoNombre`        |
| paciente.documento | `documento`, `document`, `dni`, `numeroDocumento`, `patientDocument`                 |
| fecha              | `fechaTurno`, `fechaHora`, `scheduledAt`, `fecha`, `inicio`                          |
| estado             | `estado`, `status`, `estadoTurno`, `situacion`                                       |
| prioridad          | `prioridad`, `nivelTriage`, `triage`, `priority`                                     |
| consultorio        | `consultorio`, `recurso`, `resourceLabel`, `box`                                     |

Estados normalizados: `pendiente/esperando/programado/agendado` → `waiting`;
`llamado` → `called`; `en atención/atendiendo` → `in_attention`;
`atendido/finalizado/cerrado` → `attended`; `ausente/no asistió` → `absent`.

## Reglas de propiedad por campo

| Campo                                  | Tier 1 (roster) | Tier 2 (cola completa) |
| -------------------------------------- | --------------- | ---------------------- |
| nombre, documento, turno, servicio     | HSI             | HSI                    |
| prioridad, estado, consultorio, cierre | consola         | HSI (salvo presencia)  |
| presencia física (`checkedInAt`)       | consola         | consola                |

En tier 1 el conector envía `status`, `priority`, `resource*` y `closedAt` en `null`:
la consola es dueña del estado vivo. En tier 2, HSI manda sobre la cola y las
discrepancias quedan registradas como `queue_event` tipo `reconciled`.

## Minimización

El conector **solo** copia los campos de la tabla de mapeo. Motivo de consulta,
diagnóstico, observaciones, historia clínica y cualquier otro campo clínico se
descartan antes de publicar al core. Los tests verifican que esas claves no aparezcan
en el payload. Los logs nunca incluyen payloads: solo `efectorId`, tier, contadores y
mensajes de error propios.

## Criterios para cerrar 5.1

- [ ] Instancia HSI local levantada y accesible desde el conector.
- [ ] Paths y payloads reales anotados y reflejados en la configuración.
- [ ] Un request read-only devuelve turnos de un efector de prueba.
- [ ] Usuario read-only confirmado (sin permisos de escritura).
- [ ] Versión de HSI en PBA identificada y compatible con el mapeo.
- [ ] Límites de carga/paginación acordados con el referente provincial.

## Preguntas abiertas

- ¿La cola viva de guardia está en HSI o solo el registro de atención?
- ¿El token JWT expira por inactividad? ¿Hay refresh?
- ¿La API pagina? ¿Cuál es el máximo por página?
- ¿Qué zona horaria devuelve y en qué formato?
- ¿Hay rate limit por usuario/efector?
