## 1. Fundaciones del repo

- [x] 1.1 Crear monorepo con pnpm workspaces: `apps/api`, `apps/console`, `apps/patient`, `apps/screen`, `apps/hsi-connector`, `packages/shared`. Verify: `pnpm install` y un build vacío de cada workspace terminan en verde.
- [x] 1.2 Configurar TypeScript estricto, ESLint, Prettier y Vitest en la raíz. Verify: `pnpm lint && pnpm typecheck && pnpm test` pasa en verde.
- [x] 1.3 Armar `docker-compose.dev.yml` con PostgreSQL 16, API y Caddy. Verify: `docker compose up` levanta y `GET /health` responde 200.
- [x] 1.4 Implementar configuración por entorno con validación Zod y `.env.example`. Verify: la app falla al arrancar con env inválido y no hay secretos versionados.
- [x] 1.5 Configurar migraciones con Drizzle + drizzle-kit. Verify: `migrate up` y `migrate down` son idempotentes sobre una base limpia.

## 2. Modelo y motor de colas (queue-overlay)

- [x] 2.1 Crear esquema `tenants`, `efectores`, `services`, `resources`, `tickets`, `queue_events`, `notifications`, `connector_configs`, `metric_snapshots` con `tenant_id` y FKs. Verify: la migración crea tablas, índices y constraints de alcance.
- [x] 2.2 Implementar la máquina de estados del ticket (waiting, called, in-attention, attended, absent) por modo. Verify: tests cubren transiciones válidas e inválidas.
- [x] 2.3 Implementar ordenamiento: turnos por hora/llegada, guardia por prioridad de triage. Verify: tests muestran el orden correcto en cada modo.
- [x] 2.4 Implementar gracia/ausencia: turnos reagenda, guardia vuelve a triage. Verify: tests para ambos modos.
- [x] 2.5 Implementar ETA (mediana móvil, rango p10-p90, confianza) y recálculo en llamado/cierre. Verify: tests con fixtures de duraciones.
- [x] 2.6 Implementar ocupación y métricas (espera promedio, espera remota %, ausentismo). Verify: tests sobre un dataset sembrado devuelven los tres indicadores.
- [x] 2.7 Aplicar aislamiento por tenant/efector en repositorios y endpoints. Verify: un request cross-tenant devuelve vacío o 403.

## 3. Consola de personal (staff-console)

- [x] 3.1 Implementar auth de personal y RBAC (recepción, enfermería, médico). Verify: tests de permisos por rol.
- [x] 3.2 Implementar endpoints de check-in (QR/ticket/búsqueda), call-next, attended/absent, triage y destino. Verify: integration tests de cada endpoint.
- [x] 3.3 Construir UI de llamado 1 tap con selector de consultorio, usable con teclado y lector QR. Verify: E2E llama al siguiente con una sola acción.
- [x] 3.4 Construir UI de check-in (QR, ticket, búsqueda). Verify: E2E marca presente y encola.
- [x] 3.5 Registrar auditoría de operador en cada cambio de estado. Verify: cada acción genera un `queue_event` con actor y timestamp.
- [x] 3.6 Emitir actualizaciones por SSE a la consola. Verify: un cambio se refleja en menos de 2 segundos.
- [x] 3.7 Implementar cola offline con sincronización sin duplicados. Verify: al cortar la red las acciones se encolan y al reconectar se sincronizan una sola vez.

## 4. Canal paciente (patient-channel)

- [x] 4.1 Implementar link de ticket con token firmado y expiración. Verify: muestra solo ese ticket; token inválido o expirado devuelve 403.
- [x] 4.2 Generar QR de turno/check-in. Verify: escanear el QR abre el estado del ticket.
- [x] 4.3 Convertir la vista del paciente en PWA instalable con service worker y actualización en vivo. Verify: instala y refleja cambios sin recargar.
- [x] 4.4 Implementar abstracción de canal con SMS, pantalla y WhatsApp detrás de flag. Verify: tests de canal y de fallback entre canales.
- [x] 4.5 Implementar notificaciones escalonadas de turnos (estimado, preparate, turno). Verify: se envían en orden y el llamado incluye destino.
- [x] 4.6 Implementar mensajería de guardia (prioridad, "quedate cerca", repetido + escalamiento). Verify: tests de copy y de repetición.
- [x] 4.7 Capturar contacto de acompañante y rutear notificaciones. Verify: la notificación llega al número capturado.
- [x] 4.8 Implementar "voy en camino" y aplicación de gracia. Verify: la confirmación aplica o extiende la gracia.
- [x] 4.9 Construir pantalla pública con alias/ticket y destino, sin datos clínicos. Verify: render correcto y test de que no filtra diagnóstico ni nombre completo.
- [x] 4.10 Registrar estado de entrega por intento y aplicar fallback. Verify: cada envío registra canal y resultado; un fallo dispara el siguiente canal.

## 5. Conector HSI (hsi-connector)

- [ ] 5.1 Spike: levantar HSI local con Docker y documentar endpoints de turnos/guardia, auth y esquema. Verify: un request read-only contra HSI local devuelve datos.
- [x] 5.2 Implementar configuración por efector (tier, credenciales, intervalo, flag on/off). Verify: con tier 0 el conector no llama a HSI.
- [x] 5.3 Implementar cliente REST de HSI (JWT, read-only) con polling, retry y backoff. Verify: contra HSI local; un timeout no rompe la cola.
- [x] 5.4 Implementar ACL tier 1 (roster) y tier 2 (cola completa). Verify: mapping tests y un cambio de campo externo solo afecta al conector.
- [x] 5.5 Implementar reconciliación por dueño de campo y log de discrepancias. Verify: test de conflicto resuelve según el dueño y registra la discrepancia.
- [x] 5.6 Aplicar minimización: descartar contenido clínico y loguear sin payloads. Verify: no se persiste diagnóstico y los logs no contienen datos sensibles.
- [x] 5.7 Implementar degradación y reconciliación al volver HSI. Verify: apagar HSI deja la consola operando; al encender, reconcilia sin duplicar ni perder tickets.

## 6. Privacidad, seguridad y cumplimiento

- [ ] 6.1 Redactar threat model e inventario de datos. Verify: documento revisado y aprobado por el referente de seguridad.
- [x] 6.2 Definir retención e implementar job de purga. Verify: la purga borra según la política y queda auditada.
- [ ] 6.3 Revisar accesos, roles y auditoría. Verify: checklist de accesos firmado.
- [ ] 6.4 Redactar el acuerdo de tratamiento de datos con efector/provincia. Verify: aprobado antes del go-live.

## 7. Despliegue y piloto

- [ ] 7.1 Armar compose de producción con Caddy TLS y backups. Verify: deploy en staging y restore de backup probado.
- [ ] 7.2 Confirmar efector y servicio piloto, y sembrar su configuración. Verify: la cola del piloto queda operativa.
- [ ] 7.3 Implementar observabilidad: logs estructurados, métricas y alertas de conector/notificaciones. Verify: una falla simulada dispara la alerta.
- [ ] 7.4 Escribir runbook del piloto (check-in, llamado, fallback, incidente). Verify: dry run completo con el personal.
- [ ] 7.5 Ejecutar el piloto y medir espera, espera remota %, ausentismo y costo por notificación. Verify: informe con 4-6 semanas de datos.

## 8. Guardia (post-piloto)

- [x] 8.1 Construir UI de triage con prioridades y RBAC de enfermería. Verify: tests de permisos y de orden por prioridad.
- [x] 8.2 Implementar re-triage de ausente y escalamiento a personal. Verify: test de ausencia en guardia vuelve a triage.
- [x] 8.3 Implementar mensajería de guardia y llamado repetido. Verify: test de repetición y escalamiento.
- [ ] 8.4 Revisar el modelo de seguridad clínica con un referente médico. Verify: sign-off documentado.
