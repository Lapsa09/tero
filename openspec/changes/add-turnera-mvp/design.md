## Context

Proyecto nuevo: `turnera/` no tiene código, manifiesto ni tooling. Ver `proposal.md` para la motivación. Los requisitos normativos viven en `specs/`; este documento explica el *cómo*.

Restricciones que moldean el diseño:

- **HSI** es el sistema de registro clínico provincial. Según el repo público (fork La Rioja del proyecto base PLADEMA/UNICEN, Apache 2.0): backend **Java 11 / Spring Boot 2.6**, API **REST** con **JWT** y **Swagger** (`/api/swagger-ui.html`), **PostgreSQL 11**, front Angular 12 + ReactAdmin. Sus eventos documentados cubren odontología e internación, **no turnos ni guardia**. Hay que confirmar la versión bonaerense contra la instancia real.
- **Comprador municipal**, con efectores de madurez variable: algunos gestionan la cola dentro de HSI, otros en papel o mostrador.
- **Pacientes sin smartphone** y **conectividad irregular** son caso central, no borde.
- **Leyes 25.326 / 26.529**: datos sensibles, minimización, retención, auditoría.

## Goals / Non-Goals

**Goals:**
- Overlay read-only que no reemplaza ni escribe en HSI.
- Operar igual con o sin HSI, mediante tiers de integración.
- Consola de 1 tap como sensor universal del estado vivo.
- Canal paciente sin instalación, con fallback accesible.
- Privacidad por minimización desde el modelo de datos.
- Un solo tenant (municipio) en el MVP, con esquema listo para más.

**Non-Goals:**
- Reemplazar HSI o cualquier HIS.
- Escribir o actualizar datos clínicos.
- App nativa iOS/Android.
- SaaS multi-municipio, facturación u onboarding self-service.
- Integración con HIS distintos de HSI en el MVP.
- Guardia completa en fase 1; va después de turnos.

## Decisions

### D1. Overlay read-only, sin write-back

Turnera lee de HSI y nunca escribe. La verdad clínica y la agenda siguen siendo de HSI.

**Alternativas descartadas:** forkear HSI (costo político y de mantenimiento, y un municipio no controla el sistema provincial) y write-back (riesgo clínico y de integridad; convierte a turnera en sistema de registro sin serlo).

**Consecuencia:** en Tier 1, turnera mantiene estado vivo propio (consola) que puede divergir del de HSI. Se resuelve con reglas de reconciliación por campo (ver D5).

### D2. La consola es el sensor universal

El estado "llegó / esperando / llamado / en atención" no siempre está en HSI. La consola de 1 tap lo captura y es el camino que funciona en cualquier efector, incluso sin integración.

**Alternativa descartada:** esperar a que HSI exponga el estado vivo. Deja al producto bloqueado por una autorización provincial.

**Consecuencia:** el éxito depende de la fricción. Una sola acción para llamar, soporte de lector de QR/teclado, y entrenamiento mínimo son requisitos de producto, no detalles de UI.

### D3. Tiers de integración 0/1/2

| Tier | Fuente del estado vivo | Integración | Uso típico |
|---|---|---|---|
| 0 |consola | ninguna | CAPS humilde, papel/Excel |
| 1 | consola + roster de HSI | polling de turnos | efector que agenda en HSI |
| 2 | HSI | polling de cola completa | hospital integrado |

El tier es configuración por efector. El core es el mismo; solo cambia el conector.

**Alternativa descartada:** una única integración "completa". No soporta la realidad variable y vuelve el MVP dependiente de la provincia.

### D4. REST polling, no réplica de DB ni eventos

Se consume la API REST de HSI (Swagger, JWT) con un usuario read-only por efector, polling cada 15-30 s. La cola se mueve en minutos, no en segundos.

**Alternativas descartadas:** réplica read-only de PostgreSQL (más rápida, pero acoplada al esquema y frágil ante updates de HSI) y bus de eventos (existe, pero no cubre turnos/guardia en la versión documentada). La réplica queda como plan B si la API no expone lo necesario o el polling genera carga.

**Consecuencia:** la API está pensada para la SPA Angular, no para integradores. La capa anti-corruption (D5) es obligatoria, no opcional.

### D5. Capa anti-corruption

El dominio interno habla `Ticket`, `Cola`, `Servicio`, `Recurso`, `Prioridad`, `Estado`. El conector traduce desde/hacia HSI y es el único lugar que conoce nombres de campos externos.

**Regla de reconciliación (Tier 1):** cada campo tiene un dueño. El roster (quién tiene turno) viene de HSI; la presencia, el llamado y el cierre vienen de la consola. Ante conflicto, gana el dueño del campo y se registra la discrepancia.

**Alternativa descartada:** mapear HSI directo al modelo interno. Cualquier cambio de esquema rompería todo el sistema.

### D6. Single-tenant ahora, tenant-ready después

Despliegue dedicado al municipio. El esquema incluye `tenant_id` desde el inicio (barato), pero no se construye aislamiento multi-tenant, onboarding ni billing en el MVP.

**Alternativa descartada:** SaaS multi-municipio desde el día uno. Agrega complejidad de aislamiento, seguridad y operación sin demanda validada.

### D7. Canal paciente: PWA + WhatsApp; pantalla como accesibilidad

Cadena de notificación: **PWA** (estado y "voy en camino", sin instalar) → **WhatsApp** (canal masivo en Argentina) → **pantalla + llamado verbal** (sin celular, o si WhatsApp falla). WhatsApp usa la Cloud API de Meta con plantillas aprobadas (`docs/whatsapp-plantillas.md`); hasta que estén aprobadas, el piloto funciona con PWA y pantalla.

**Alternativas descartadas:** SMS (segundo proveedor y costo por mensaje para un público que ya usa WhatsApp), app nativa (barrera de instalación) y solo pantalla (no resuelve esperar afuera).

**Consecuencias:** cambiar un texto exige volver a aprobar la plantilla, y Meta cobra por mensaje. El piloto debe medir costo por notificación y definir quién lo paga. Meta recibe el teléfono y el texto del aviso. Sin webhooks, "enviado" significa que Meta aceptó el mensaje, no que llegó.

### D8. Privacidad por minimización

- La pantalla pública muestra **ticket o alias + consultorio**, nunca nombre completo ni diagnóstico.
- El conector ingiere solo los campos necesarios (identificador, servicio, destino, timestamps, prioridad, contacto); descarta historia clínica y diagnóstico.
- Logs sin payloads sensibles; retención definida por efector.

**Alternativa descartada:** mostrar nombre y motivo en pantalla. Es más "cálido", pero filtra que una persona está en un servicio y viola minimización.

### D9. Dos modos, dos promesas

- **Turnos:** ETA con ventana y confianza; el paciente puede irse y volver. Ausente → gracia y reagenda.
- **Guardia:** prioridad por triage, sin FIFO; mensaje "quedate cerca", llamado repetido. Ausente → **re-triage**, no al final de la cola; nunca se sugiere irse a casa.

**Alternativa descartada:** un solo modo con ETA. En guardia la prioridad cambia con la llegada de un paciente más grave y la promesa de tiempo sería falsa (y riesgosa).

### D10. ETA simple y explicable

Mediana móvil de duraciones recientes por recurso/servicio, ajustada por el progreso vivo de la cola. Salida: rango (p10-p90) + indicador de confianza según tamaño de muestra. Recalculo en cada llamado/cierre.

**Alternativas descartadas:** ML (sin datos suficientes y sin explicabilidad para el paciente) y duración fija por turno (ignora la varianza, que es el problema).

### D11. Topología: cloud central en el MVP, edge después

Una instancia cloud para el municipio; la consola y la pantalla toleran cortes con caché local y cola de sincronización. Para hospitales grandes, un nodo local por efector queda como evolución.

**Alternativa descartada:** edge-first. Más resiliente, pero multiplica operación y despliegue en efectores con poca IT.

**Consecuencia:** si se cae internet, la pantalla puede quedar sin datos; el fallback tradicional (llamado verbal) cubre el caso. Aceptable para el piloto, no para un hospital.

### D12. Stack: TypeScript end-to-end + PostgreSQL

- **Backend:** Node 22 + TypeScript + Express + Zod, PostgreSQL 16, **SSE** para empujar cambios a consola y pantalla. Sin Redis en el MVP.
- **Jobs:** timers en proceso en el MVP (purga de retención en la API, polling en el conector); las notificaciones salen del proceso de la API, sin cola ni reintentos: el llamado dentro del request con timeout, el "preparate" en segundo plano. La repetición y el escalamiento de guardia usan otro timer (cada 10 s) con el estado guardado en `tickets`: sobreviven a un reinicio sin sumar una dependencia, y cada paso se reserva con un `UPDATE` condicional para no enviarlo dos veces. **pg-boss**, sobre la misma base, queda para cuando hagan falta reintentos de envío.
- **Frontend:** React + Vite. Consola y PWA del paciente comparten stack; `vite-plugin-pwa` para el service worker. Pantalla pública como página web que consume SSE.
- **Conector HSI:** servicio TypeScript separado (mismo repo, workspace) que hace polling REST y publica al core vía la ACL.
- **Hosting:** una VM Linux (proveedor municipal/argentino) con Docker Compose: app, Postgres y Caddy (TLS). Backups diarios. Sin Kubernetes en el MVP.

**Por qué:** es el stack que el equipo ya usa en `../transito-backend` (Express/Postgres) y `../transito` (React): un solo lenguaje, contratación local fácil y operación simple. La carga es I/O-bound (colas, polling, notificaciones), donde Node rinde bien.

**Alternativas descartadas:** Java/Spring (alinea con HSI pero suma otro runtime y lentitud de iteración; no hace falta para un overlay read-only), Python (otro lenguaje sin ventaja clara), BaaS tipo Supabase/Firebase (residencia de datos y lock-in inaceptables para salud pública).

## Modelo de datos (conceptual)

```
Tenant 1---* Efector 1---* Servicio 1---* Recurso (consultorio)
                                  |
                                  *---* Cola ---* Ticket
                                                   |
                                                   *---* QueueEvent (auditoría)
                                                   *---* Notification (canal, estado)
Efector 1---1 ConnectorConfig (tier, credenciales, intervalo)
MetricSnapshot (efector, servicio, período)
```

## Flujo (Tier 1, turnos)

```
Paciente      Consola        Core            HSI           Canal
   |            |              |               |              |
   |--check-in->|              |               |              |
   |            |--evento----->|               |              |
   |            |              |--poll-------->|              |
   |            |              |<--roster------|              |
   |            |              |--calcula ETA                 |
   |<-----------|--------------|--estimado------------------>|
   |            |              |               |              |
   |--"voy"---->|              |               |              |
   |            |--llamado---->|               |              |
   |<-----------|--------------|--"es tu turno, consult. 3"-->|
```

## Risks / Trade-offs

- **Fricción del personal** → llamar con una sola acción, QR/teclado, capacitación de minutos; si no se usa, el producto muere. Mitigación: piloto con acompañamiento y métrica de uso.
- **Costo de WhatsApp** → medir costo por notificación en el piloto; fallback a pantalla; definir presupuesto con el municipio.
- **Carga y límites de la API de HSI** → intervalo configurable, backoff, caché; evaluar réplica si hay techo.
- **Drift de esquema de HSI** → ACL + contract tests + versión pinneada; monitoreo de errores de mapeo.
- **Divergencia consola vs HSI (Tier 1)** → dueño por campo y reconciliación explícita; registrar discrepancias.
- **Brecha de privacidad en pantalla** → alias/ticket, sin nombres por defecto, sin diagnóstico.
- **Corte de conectividad** → caché local, cola de sincronización y fallback tradicional.
- **ETA sobreprometida** → mostrar rango + confianza y copy "puede variar"; nunca un horario exacto.
- **Seguridad clínica en guardia** → re-triage ante ausencia, escalamiento a personal, nunca "vaya a su casa".
- **Adopción en efectores humildes** → modo liviano sin hardware (una tablet/celular del personal).

## Migration Plan

- **Fase 0 — desarrollo:** levantar HSI local con Docker para construir y testear el conector sin credenciales provinciales; implementar consola + canal paciente en Tier 0.
- **Fase 1 — piloto:** un efector municipal, un servicio de especialidad con turnos. Medir espera en sala, uso de espera remota, ausentismo y costo por notificación.
- **Fase 2 — conector:** activar Tier 1/2 por efector cuando haya autorización y credenciales; reconciliación y contract tests.
- **Fase 3 — guardia:** triage, re-triage y seguridad clínica.
- **Rollback:** turnera es aditiva. Apagar el conector o la app deja el proceso tradicional intacto; no hay dependencia inversa.

## Open Questions

- **Efector y servicio piloto** concretos (no cambia el build; sí el despliegue).
- **Hardware**: quién provee pantallas/tablets; el piloto asume dispositivos existentes.
- **Cuenta de WhatsApp Business** y costo por mensaje; el piloto define presupuesto.
- **Acuerdo de tratamiento de datos** con el efector/provincia y retención (prerrequisito de go-live).
- **Versión de HSI en PBA** vs el fork público: confirmar endpoints de turnos/guardia y si exponen estado vivo (spike temprano; no bloquea Tier 0).
