## Why

Las salas de espera de los efectores públicos se saturan porque el paciente no puede alejarse sin perder su turno: si se va, no escucha el llamado; si se queda, se expone al contagio y a la incomodidad. HSI ya gestiona la cola clínica, pero no tiene una capa de comunicación con el paciente. Turnera es un overlay de lectura que le devuelve certeza al paciente —puede esperar afuera y volver a tiempo— sin reemplazar ni escribir en HSI, y que funciona incluso en efectores que no usan HSI para gestionar la cola.

## What Changes

- Nuevo **overlay de colas por efector**, con dos modos: turnos programados (ETA predictiva con ventana) y guardia (prioridad por triage, no FIFO).
- **Consola de 1 tap** para el personal (check-in, llamado, atendido/ausente, triage), que actúa como sensor universal cuando HSI no expone el estado vivo.
- **Canal paciente sin instalación**: check-in por QR, PWA y WhatsApp/SMS; pantalla en sala y llamado tradicional como fallback accesible para quien no tiene celular.
- **Conector HSI read-only opcional por efector**, con tiers de integración (0: sin HSI; 1: solo roster de turnos; 2: cola completa) y polling, sin escritura.
- **Métricas de gestión** para el municipio: espera en sala, porcentaje que esperó afuera, ausentismo.
- **Despliegue single-tenant** para el municipio, con esquema preparado para múltiples tenants sin construir un SaaS en el MVP.

Sin cambios disruptivos: el proyecto parte de cero, no hay código ni contratos previos.

## Capabilities

### New Capabilities
- `queue-overlay`: modelo multi-efector, modos turnos/guardia, estados del ticket, ETA, políticas de gracia y re-triage, y métricas de gestión.
- `staff-console`: consola de 1 tap para recepción, enfermería y médico; check-in, llamado, atendido/ausente y asignación de triage.
- `patient-channel`: check-in por QR, PWA/WhatsApp/SMS, pipeline de notificaciones, contacto de acompañante y accesibilidad (pantalla + llamado tradicional).
- `hsi-connector`: contrato de lectura read-only de HSI, tiers de integración, polling, capa anti-corruption y activación opcional por efector.

### Modified Capabilities
<!-- Ninguna: no existen specs previas en el proyecto. -->

## Impact

- Proyecto nuevo: no hay código, manifiesto ni tooling previo en `turnera`.
- Depende de HSI (Java 11 / Spring Boot, API REST con JWT, PostgreSQL 11) **solo en modo lectura** y solo cuando el efector lo autoriza.
- Requiere cumplimiento de Ley 25.326 (datos personales/sensibles) y 26.529 (derechos del paciente): minimización, retención, auditoría y acuerdo con el efector.
- Decisiones diferidas: topología de despliegue (cloud central vs nodo local por efector) y hardware (pantallas/tablets) se resuelven después del MVP.
- El MVP es tier-agnóstico: consola + canal paciente + pantalla opcional en un efector y un servicio de especialidad con turnos; el conector HSI es fase 2.
