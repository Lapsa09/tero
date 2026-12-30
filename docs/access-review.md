# Revisión de accesos, roles y auditoría

> Checklist para firmar antes del piloto (tarea 6.3). Se repite al ingreso o egreso
> de personal y al menos una vez por trimestre.

## Matriz de permisos

| Permiso               | admin | recepción | enfermería | médico       |
| --------------------- | ----- | --------- | ---------- | ------------ |
| Leer cola             | ✅    | ✅        | ✅         | ✅           |
| Check-in              | ✅    | ✅        | ✅         | ❌           |
| Llamar / re-llamar    | ✅    | ✅        | ✅         | ✅           |
| Iniciar atención      | ✅    | ❌        | ❌         | ✅           |
| Cerrar atención       | ✅    | ✅        | ✅         | ✅           |
| Marcar ausente        | ✅    | ✅        | ✅         | ❌           |
| Reprogramar / reabrir | ✅    | ✅        | ✅         | ❌           |
| Triage / re-triage    | ✅    | ❌        | ✅         | ❌           |
| Métricas              | ✅    | ✅        | ✅         | ✅ (lectura) |
| Configurar conector   | ✅    | ❌        | ❌         | ❌           |
| Ejecutar purga        | ✅    | ❌        | ❌         | ❌           |
| Gestionar usuarios    | ✅    | ❌        | ❌         | ❌           |

## Checklist de accesos

- [ ] Cada persona tiene usuario nominal; no hay cuentas compartidas.
- [ ] Los usuarios dados de baja están con `active = false`.
- [ ] Los roles coinciden con la matriz y con la función real.
- [ ] Los administradores son el mínimo necesario.
- [ ] El usuario HSI del conector es read-only y exclusivo de turnera.
- [ ] Los secretos (`AUTH_SECRET`, clave HSI, token de WhatsApp) están fuera del repositorio.
- [ ] El acceso a la base y al servidor está restringido por red/VPN.
- [ ] `/internal/*` no está publicado a internet.
- [ ] La consola y la API usan HTTPS en producción.
- [ ] Hay un procedimiento escrito de baja de acceso.

## Auditoría

Cada cambio de estado genera un `queue_event` con:

- `ticket_id`, `tenant_id`, `efector_id`
- tipo (`check_in`, `call`, `start`, `attend`, `mark_absent`, `reschedule`, `retriage`, `reconciled`)
- actor (`actor_id`, `actor_role`; `system` para jobs)
- estado anterior y nuevo
- timestamp y payload operativo (sin datos clínicos)

Verificación sugerida:

```sql
SELECT type, actor_role, count(*)
FROM queue_events
WHERE created_at > now() - interval '1 day'
GROUP BY type, actor_role
ORDER BY count(*) DESC;
```

## Registro de la revisión

| Fecha | Revisor | Cambios | Firma |
| ----- | ------- | ------- | ----- |
|       |         |         |       |
