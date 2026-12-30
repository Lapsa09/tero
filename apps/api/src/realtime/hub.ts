import type { Response } from 'express';

export interface Subscription {
  id: number;
  tenantId: string;
  efectorId: string;
  serviceId: string | null;
  response: Response;
}

export type HubEvent =
  'queue.updated' | 'ticket.updated' | 'ticket.escalated' | 'screen.updated' | 'notification.sent';

/**
 * In-process SSE fan-out. One API instance is enough for the pilot; when the
 * API scales horizontally this becomes a Postgres LISTEN/NOTIFY bridge.
 */
export class RealtimeHub {
  private subscriptions = new Map<number, Subscription>();
  private nextId = 1;

  subscribe(input: Omit<Subscription, 'id'>): () => void {
    const id = this.nextId++;
    this.subscriptions.set(id, { ...input, id });
    return () => {
      this.subscriptions.delete(id);
    };
  }

  publish(
    tenantId: string,
    efectorId: string,
    event: HubEvent,
    payload: unknown,
    serviceId?: string | null,
  ): void {
    for (const subscription of this.subscriptions.values()) {
      if (subscription.tenantId !== tenantId || subscription.efectorId !== efectorId) continue;
      if (
        serviceId !== undefined &&
        serviceId !== null &&
        subscription.serviceId !== null &&
        subscription.serviceId !== serviceId
      ) {
        continue;
      }
      subscription.response.write(`event: ${event}\n`);
      subscription.response.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  }

  get size(): number {
    return this.subscriptions.size;
  }
}
