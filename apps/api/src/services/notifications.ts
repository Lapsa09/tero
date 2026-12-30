import type {
  NotificationChannel,
  NotificationStage,
  NotificationStatus,
  TicketView,
} from '@turnera/shared';
import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { notifications } from '../db/schema.js';
import {
  buildMessage,
  buildTemplate,
  type MessageContext,
  type MessageTemplate,
} from '../core/messages.js';
import { toWhatsAppNumber } from '../core/phone.js';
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
  template: MessageTemplate;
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

export interface WhatsAppOptions {
  apiUrl: string;
  phoneNumberId: string;
  accessToken: string;
  templatePrefix: string;
  language: string;
  timeoutMs: number;
}

/**
 * Meta WhatsApp Cloud API. Patients rarely write to us first, so every message
 * goes out as a pre-approved template. "sent" means Meta accepted the message;
 * real delivery is only reported through webhooks, which are not implemented.
 */
export class WhatsAppCloudTransport implements NotificationTransport {
  readonly channel = 'whatsapp' as const;
  constructor(private readonly options: WhatsAppOptions) {}

  async send(message: OutgoingMessage): Promise<SendResult> {
    const to = message.destination ? toWhatsAppNumber(message.destination) : null;
    if (!to) return { status: 'failed', error: 'missing or ambiguous phone number' };

    const { apiUrl, phoneNumberId, accessToken, templatePrefix, language, timeoutMs } =
      this.options;
    try {
      const response = await fetch(`${apiUrl}/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: `${templatePrefix}${message.template.name}`,
            language: { code: language },
            components: [
              {
                type: 'body',
                parameters: message.template.parameters.map((text) => ({ type: 'text', text })),
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        // Keep only Meta's numeric code: the error text can echo the phone number.
        const failure = (await response.json().catch(() => null)) as {
          error?: { code?: number };
        } | null;
        const code = failure?.error?.code;
        return {
          status: 'failed',
          error: `whatsapp responded ${response.status}${code ? ` (code ${code})` : ''}`,
        };
      }
      // Already accepted: an unreadable body must not turn it into a failure.
      const accepted = (await response.json().catch(() => null)) as {
        messages?: { id?: string }[];
      } | null;
      return { status: 'sent', providerId: accepted?.messages?.[0]?.id };
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        return { status: 'failed', error: `whatsapp timed out after ${timeoutMs} ms` };
      }
      return {
        status: 'failed',
        error: error instanceof Error ? error.message : 'whatsapp failed',
      };
    }
  }
}

/** Without a transport, phone contacts fall back to the screen. */
function whatsAppTransport(config: AppConfig): NotificationTransport | undefined {
  if (config.NOTIFICATIONS_MODE === 'simulated') return new SimulatedTransport('whatsapp');
  if (!config.WHATSAPP_ENABLED) return undefined;
  if (!config.WHATSAPP_PHONE_NUMBER_ID || !config.WHATSAPP_ACCESS_TOKEN) return undefined;
  return new WhatsAppCloudTransport({
    apiUrl: config.WHATSAPP_API_URL,
    phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID,
    accessToken: config.WHATSAPP_ACCESS_TOKEN,
    templatePrefix: config.WHATSAPP_TEMPLATE_PREFIX,
    language: config.WHATSAPP_TEMPLATE_LANGUAGE,
    timeoutMs: config.WHATSAPP_TIMEOUT_MS,
  });
}

export interface NotificationServiceOptions {
  db: Database;
  hub: RealtimeHub;
  config: AppConfig;
  transports?: Partial<Record<NotificationChannel, NotificationTransport>>;
}

export class NotificationService {
  private readonly transports: Partial<Record<NotificationChannel, NotificationTransport>>;
  private readonly db: Database;
  private readonly hub: RealtimeHub;

  constructor(options: NotificationServiceOptions) {
    this.db = options.db;
    this.hub = options.hub;
    this.transports = {
      screen: new ScreenTransport(options.hub),
      web: new SimulatedTransport('web'),
      whatsapp: whatsAppTransport(options.config),
      ...options.transports,
    };
  }

  /** Channel choice honours the patient's opt-in, then falls back to the screen. */
  chooseChannel(ticket: TicketView): NotificationChannel {
    if (ticket.contactChannel === 'web' || ticket.contactChannel === 'screen') {
      return ticket.contactChannel;
    }
    // Every other phone contact uses WhatsApp, including tickets stored as 'sms'.
    const hasPhone = Boolean(ticket.companionPhone || ticket.contactPhone);
    return hasPhone && this.transports.whatsapp ? 'whatsapp' : 'screen';
  }

  destinationFor(ticket: TicketView, channel: NotificationChannel): string | null {
    if (channel === 'whatsapp') {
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
    const context: MessageContext = {
      stage,
      mode: ticket.mode,
      code: ticket.code,
      serviceName: ticket.serviceName ?? 'el efector',
      destination: extras.destination ?? ticket.resourceName ?? null,
      eta: extras.eta ?? ticket.eta,
      priority: ticket.priority,
      graceMinutes: extras.graceMinutes,
    };
    const body = buildMessage(context);
    const template = buildTemplate(context);

    const order: NotificationChannel[] = primary === 'screen' ? ['screen'] : [primary, 'screen'];

    let lastStatus: NotificationStatus = 'failed';
    let lastChannel: NotificationChannel = primary;

    for (const channel of order) {
      const transport = this.transports[channel];
      if (!transport) continue;
      lastChannel = channel;
      const destination = this.destinationFor(ticket, channel);
      const result = await this.attempt(ticket, stage, channel, destination, body, template);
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
    template: MessageTemplate,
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
      template,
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
