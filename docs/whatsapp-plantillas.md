# Plantillas de WhatsApp

Textos para registrar en WhatsApp Manager antes de activar `WHATSAPP_ENABLED`. Son los
de `MESSAGE_TEMPLATES` en `apps/api/src/core/messages.ts`; un test verifica que coincidan.
Si cambia un texto, hay que volver a aprobar la plantilla.

- **Categoría:** Utility. **Idioma:** Spanish (ARG), `es_AR`.
- **Variables:** posicionales, solo en el cuerpo. Sin encabezado, pie ni botones.
- **Prefijo:** `turnera_` (`WHATSAPP_TEMPLATE_PREFIX`).

## `turnera_scheduled_estimate`

```text
Turno {{1}}: atención estimada {{2}} en {{3}}. Te avisamos cuando falte poco. Te guardamos el turno durante {{4}} desde el llamado.
```

Ejemplos: `{{1}}` = T-AB12; `{{2}}` = entre las 10:20 y las 10:45; `{{3}}` = Clínica médica; `{{4}}` = 10 minutos.

## `turnera_scheduled_get_ready`

```text
Turno {{1}}: faltan pocos pacientes. Acercate a {{2}} y esperá el llamado.
```

Ejemplos: `{{1}}` = T-AB12; `{{2}}` = Clínica médica.

## `turnera_scheduled_turn`

```text
Turno {{1}}: es tu turno en {{2}}. Acercate ahora.
```

Ejemplos: `{{1}}` = T-AB12; `{{2}}` = Consultorio 3.

## `turnera_scheduled_repeat`

```text
Turno {{1}}: es tu turno en {{2}}. Repetimos el llamado: si no lo escuchaste, acercate al mostrador.
```

Ejemplos: `{{1}}` = T-AB12; `{{2}}` = Consultorio 3.

## `turnera_scheduled_absence`

```text
Turno {{1}}: no te pudimos ubicar. Podés reprogramar tu turno desde el mismo enlace.
```

Ejemplos: `{{1}}` = T-AB12.

## `turnera_guardia_estimate`

```text
Ticket {{1}}: prioridad {{2}}. Espera estimada {{3}}. Quedate cerca de la guardia; te avisamos cuando te llamen.
```

Ejemplos: `{{1}}` = G-AB12; `{{2}}` = amarilla (demora); `{{3}}` = entre las 10:20 y las 10:45.

## `turnera_guardia_get_ready`

Hoy no se envía: en guardia no hay "preparate".

```text
Ticket {{1}}: falta poco para tu atención. Acercate a {{2}} y esperá el llamado.
```

Ejemplos: `{{1}}` = G-AB12; `{{2}}` = Guardia.

## `turnera_guardia_turn`

```text
Ticket {{1}}: es tu turno en {{2}}. Acercate ahora.
```

Ejemplos: `{{1}}` = G-AB12; `{{2}}` = Consultorio 3.

## `turnera_guardia_repeat`

```text
Ticket {{1}}: es tu turno en {{2}}. Repetimos el llamado: si no lo escuchaste, acercate al mostrador.
```

Ejemplos: `{{1}}` = G-AB12; `{{2}}` = Consultorio 3.

## `turnera_guardia_absence`

```text
Ticket {{1}}: no te pudimos ubicar. Acercate a enfermería para que te reevalúen; seguís en la guardia.
```

Ejemplos: `{{1}}` = G-AB12.
