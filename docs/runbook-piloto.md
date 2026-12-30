# Runbook del piloto

> Para el día a día del efector piloto. Debe probarse con el personal en un dry run
> antes de abrir al público. Los teléfonos y responsables se completan en la tabla
> final.

## Roles

| Rol                   | Quién | Qué hace                                     |
| --------------------- | ----- | -------------------------------------------- |
| Referente del efector |       | Decide alcance, horarios y excepciones       |
| Recepción             |       | Check-in, llamado, ausencias, reprogramación |
| Enfermería            |       | Triage y re-triage (guardia)                 |
| Referente técnico     |       | API, conector, red, backups                  |
| Soporte turnera       |       | Incidentes de producto                       |

## Antes de abrir

1. Verificar `GET /health` → 200 y `GET /ops/metrics`.
2. Iniciar sesión en la consola con cada rol y confirmar el servicio/consultorio.
3. Abrir la pantalla de sala en el televisor (`/s/<efector>/<servicio>`) y probar “Activar voz”.
4. Confirmar que la cola del día está vacía o sembrada correctamente.
5. Si el efector es tier 1/2, revisar `lastSyncStatus` del conector.
6. Probar un turno de prueba de punta a punta: check-in → llamado → atención → cierre.

## Durante la jornada

- **Llamar:** botón “Llamar al siguiente” o `Alt+L`. El orden de la lista es el orden de llamado.
- **Paciente ausente en turnos:** “No vino” → queda `absent`; recepción puede reabrirlo (“Reabrir”).
- **Paciente ausente en guardia:** “Ausente” → vuelve a triage. **Nunca** se le dice que se vaya.
- **Guardia sin respuesta:** el llamado se repite solo a los 1:30 y 3:00; a los 4:30 la consola avisa
  “No responde”. Buscar al paciente y usar “Re-llamar” o “Ausente”: el sistema nunca lo marca ausente
  solo. Si la API está caída no hay repeticiones ni aviso: controlar los llamados a mano.
- **Re-triage:** enfermería cambia la prioridad con los botones 1–5; el orden se recalcula.
- **Paciente sin celular:** el aviso sale por pantalla y por llamado nominal en recepción.
- **Paciente con acompañante:** el aviso va al teléfono del acompañante si está cargado.

## Fallbacks

### Se cayó internet o la API

- La consola guarda las acciones en el navegador y las muestra como “en espera”.
- Al volver la conexión se envían una sola vez (idempotencia). Verificar el contador.
- Mientras tanto, usar la lista de papel del efector y volcar los estados al reconectar.
- La pantalla deja de actualizarse: usar el pizarrón o llamado verbal.

### HSI no responde

- La consola sigue operando con el estado local (tier 1) o con el último snapshot (tier 2).
- El panel administrativo muestra el conector en error; no requiere acción inmediata.
- Al volver HSI se reconcilia por campo y las discrepancias quedan auditadas.
- Si el error persiste más de 30 minutos, avisar al referente técnico.

### WhatsApp caído

- El sistema registra el intento fallido y cae a pantalla.
- Recepción debe reforzar el llamado verbal mientras dure.

### Se cae la pantalla

- Abrir la URL en otro dispositivo o TV; no requiere autenticación.
- La pantalla no muestra datos clínicos, así que puede quedar visible sin riesgo.

## Incidentes

1. **Datos expuestos o link filtrado:** revocar el link (regenerarlo), revisar accesos y registrar el incidente.
2. **Llamado duplicado o perdido:** revisar `queue_events` del ticket por `ticketId`.
3. **Usuario sospechoso:** desactivar `staff_users.active`, rotar contraseña, revisar eventos.
4. **Conector con credenciales comprometidas:** deshabilitar el conector, rotar la clave en HSI y en turnera.
5. **Caída total:** activar el procedimiento manual del efector; turnera no es sistema de registro.

## Cierre del día

1. Cerrar atenciones pendientes (`attend`) o marcarlas ausentes.
2. Revisar métricas del día (`/metrics`) y el estado del conector.
3. Confirmar que la purga programada corrió (`/admin/retention/runs`).
4. Registrar incidentes y observaciones del personal.

## Dry run (checklist)

- [ ] Un check-in por QR/código, uno por búsqueda y uno nuevo.
- [ ] Llamado con `Alt+L` y con el botón.
- [ ] Inicio de atención solo con rol médico.
- [ ] Ausencia en turnos y reapertura.
- [ ] Ausencia en guardia y re-triage (si aplica).
- [ ] “Voy en camino” desde el link del paciente.
- [ ] Corte de red simulado y resincronización sin duplicados.
- [ ] Pantalla actualizada en menos de 5 s.
- [ ] Conector apagado/encendido sin perder tickets.

## Contactos

| Rol                   | Nombre | Teléfono | Horario |
| --------------------- | ------ | -------- | ------- |
| Referente del efector |        |          |         |
| Referente técnico     |        |          |         |
| Soporte turnera       |        |          |         |
| Seguridad / datos     |        |          |         |
