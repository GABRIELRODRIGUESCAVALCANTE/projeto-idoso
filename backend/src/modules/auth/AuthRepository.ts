import crypto from 'node:crypto';
import type { Pool } from 'pg';

export type UserRole = 'patient' | 'admin' | 'reviewer';

export interface UserRecord {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface ConsentRecord {
  id: string;
  userId: string;
  termVersion: string;
  purpose: string;
  legalBasis: string;
  accepted: boolean;
  recordedAt: string;
}

export interface AuthRepository {
  createUser(input: {
    email: string;
    fullName: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    csrfToken: string;
    expiresAt: Date;
  }): Promise<SessionRecord>;
  findActiveSessionByTokenHash(tokenHash: string): Promise<{
    session: SessionRecord;
    user: UserRecord;
  } | null>;
  revokeSessionByTokenHash(tokenHash: string): Promise<void>;
  recordConsent(input: {
    userId: string;
    termVersion: string;
    purpose: string;
    legalBasis: string;
    accepted: boolean;
  }): Promise<ConsentRecord>;
  getLatestConsent(userId: string): Promise<ConsentRecord | null>;
  listConsentsByUser(userId: string): Promise<ConsentRecord[]>;
  deleteUserById(userId: string): Promise<boolean>;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    createdAt: user.createdAt
  };
}

export class InMemoryAuthRepository implements AuthRepository {
  private readonly usersById = new Map<string, UserRecord>();
  private readonly usersByEmail = new Map<string, string>();
  private readonly sessionsByHash = new Map<string, SessionRecord>();
  private readonly consentsByUser = new Map<string, ConsentRecord[]>();

  async createUser(input: {
    email: string;
    fullName: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<UserRecord> {
    const normalizedEmail = input.email.trim().toLowerCase();
    if (this.usersByEmail.has(normalizedEmail)) {
      throw new Error('EMAIL_ALREADY_EXISTS');
    }

    const user: UserRecord = {
      id: crypto.randomUUID(),
      email: normalizedEmail,
      fullName: input.fullName.trim(),
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt: new Date().toISOString()
    };

    this.usersById.set(user.id, user);
    this.usersByEmail.set(normalizedEmail, user.id);
    return user;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const id = this.usersByEmail.get(email.trim().toLowerCase());
    if (!id) return null;
    return this.usersById.get(id) ?? null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    return this.usersById.get(id) ?? null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    csrfToken: string;
    expiresAt: Date;
  }): Promise<SessionRecord> {
    const session: SessionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      csrfToken: input.csrfToken,
      expiresAt: input.expiresAt.toISOString(),
      revokedAt: null,
      createdAt: new Date().toISOString()
    };

    this.sessionsByHash.set(input.tokenHash, session);
    return session;
  }

  async findActiveSessionByTokenHash(
    tokenHash: string
  ): Promise<{ session: SessionRecord; user: UserRecord } | null> {
    const session = this.sessionsByHash.get(tokenHash);
    if (!session || session.revokedAt) return null;
    if (Date.parse(session.expiresAt) <= Date.now()) return null;

    const user = this.usersById.get(session.userId);
    if (!user) return null;

    return { session, user };
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    const session = this.sessionsByHash.get(tokenHash);
    if (session) {
      session.revokedAt = new Date().toISOString();
    }
  }

  async recordConsent(input: {
    userId: string;
    termVersion: string;
    purpose: string;
    legalBasis: string;
    accepted: boolean;
  }): Promise<ConsentRecord> {
    const record: ConsentRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      termVersion: input.termVersion,
      purpose: input.purpose,
      legalBasis: input.legalBasis,
      accepted: input.accepted,
      recordedAt: new Date().toISOString()
    };

    const existing = this.consentsByUser.get(input.userId) ?? [];
    existing.push(record);
    this.consentsByUser.set(input.userId, existing);
    return record;
  }

  async getLatestConsent(userId: string): Promise<ConsentRecord | null> {
    const list = this.consentsByUser.get(userId);
    if (!list || list.length === 0) return null;
    return list[list.length - 1] ?? null;
  }

  async listConsentsByUser(userId: string): Promise<ConsentRecord[]> {
    return (this.consentsByUser.get(userId) ?? []).map((c) => ({ ...c }));
  }

  async deleteUserById(userId: string): Promise<boolean> {
    const existing = this.usersById.get(userId);
    if (!existing) return false;
    this.usersById.delete(userId);
    this.usersByEmail.delete(existing.email);
    this.consentsByUser.delete(userId);
    for (const [hash, session] of this.sessionsByHash.entries()) {
      if (session.userId === userId) {
        this.sessionsByHash.delete(hash);
      }
    }
    return true;
  }
}

export class PostgresAuthRepository implements AuthRepository {
  constructor(private readonly pool: Pool) {}

  async createUser(input: {
    email: string;
    fullName: string;
    passwordHash: string;
    role: UserRole;
  }): Promise<UserRecord> {
    const id = crypto.randomUUID();
    const normalizedEmail = input.email.trim().toLowerCase();
    try {
      const res = await this.pool.query<{
        id: string;
        email: string;
        full_name: string;
        password_hash: string;
        role: UserRole;
        created_at: Date;
      }>(
        `INSERT INTO users (id, email, full_name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, full_name, password_hash, role, created_at`,
        [id, normalizedEmail, input.fullName.trim(), input.passwordHash, input.role]
      );
      const row = res.rows[0]!;
      return {
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        passwordHash: row.password_hash,
        role: row.role,
        createdAt: row.created_at.toISOString()
      };
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new Error('EMAIL_ALREADY_EXISTS');
      }
      throw err;
    }
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      role: UserRole;
      created_at: Date;
    }>(
      `SELECT id, email, full_name, password_hash, role, created_at
       FROM users
       WHERE email = $1`,
      [email.trim().toLowerCase()]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: row.created_at.toISOString()
    };
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      role: UserRole;
      created_at: Date;
    }>(
      `SELECT id, email, full_name, password_hash, role, created_at
       FROM users
       WHERE id = $1`,
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: row.created_at.toISOString()
    };
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    csrfToken: string;
    expiresAt: Date;
  }): Promise<SessionRecord> {
    const id = crypto.randomUUID();
    const res = await this.pool.query<{
      id: string;
      user_id: string;
      token_hash: string;
      csrf_token: string;
      expires_at: Date;
      revoked_at: Date | null;
      created_at: Date;
    }>(
      `INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, token_hash, csrf_token, expires_at, revoked_at, created_at`,
      [id, input.userId, input.tokenHash, input.csrfToken, input.expiresAt]
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      userId: row.user_id,
      tokenHash: row.token_hash,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at.toISOString(),
      revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
      createdAt: row.created_at.toISOString()
    };
  }

  async findActiveSessionByTokenHash(
    tokenHash: string
  ): Promise<{ session: SessionRecord; user: UserRecord } | null> {
    const res = await this.pool.query<{
      session_id: string;
      user_id: string;
      token_hash: string;
      csrf_token: string;
      expires_at: Date;
      revoked_at: Date | null;
      session_created_at: Date;
      email: string;
      full_name: string;
      password_hash: string;
      role: UserRole;
      user_created_at: Date;
    }>(
      `SELECT
         s.id AS session_id,
         s.user_id,
         s.token_hash,
         s.csrf_token,
         s.expires_at,
         s.revoked_at,
         s.created_at AS session_created_at,
         u.email,
         u.full_name,
         u.password_hash,
         u.role,
         u.created_at AS user_created_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()`,
      [tokenHash]
    );

    const row = res.rows[0];
    if (!row) return null;

    return {
      session: {
        id: row.session_id,
        userId: row.user_id,
        tokenHash: row.token_hash,
        csrfToken: row.csrf_token,
        expiresAt: row.expires_at.toISOString(),
        revokedAt: null,
        createdAt: row.session_created_at.toISOString()
      },
      user: {
        id: row.user_id,
        email: row.email,
        fullName: row.full_name,
        passwordHash: row.password_hash,
        role: row.role,
        createdAt: row.user_created_at.toISOString()
      }
    };
  }

  async revokeSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.pool.query(
      'UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL',
      [tokenHash]
    );
  }

  async recordConsent(input: {
    userId: string;
    termVersion: string;
    purpose: string;
    legalBasis: string;
    accepted: boolean;
  }): Promise<ConsentRecord> {
    const id = crypto.randomUUID();
    const res = await this.pool.query<{
      id: string;
      user_id: string;
      term_version: string;
      purpose: string;
      legal_basis: string;
      accepted: boolean;
      recorded_at: Date;
    }>(
      `INSERT INTO user_consents (id, user_id, term_version, purpose, legal_basis, accepted)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, user_id, term_version, purpose, legal_basis, accepted, recorded_at`,
      [id, input.userId, input.termVersion, input.purpose, input.legalBasis, input.accepted]
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      userId: row.user_id,
      termVersion: row.term_version,
      purpose: row.purpose,
      legalBasis: row.legal_basis,
      accepted: row.accepted,
      recordedAt: row.recorded_at.toISOString()
    };
  }

  async getLatestConsent(userId: string): Promise<ConsentRecord | null> {
    const res = await this.pool.query<{
      id: string;
      user_id: string;
      term_version: string;
      purpose: string;
      legal_basis: string;
      accepted: boolean;
      recorded_at: Date;
    }>(
      `SELECT id, user_id, term_version, purpose, legal_basis, accepted, recorded_at
       FROM user_consents
       WHERE user_id = $1
       ORDER BY recorded_at DESC
       LIMIT 1`,
      [userId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      termVersion: row.term_version,
      purpose: row.purpose,
      legalBasis: row.legal_basis,
      accepted: row.accepted,
      recordedAt: row.recorded_at.toISOString()
    };
  }

  async listConsentsByUser(userId: string): Promise<ConsentRecord[]> {
    const res = await this.pool.query<{
      id: string;
      user_id: string;
      term_version: string;
      purpose: string;
      legal_basis: string;
      accepted: boolean;
      recorded_at: Date;
    }>(
      `SELECT id, user_id, term_version, purpose, legal_basis, accepted, recorded_at
       FROM user_consents
       WHERE user_id = $1
       ORDER BY recorded_at ASC`,
      [userId]
    );
    return res.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      termVersion: row.term_version,
      purpose: row.purpose,
      legalBasis: row.legal_basis,
      accepted: row.accepted,
      recordedAt: row.recorded_at.toISOString()
    }));
  }

  async deleteUserById(userId: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM users WHERE id = $1', [userId]);
    return (res.rowCount ?? 0) > 0;
  }
}
