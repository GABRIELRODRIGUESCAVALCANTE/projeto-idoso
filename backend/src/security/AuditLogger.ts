import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { safeLogger, type SafeLogger } from '../utils/safeLogger.js';

export type AuditOutcome = 'allowed' | 'denied' | 'blocked' | 'error';

export interface AuditEventInput {
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  category?: string | null;
  outcome: AuditOutcome;
  reasonCode?: string | null;
  ipAddress?: string | null;
}

export interface AuditEventRecord {
  id: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  category: string | null;
  outcome: AuditOutcome;
  reasonCode: string | null;
  ipHash: string | null;
  createdAt: string;
}

export interface AuditSummary {
  totalEvents: number;
  byOutcome: Record<AuditOutcome, number>;
  byAction: Record<string, number>;
  recentEvents: AuditEventRecord[];
}

export interface AuditRepository {
  insert(event: Omit<AuditEventRecord, 'id' | 'createdAt'>): Promise<AuditEventRecord>;
  getSummary(limit?: number): Promise<AuditSummary>;
  listRecent(limit?: number): Promise<AuditEventRecord[]>;
  anonymizeActor(userId: string): Promise<void>;
}

function hashIp(ip?: string | null): string | null {
  if (!ip) return null;
  return crypto.createHash('sha256').update(ip.trim()).digest('hex').slice(0, 16);
}

export class InMemoryAuditRepository implements AuditRepository {
  private readonly events: AuditEventRecord[] = [];

  async insert(event: Omit<AuditEventRecord, 'id' | 'createdAt'>): Promise<AuditEventRecord> {
    const record: AuditEventRecord = {
      id: crypto.randomUUID(),
      ...event,
      createdAt: new Date().toISOString()
    };
    this.events.push(record);
    if (this.events.length > 5000) {
      this.events.shift();
    }
    return { ...record };
  }

  async listRecent(limit = 50): Promise<AuditEventRecord[]> {
    return this.events
      .slice(-Math.min(200, Math.max(1, limit)))
      .reverse()
      .map((e) => ({ ...e }));
  }

  async getSummary(limit = 20): Promise<AuditSummary> {
    const byOutcome: Record<AuditOutcome, number> = {
      allowed: 0,
      denied: 0,
      blocked: 0,
      error: 0
    };
    const byAction: Record<string, number> = {};

    for (const evt of this.events) {
      byOutcome[evt.outcome] += 1;
      byAction[evt.action] = (byAction[evt.action] ?? 0) + 1;
    }

    return {
      totalEvents: this.events.length,
      byOutcome,
      byAction,
      recentEvents: await this.listRecent(limit)
    };
  }

  async anonymizeActor(userId: string): Promise<void> {
    for (const evt of this.events) {
      if (evt.actorUserId === userId) {
        evt.actorUserId = null;
      }
    }
  }
}

export class PostgresAuditRepository implements AuditRepository {
  constructor(private readonly pool: Pool) {}

  async insert(event: Omit<AuditEventRecord, 'id' | 'createdAt'>): Promise<AuditEventRecord> {
    const id = crypto.randomUUID();
    const res = await this.pool.query<{ created_at: Date }>(
      `INSERT INTO audit_logs (
         id, actor_user_id, actor_role, action, resource_type, resource_id,
         category, outcome, reason_code, ip_hash
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING created_at`,
      [
        id,
        event.actorUserId,
        event.actorRole,
        event.action,
        event.resourceType,
        event.resourceId,
        event.category,
        event.outcome,
        event.reasonCode,
        event.ipHash
      ]
    );
    return {
      id,
      ...event,
      createdAt: res.rows[0]!.created_at.toISOString()
    };
  }

  async listRecent(limit = 50): Promise<AuditEventRecord[]> {
    const safeLimit = Math.min(200, Math.max(1, limit));
    const res = await this.pool.query<{
      id: string;
      actor_user_id: string | null;
      actor_role: string | null;
      action: string;
      resource_type: string;
      resource_id: string | null;
      category: string | null;
      outcome: AuditOutcome;
      reason_code: string | null;
      ip_hash: string | null;
      created_at: Date;
    }>(
      `SELECT
         id, actor_user_id, actor_role, action, resource_type, resource_id,
         category, outcome, reason_code, ip_hash, created_at
       FROM audit_logs
       ORDER BY created_at DESC
       LIMIT $1`,
      [safeLimit]
    );

    return res.rows.map((row) => ({
      id: row.id,
      actorUserId: row.actor_user_id,
      actorRole: row.actor_role,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      category: row.category,
      outcome: row.outcome,
      reasonCode: row.reason_code,
      ipHash: row.ip_hash,
      createdAt: row.created_at.toISOString()
    }));
  }

  async getSummary(limit = 20): Promise<AuditSummary> {
    const [outcomeRes, actionRes, recentEvents] = await Promise.all([
      this.pool.query<{ outcome: AuditOutcome; count: string }>(
        'SELECT outcome, COUNT(*)::text AS count FROM audit_logs GROUP BY outcome'
      ),
      this.pool.query<{ action: string; count: string }>(
        'SELECT action, COUNT(*)::text AS count FROM audit_logs GROUP BY action'
      ),
      this.listRecent(limit)
    ]);

    const byOutcome: Record<AuditOutcome, number> = {
      allowed: 0,
      denied: 0,
      blocked: 0,
      error: 0
    };
    let totalEvents = 0;

    for (const row of outcomeRes.rows) {
      const n = Number.parseInt(row.count, 10) || 0;
      byOutcome[row.outcome] = n;
      totalEvents += n;
    }

    const byAction: Record<string, number> = {};
    for (const row of actionRes.rows) {
      byAction[row.action] = Number.parseInt(row.count, 10) || 0;
    }

    return {
      totalEvents,
      byOutcome,
      byAction,
      recentEvents
    };
  }

  async anonymizeActor(userId: string): Promise<void> {
    await this.pool.query('UPDATE audit_logs SET actor_user_id = NULL WHERE actor_user_id = $1', [
      userId
    ]);
  }
}

/**
 * Registrador de auditoria compatível com LGPD.
 * Registra apenas identificadores técnicos, horários, ações, categorias e resultados,
 * nunca gravando texto de perguntas, respostas ou dados clínicos.
 */
export class AuditLogger {
  constructor(
    private readonly repo: AuditRepository,
    private readonly logger: SafeLogger = safeLogger
  ) {}

  async record(input: AuditEventInput): Promise<AuditEventRecord> {
    const entry = await this.repo.insert({
      actorUserId: input.actorUserId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      category: input.category ?? null,
      outcome: input.outcome,
      reasonCode: input.reasonCode ?? null,
      ipHash: hashIp(input.ipAddress)
    });

    if (input.outcome === 'denied' || input.outcome === 'blocked') {
      this.logger.security(`audit.${input.action}`, {
        actorUserId: entry.actorUserId,
        actorRole: entry.actorRole,
        resourceType: entry.resourceType,
        category: entry.category,
        outcome: entry.outcome,
        reasonCode: entry.reasonCode
      });
    } else {
      this.logger.info(`audit.${input.action}`, {
        actorUserId: entry.actorUserId,
        actorRole: entry.actorRole,
        resourceType: entry.resourceType,
        category: entry.category,
        outcome: entry.outcome
      });
    }

    return entry;
  }

  async getSummary(limit = 20): Promise<AuditSummary> {
    return this.repo.getSummary(limit);
  }

  async anonymizeActor(userId: string): Promise<void> {
    await this.repo.anonymizeActor(userId);
  }
}
