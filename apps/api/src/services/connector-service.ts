import { and, eq } from 'drizzle-orm';
import type { ConnectorConfigInput, ConnectorState, ConnectorTier } from '@turnera/shared';
import type { Database } from '../db/client.js';
import type { AppConfig } from '../config.js';
import { connectorConfigs } from '../db/schema.js';
import { badRequest, notFound } from '../errors.js';
import { decryptSecret, encryptSecret } from '../crypto/secrets.js';
import { getEfector } from '../repositories/tickets.js';

export interface ResolvedConnectorConfig {
  efectorId: string;
  tenantId: string;
  tier: ConnectorTier;
  enabled: boolean;
  baseUrl: string | null;
  username: string | null;
  secret: string | null;
  pollIntervalSeconds: number;
}

export class ConnectorService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
  ) {}

  async get(tenantId: string, efectorId: string): Promise<ConnectorState> {
    const [row] = await this.db
      .select()
      .from(connectorConfigs)
      .where(
        and(eq(connectorConfigs.tenantId, tenantId), eq(connectorConfigs.efectorId, efectorId)),
      )
      .limit(1);
    if (!row) {
      return {
        efectorId,
        tier: 0,
        enabled: false,
        lastSyncAt: null,
        lastSyncStatus: null,
        lastError: null,
      };
    }
    return {
      efectorId,
      tier: row.tier as ConnectorTier,
      enabled: row.enabled,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastSyncStatus: (row.lastSyncStatus as ConnectorState['lastSyncStatus']) ?? null,
      lastError: row.lastError,
    };
  }

  async upsert(
    tenantId: string,
    efectorId: string,
    input: ConnectorConfigInput,
  ): Promise<ConnectorState> {
    const efector = await getEfector(this.db, { tenantId, efectorId });
    if (!efector) throw notFound('efector');
    if (input.tier > 0 && (!input.baseUrl || !input.username)) {
      throw badRequest('CONNECTOR_INCOMPLETE', 'tier 1 and 2 require baseUrl and username');
    }
    if (input.tier > 0 && !input.secret) {
      const [existing] = await this.db
        .select({ secretCiphertext: connectorConfigs.secretCiphertext })
        .from(connectorConfigs)
        .where(eq(connectorConfigs.efectorId, efectorId))
        .limit(1);
      if (!existing?.secretCiphertext) {
        throw badRequest('CONNECTOR_INCOMPLETE', 'tier 1 and 2 require a secret');
      }
    }

    const patch = {
      tenantId,
      efectorId,
      tier: input.tier,
      enabled: input.enabled,
      baseUrl: input.baseUrl ?? null,
      username: input.username ?? null,
      pollIntervalSeconds: input.pollIntervalSeconds ?? 30,
      ...(input.secret
        ? { secretCiphertext: encryptSecret(input.secret, this.config.AUTH_SECRET) }
        : {}),
      updatedAt: new Date(),
    };

    await this.db.insert(connectorConfigs).values(patch).onConflictDoUpdate({
      target: connectorConfigs.efectorId,
      set: patch,
    });
    return this.get(tenantId, efectorId);
  }

  /** Internal feed for the connector process; the only place secrets are decrypted. */
  async listForConnector(): Promise<ResolvedConnectorConfig[]> {
    const rows = await this.db
      .select()
      .from(connectorConfigs)
      .where(eq(connectorConfigs.enabled, true));
    return rows
      .filter((row) => row.tier > 0 && row.baseUrl && row.username && row.secretCiphertext)
      .map((row) => ({
        efectorId: row.efectorId,
        tenantId: row.tenantId,
        tier: row.tier as ConnectorTier,
        enabled: row.enabled,
        baseUrl: row.baseUrl,
        username: row.username,
        secret: row.secretCiphertext
          ? decryptSecret(row.secretCiphertext, this.config.AUTH_SECRET)
          : null,
        pollIntervalSeconds: row.pollIntervalSeconds,
      }));
  }

  async recordStatus(
    tenantId: string,
    efectorId: string,
    status: 'ok' | 'error',
    error?: string | null,
  ) {
    await this.db
      .update(connectorConfigs)
      .set({
        lastSyncAt: new Date(),
        lastSyncStatus: status,
        lastError: error ?? null,
        updatedAt: new Date(),
      })
      .where(
        and(eq(connectorConfigs.tenantId, tenantId), eq(connectorConfigs.efectorId, efectorId)),
      );
  }
}
