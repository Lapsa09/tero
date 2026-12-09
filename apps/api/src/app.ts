import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import QRCode from 'qrcode';
import type { ZodType } from 'zod';
import {
  checkInSchema,
  connectorConfigSchema,
  externalRosterSchema,
  loginSchema,
  metricsQuerySchema,
  onMyWaySchema,
  retriageSchema,
  ticketActionSchema,
  type ExternalRosterPayload,
} from '@turnera/shared';
import { and, eq } from 'drizzle-orm';
import type { AppConfig } from './config.js';
import type { Database } from './db/client.js';
import { staffUsers } from './db/schema.js';
import { verifyPassword } from './auth/password.js';
import {
  authenticate,
  assertEfectorAccess,
  EfectorAccessError,
  hasPermission,
} from './auth/middleware.js';
import {
  effectivePatientClaims,
  effectiveStaffClaims,
  signToken,
  verifyToken,
} from './auth/token.js';
import { idempotency } from './auth/idempotency.js';
import { AppError, forbidden } from './errors.js';
import { logger } from './logger.js';
import type { RealtimeHub } from './realtime/hub.js';
import type { NotificationService } from './services/notifications.js';
import type { QueueService } from './services/queue-service.js';
import type { ConnectorService } from './services/connector-service.js';
import { purgeExpired, lastRetentionRuns } from './services/retention.js';
import { listEvents } from './repositories/tickets.js';

export interface AppDependencies {
  config: AppConfig;
  db: Database;
  hub: RealtimeHub;
  queue: QueueService;
  notifications: NotificationService;
  connectors: ConnectorService;
  startedAt?: Date;
}

const ACTION_PERMISSION: Record<string, string> = {
  call: 'ticket:call',
  start: 'ticket:start',
  attend: 'ticket:attend',
  mark_absent: 'ticket:absent',
  reschedule: 'ticket:reschedule',
};

export function createApp(deps: AppDependencies) {
  const { config, db, hub, queue, notifications, connectors } = deps;
  const startedAt = deps.startedAt ?? new Date();
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));
  app.use(
    cors({
      origin: config.CORS_ORIGINS,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['content-type', 'authorization', 'idempotency-key'],
    }),
  );

  app.use((request, response, next) => {
    const requestId = request.header('x-request-id') ?? randomUUID();
    response.setHeader('x-request-id', requestId);
    const started = Date.now();
    response.on('finish', () => {
      logger.info('http_request', {
        requestId,
        method: request.method,
        path: request.path,
        status: response.statusCode,
        durationMs: Date.now() - started,
      });
    });
    next();
  });

  const parse = <T>(schema: ZodType<T>, data: unknown): T => {
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        result.error.issues
          .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
          .join('; '),
      );
    }
    return result.data;
  };

  const efectorIdFrom = (request: Request, source: 'body' | 'query' = 'body'): string => {
    const raw = source === 'body' ? request.body?.efectorId : request.query.efectorId;
    if (typeof raw !== 'string' || !raw) {
      throw new AppError(400, 'VALIDATION_ERROR', 'efectorId is required');
    }
    return raw;
  };

  const param = (request: Request, name: string): string => {
    const raw = request.params[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (!value) throw new AppError(400, 'VALIDATION_ERROR', `${name} is required`);
    return value;
  };

  app.get('/health', async (_request, response) => {
    try {
      await db.execute('select 1');
      response.status(200).json({
        status: 'ok',
        db: 'ok',
        version: process.env.npm_package_version ?? '0.0.0',
        uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
      });
    } catch {
      response.status(503).json({ status: 'degraded', db: 'down' });
    }
  });

  app.get('/ops/metrics', (_request, response) => {
    response
      .type('text/plain')
      .send(
        [
          '# HELP turnera_uptime_seconds Seconds since process start',
          '# TYPE turnera_uptime_seconds gauge',
          `turnera_uptime_seconds ${Math.round((Date.now() - startedAt.getTime()) / 1000)}`,
          '# HELP turnera_sse_subscribers Active SSE subscribers',
          '# TYPE turnera_sse_subscribers gauge',
          `turnera_sse_subscribers ${hub.size}`,
          '',
        ].join('\n'),
      );
  });

  // ---- auth -------------------------------------------------------------
  app.post('/auth/login', async (request, response) => {
    const input = parse(loginSchema, request.body);
    const [user] = await db
      .select()
      .from(staffUsers)
      .where(and(eq(staffUsers.email, input.email), eq(staffUsers.active, true)))
      .limit(1);
    if (!user || !verifyPassword(input.password, user.passwordHash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'invalid email or password');
    }
    const token = signToken(
      {
        kind: 'staff',
        sub: user.id,
        role: user.role,
        tenantId: user.tenantId,
        efectorId: user.efectorId,
      },
      config.AUTH_SECRET,
      config.STAFF_TOKEN_TTL_SECONDS,
    );
    response.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        tenantId: user.tenantId,
        efectorId: user.efectorId,
      },
    });
  });

  const staff = [authenticate(config.AUTH_SECRET)];

  app.get('/auth/me', ...staff, (request, response) => {
    response.json({ user: request.staff });
  });

  // ---- staff: catalogue -------------------------------------------------
  app.get('/efectores', ...staff, async (request, response) => {
    const rows = await queue.listEfectores(request.staff!.tenantId);
    response.json({ efectores: rows });
  });

  app.get('/efectores/:efectorId/services', ...staff, async (request, response) => {
    const efectorId = param(request, 'efectorId');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    response.json({ services: await queue.listServices(request.staff!.tenantId, efectorId) });
  });

  app.get('/efectores/:efectorId/resources', ...staff, async (request, response) => {
    const efectorId = param(request, 'efectorId');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    response.json({ resources: await queue.listResources(request.staff!.tenantId, efectorId) });
  });

  // ---- staff: tickets ---------------------------------------------------
  app.post('/tickets/check-in', ...staff, idempotency(db), async (request, response) => {
    const input = parse(checkInSchema, request.body);
    assertEfectorAccess(request.staff!, input.efectorId);
    ensurePermission(request.staff!.role, 'ticket:checkin');
    const ticket = await queue.checkIn(request.staff!.tenantId, input, {
      id: request.staff!.sub,
      role: request.staff!.role,
    });
    response.status(201).json({ ticket });
  });

  app.get('/tickets/search', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    const query = typeof request.query.q === 'string' ? request.query.q : '';
    if (!query) throw new AppError(400, 'VALIDATION_ERROR', 'q is required');
    response.json({ tickets: await queue.search(request.staff!.tenantId, efectorId, query) });
  });

  app.get('/tickets/:ticketId', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    response.json({
      ticket: await queue.getTicketForStaff(
        request.staff!.tenantId,
        efectorId,
        param(request, 'ticketId'),
      ),
    });
  });

  app.get('/tickets/:ticketId/events', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    assertEfectorAccess(request.staff!, efectorId);
    if (request.staff!.role !== 'admin') throw forbidden('audit is restricted to admins');
    response.json({
      events: await listEvents(db, request.staff!.tenantId, param(request, 'ticketId')),
    });
  });

  app.get('/tickets/:ticketId/notifications', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    response.json({
      notifications: await notifications.listForTicket(
        request.staff!.tenantId,
        param(request, 'ticketId'),
      ),
    });
  });

  app.get('/tickets/:ticketId/qr', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    const ticket = await queue.getTicketForStaff(
      request.staff!.tenantId,
      efectorId,
      param(request, 'ticketId'),
    );
    const token = signToken(
      { kind: 'patient', ticketId: ticket.id, tenantId: ticket.tenantId },
      config.AUTH_SECRET,
      config.PATIENT_LINK_TTL_SECONDS,
    );
    const url = `${config.PUBLIC_BASE_URL}/t/${token}`;
    const png = await QRCode.toBuffer(url, { type: 'png', width: 320, margin: 1 });
    response.type('png').send(png);
  });

  // Same signed link as the QR, in plain text: staff can copy it into WhatsApp
  // or read it over the phone, which keeps the channel working without a QR.
  app.get('/tickets/:ticketId/link', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    const ticket = await queue.getTicketForStaff(
      request.staff!.tenantId,
      efectorId,
      param(request, 'ticketId'),
    );
    const token = signToken(
      { kind: 'patient', ticketId: ticket.id, tenantId: ticket.tenantId },
      config.AUTH_SECRET,
      config.PATIENT_LINK_TTL_SECONDS,
    );
    response.json({
      url: `${config.PUBLIC_BASE_URL}/t/${token}`,
      expiresInSeconds: config.PATIENT_LINK_TTL_SECONDS,
    });
  });

  // ---- staff: queues ----------------------------------------------------
  app.get('/queues', ...staff, async (request, response) => {
    const efectorId = efectorIdFrom(request, 'query');
    const serviceId = request.query.serviceId;
    if (typeof serviceId !== 'string' || !serviceId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'serviceId is required');
    }
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    response.json({ queue: await queue.getQueue(request.staff!.tenantId, efectorId, serviceId) });
  });

  app.post('/queues/call-next', ...staff, idempotency(db), async (request, response) => {
    const efectorId = efectorIdFrom(request);
    const serviceId = request.body?.serviceId;
    if (typeof serviceId !== 'string' || !serviceId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'serviceId is required');
    }
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, 'ticket:call');
    const ticket = await queue.callNext(
      request.staff!.tenantId,
      {
        efectorId,
        serviceId,
        resourceId: request.body?.resourceId,
        destinationLabel: request.body?.destinationLabel,
      },
      { id: request.staff!.sub, role: request.staff!.role },
    );
    response.json({ ticket });
  });

  app.post('/queues/:ticketId/actions', ...staff, idempotency(db), async (request, response) => {
    const input = parse(ticketActionSchema, request.body);
    assertEfectorAccess(request.staff!, input.efectorId);
    ensurePermission(request.staff!.role, ACTION_PERMISSION[input.action] ?? 'queue:read');
    const ticket = await queue.act(request.staff!.tenantId, param(request, 'ticketId'), input, {
      id: request.staff!.sub,
      role: request.staff!.role,
    });
    response.json({ ticket });
  });

  app.post('/queues/:ticketId/retriage', ...staff, idempotency(db), async (request, response) => {
    const input = parse(retriageSchema, request.body);
    assertEfectorAccess(request.staff!, input.efectorId);
    ensurePermission(request.staff!.role, 'ticket:triage');
    const ticket = await queue.retriage(
      request.staff!.tenantId,
      input.efectorId,
      param(request, 'ticketId'),
      input.priority,
      { id: request.staff!.sub, role: request.staff!.role },
    );
    response.json({ ticket });
  });

  app.get('/queues/stream', async (request, response) => {
    const token = typeof request.query.token === 'string' ? request.query.token : null;
    const claims = token ? effectiveStaffClaims(verifyToken(token, config.AUTH_SECRET)) : null;
    if (!claims) {
      response.status(401).json({ error: 'unauthorized' });
      return;
    }
    const efectorId = typeof request.query.efectorId === 'string' ? request.query.efectorId : null;
    const serviceId = typeof request.query.serviceId === 'string' ? request.query.serviceId : null;
    if (!efectorId) {
      response.status(400).json({ error: 'efectorId is required' });
      return;
    }
    assertEfectorAccess(claims, efectorId);

    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    response.write('retry: 3000\n\n');
    response.write(`event: ready\ndata: ${JSON.stringify({ efectorId, serviceId })}\n\n`);

    const unsubscribe = hub.subscribe({
      tenantId: claims.tenantId,
      efectorId,
      serviceId,
      response,
    });
    const heartbeat = setInterval(() => response.write(': ping\n\n'), 20_000);
    request.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // ---- staff: metrics ---------------------------------------------------
  app.get('/metrics', ...staff, async (request, response) => {
    const input = parse(metricsQuerySchema, request.query);
    assertEfectorAccess(request.staff!, input.efectorId);
    ensurePermission(request.staff!.role, 'queue:read');
    response.json({
      metrics: await queue.metrics(
        request.staff!.tenantId,
        input.efectorId,
        input.serviceId,
        new Date(input.from),
        new Date(input.to),
      ),
    });
  });

  // ---- staff: connector admin ------------------------------------------
  app.get('/connectors/:efectorId', ...staff, async (request, response) => {
    const efectorId = param(request, 'efectorId');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, '*');
    response.json({ connector: await connectors.get(request.staff!.tenantId, efectorId) });
  });

  app.put('/connectors/:efectorId', ...staff, async (request, response) => {
    const efectorId = param(request, 'efectorId');
    assertEfectorAccess(request.staff!, efectorId);
    ensurePermission(request.staff!.role, '*');
    const input = parse(connectorConfigSchema, { ...request.body, efectorId });
    response.json({
      connector: await connectors.upsert(request.staff!.tenantId, efectorId, input),
    });
  });

  app.post('/admin/retention/run', ...staff, async (request, response) => {
    ensurePermission(request.staff!.role, '*');
    const result = await purgeExpired(db, config.DATA_RETENTION_DAYS);
    response.json({ retention: result });
  });

  app.get('/admin/retention/runs', ...staff, async (request, response) => {
    ensurePermission(request.staff!.role, '*');
    response.json({ runs: await lastRetentionRuns(db) });
  });

  // ---- public: screen ---------------------------------------------------
  app.get('/screens/:efectorId/:serviceId', async (request, response) => {
    response.json({
      screen: await queue.getScreen(param(request, 'efectorId'), param(request, 'serviceId')),
    });
  });

  // ---- public: patient --------------------------------------------------
  const patientClaimsFrom = (token: string) => {
    const claims = effectivePatientClaims(verifyToken(token, config.AUTH_SECRET));
    if (!claims) throw new AppError(403, 'INVALID_LINK', 'link is invalid or expired');
    return claims;
  };

  app.get('/p/:token', async (request, response) => {
    const claims = patientClaimsFrom(param(request, 'token'));
    response.json(await queue.getPatientTicket(claims.ticketId, claims.tenantId));
  });

  app.post('/p/:token/on-my-way', async (request, response) => {
    const claims = patientClaimsFrom(param(request, 'token'));
    const input = parse(onMyWaySchema, request.body ?? {});
    const ticket = await queue.onMyWay(claims.ticketId, claims.tenantId, input.graceSeconds);
    response.json({
      ticket,
      aheadCount: null,
      message: 'Listo. Le avisamos al efector que estás en camino.',
    });
  });

  // ---- internal: connector process -------------------------------------
  const internalAuth = (request: Request): void => {
    const token = request.header('x-internal-token');
    if (token !== config.AUTH_SECRET) {
      throw new AppError(401, 'UNAUTHORIZED', 'invalid internal token');
    }
  };

  app.get('/internal/connectors', async (request, response) => {
    internalAuth(request);
    response.json({ connectors: await connectors.listForConnector() });
  });

  app.post('/internal/roster', async (request, response) => {
    internalAuth(request);
    const efectorId = typeof request.body?.efectorId === 'string' ? request.body.efectorId : '';
    const tenantId = typeof request.body?.tenantId === 'string' ? request.body.tenantId : '';
    if (!efectorId || !tenantId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'efectorId and tenantId are required');
    }
    const roster = parse(externalRosterSchema, request.body?.roster) as ExternalRosterPayload;
    const result = await queue.ingestRoster(tenantId, efectorId, roster, roster.tier);
    response.json({ result });
  });

  app.post('/internal/connector-status', async (request, response) => {
    internalAuth(request);
    const { tenantId, efectorId, status, error } = request.body ?? {};
    if (typeof tenantId !== 'string' || typeof efectorId !== 'string') {
      throw new AppError(400, 'VALIDATION_ERROR', 'tenantId and efectorId are required');
    }
    if (status !== 'ok' && status !== 'error') {
      throw new AppError(400, 'VALIDATION_ERROR', 'status must be ok or error');
    }
    await connectors.recordStatus(tenantId, efectorId, status, error ?? null);
    response.json({ ok: true });
  });

  // ---- errors -----------------------------------------------------------
  app.use((_request, response) => {
    response.status(404).json({ error: 'not_found' });
  });

  app.use((error: unknown, request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      response.status(error.status).json({ error: error.code, message: error.message });
      return;
    }
    if (error instanceof EfectorAccessError) {
      response.status(403).json({ error: 'FORBIDDEN', message: error.message });
      return;
    }
    logger.error('unhandled_error', {
      path: request.path,
      error: error instanceof Error ? error.message : String(error),
    });
    response.status(500).json({ error: 'INTERNAL_ERROR' });
  });

  return app;
}

function ensurePermission(role: Parameters<typeof hasPermission>[0], permission: string): void {
  if (!hasPermission(role, permission)) throw forbidden(`missing permission ${permission}`);
}
