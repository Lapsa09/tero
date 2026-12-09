import type {
  NotificationChannel,
  NotificationStage,
  NotificationStatus,
  TicketView,
} from '@turnera/shared';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { notifications } from '../db/schema.js';
import { buildMessage } from '../core/messages.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { AppConfig } from '../config.js';

export interface OutgoingMessage {
  tenantId: string;
  efectorId: string;
  ticketId: string;
  stage: NotificationStage;
  channel: NotificationChannel;
  destination: string | null;
  body: string;
}

export interface SendResult {
  status: NotificationStatus;
  providerId?: string;
  error?: string;
}

export interface NotificationTransport {
  readonly channel: NotificationChannel;
  send(message: OutgoingMessage): Promise<SendResult>;
}

/** Dev/pilot transport: records the message instead of spending money. */
export class SimulatedTransport implements NotificationTransport {
  constructor(readonly channel: NotificationChannel) {}
  async send(message: OutgoingMessage): Promise<SendResult> {
    return { status: 'simulated', providerId: `sim-${message.ticketId}-${Date.now()}` };
  }
}

export class ScreenTransport implements NotificationTransport {
  readonly channel = 'screen' as const;
  constructor(private readonly hub: RealtimeHub) {}
  async send(message: OutgoingMessage): Promise<SendResult> {
    this.hub.publish(message.tenantId, message.efectorId, 'notification.sent', {
      ticketId: message.ticketId,
      stage: message.stage,
      body: message.body,
    });
    return { status: 'sent', providerId: 'screen' };
  }
}

/** Minimal HTTP SMS gateway: POST { to, text } with a bearer token. */
export class HttpSmsTransport implements NotificationTransport {
  readonly channel = 'sms' as const;
  constructor(
    private readonly url: string,
    private readonly token?: string,
  ) {}
  async send(message: OutgoingMessage): Promise<SendResult> {
    if (!message.destination) return { status: 'failed', error: 'missing phone number' };
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
        body: JSON.stringify({ to: message.destination, text: message.body }),
      });
      if (!response.ok) {
        return { status: 'failed', error: `sms gateway responded ${response.status}` };
      }
      return { status: 'sent', providerId: `sms-${Date.now()}` };
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : 'sms failed' };
    }
  }
}

export interface NotificationServiceOptions {
  db: Database;
  hub: RealtimeHub;
  config: AppConfig;
  transports?: Partial<Record<NotificationChannel, NotificationTransport>>;
}

export class NotificationService {
  private readonly transports: Partial<Record<NotificationChannel, NotificationTransport>>;
  private readonly config: AppConfig;
  private readonly db: Database;
  private readonly hub: RealtimeHub;

  constructor(options: NotificationServiceOptions) {
    this.db = options.db;
    this.config = options.config;
    this.hub = options.hub;
    this.transports = {
      screen: new ScreenTransport(options.hub),
      web: new SimulatedTransport('web'),
      sms:
        options.config.SMS_PROVIDER === 'http' && options.config.SMS_HTTP_URL
          ? new HttpSmsTransport(options.config.SMS_HTTP_URL, options.config.SMS_HTTP_TOKEN)
          : new SimulatedTransport('sms'),
      ...(options.config.WHATSAPP_ENABLED ? { whatsapp: new SimulatedTransport('whatsapp') } : {}),
      ...options.transports,
    };
  }

  /** Channel choice honours the patient's opt-in, then falls back to the screen. */
  chooseChannel(ticket: TicketView): NotificationChannel {
    const preferred = ticket.contactChannel;
    if (preferred === 'whatsapp' && this.transports.whatsapp) return 'whatsapp';
    if (preferred === 'sms' && (ticket.companionPhone || ticket.contactPhone)) return 'sms';
    if (preferred === 'web') return 'web';
    if (ticket.contactPhone || ticket.companionPhone) {
      return this.config.SMS_PROVIDER === 'http' ? 'sms' : 'sms';
    }
    return 'screen';
  }

  destinationFor(ticket: TicketView, channel: NotificationChannel): string | null {
    if (channel === 'sms' || channel === 'whatsapp') {
      return ticket.companionPhone ?? ticket.contactPhone ?? null;
    }
    return ticket.id;
  }

  async notifyStage(
    ticket: TicketView,
    stage: NotificationStage,
    extras: {
      destination?: string | null;
      eta?: TicketView['eta'];
      graceMinutes?: number;
      channel?: NotificationChannel;
    } = {},
  ): Promise<{ channel: NotificationChannel; status: NotificationStatus }> {
    const primary = extras.channel ?? this.chooseChannel(ticket);
    const body = buildMessage({
      stage,
      mode: ticket.mode,
      code: ticket.code,
      serviceName: ticket.serviceName ?? 'el efector',
      destination: extras.destination ?? ticket.resourceName ?? null,
      eta: extras.eta ?? ticket.eta,
      priority: ticket.priority,
      graceMinutes: extras.graceMinutes,
    });

    const order: NotificationChannel[] = primary === 'screen' ? ['screen'] : [primary, 'screen'];

    let lastStatus: NotificationStatus = 'failed';
    let lastChannel: NotificationChannel = primary;

    for (const channel of order) {
      const transport = this.transports[channel];
      if (!transport) continue;
      lastChannel = channel;
      const destination = this.destinationFor(ticket, channel);
      const result = await this.attempt(ticket, stage, channel, destination, body);
      lastStatus = result;
      if (result === 'sent' || result === 'simulated') {
        return { channel, status: result };
      }
    }
    return { channel: lastChannel, status: lastStatus };
  }

  private async attempt(
    ticket: TicketView,
    stage: NotificationStage,
    channel: NotificationChannel,
    destination: string | null,
    body: string,
  ): Promise<NotificationStatus> {
    const transport = this.transports[channel];
    if (!transport) return 'failed';

    const [row] = await this.db
      .insert(notifications)
      .values({
        tenantId: ticket.tenantId,
        efectorId: ticket.efectorId,
        ticketId: ticket.id,
        stage,
        channel,
        status: 'pending',
        destination,
        message: body,
        attempts: 1,
      })
      .returning();
    if (!row) return 'failed';

    const result = await transport.send({
      tenantId: ticket.tenantId,
      efectorId: ticket.efectorId,
      ticketId: ticket.id,
      stage,
      channel,
      destination,
      body,
    });

    await this.db
      .update(notifications)
      .set({
        status: result.status,
        lastError: result.error ?? null,
        providerId: result.providerId ?? null,
        sentAt: result.status === 'failed' ? null : new Date(),
      })
      .where(
        and(
          eq(notifications.tenantId, ticket.tenantId),
          eq(notifications.ticketId, ticket.id),
          eq(notifications.id, row.id),
        ),
      );

    if (result.status !== 'failed') {
      this.hub.publish(ticket.tenantId, ticket.efectorId, 'notification.sent', {
        ticketId: ticket.id,
        stage,
        channel,
      });
    }
    return result.status;
  }

  async listForTicket(tenantId: string, ticketId: string) {
    return this.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.tenantId, tenantId), eq(notifications.ticketId, ticketId)))
      .orderBy(notifications.createdAt);
  }
}
