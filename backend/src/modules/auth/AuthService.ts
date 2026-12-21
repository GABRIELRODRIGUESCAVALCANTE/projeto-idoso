import crypto from 'node:crypto';
import {
  toPublicUser,
  type AuthRepository,
  type ConsentRecord,
  type PublicUser,
  type SessionRecord,
  type UserRole
} from './AuthRepository.js';
import { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } from './password.js';
import { safeLogger, type SafeLogger } from '../../utils/safeLogger.js';

export interface AuthenticatedContext {
  user: PublicUser;
  session: Pick<SessionRecord, 'id' | 'csrfToken' | 'expiresAt'>;
  consent: ConsentRecord | null;
}

export class AuthError extends Error {
  constructor(
    public readonly code:
      | 'INVALID_CREDENTIALS'
      | 'EMAIL_IN_USE'
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'CSRF_INVALID',
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly sessionTtlHours: number,
    private readonly logger: SafeLogger = safeLogger
  ) {}

  async registerPatient(input: {
    email: string;
    fullName: string;
    password: string;
  }): Promise<{ user: PublicUser; rawSessionToken: string; csrfToken: string; expiresAt: Date }> {
    const passwordHash = await hashPassword(input.password);
    let user;
    try {
      user = await this.repo.createUser({
        email: input.email,
        fullName: input.fullName,
        passwordHash,
        role: 'patient'
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_ALREADY_EXISTS') {
        throw new AuthError('EMAIL_IN_USE', 409, 'Este endereço de e-mail já está cadastrado.');
      }
      throw err;
    }

    const session = await this.createSessionForUser(user.id);
    this.logger.info('auth.register.success', { userId: user.id, role: user.role });

    return {
      user: toPublicUser(user),
      ...session
    };
  }

  async createUserWithRole(input: {
    email: string;
    fullName: string;
    password: string;
    role: UserRole;
  }): Promise<PublicUser> {
    const passwordHash = await hashPassword(input.password);
    const user = await this.repo.createUser({
      email: input.email,
      fullName: input.fullName,
      passwordHash,
      role: input.role
    });
    return toPublicUser(user);
  }

  async login(input: {
    email: string;
    password: string;
  }): Promise<{ user: PublicUser; rawSessionToken: string; csrfToken: string; expiresAt: Date }> {
    const user = await this.repo.findUserByEmail(input.email);
    if (!user) {
      this.logger.security('auth.login.failed', { reason: 'user_not_found' });
      throw new AuthError('INVALID_CREDENTIALS', 401, 'E-mail ou senha inválidos.');
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      this.logger.security('auth.login.failed', { userId: user.id, reason: 'bad_password' });
      throw new AuthError('INVALID_CREDENTIALS', 401, 'E-mail ou senha inválidos.');
    }

    const session = await this.createSessionForUser(user.id);
    this.logger.info('auth.login.success', { userId: user.id, role: user.role });

    return {
      user: toPublicUser(user),
      ...session
    };
  }

  async authenticateCookie(rawToken?: string): Promise<AuthenticatedContext | null> {
    if (!rawToken || rawToken.trim().length < 16) {
      return null;
    }

    const tokenHash = hashSessionToken(rawToken.trim());
    const found = await this.repo.findActiveSessionByTokenHash(tokenHash);
    if (!found) {
      return null;
    }

    const consent = await this.repo.getLatestConsent(found.user.id);
    return {
      user: toPublicUser(found.user),
      session: {
        id: found.session.id,
        csrfToken: found.session.csrfToken,
        expiresAt: found.session.expiresAt
      },
      consent
    };
  }

  verifyCsrfToken(expected: string, provided?: string): boolean {
    if (!provided || !expected) return false;
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async logout(rawToken?: string): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken.trim());
    await this.repo.revokeSessionByTokenHash(tokenHash);
    this.logger.info('auth.logout.success');
  }

  async recordConsent(input: {
    userId: string;
    termVersion: string;
    purpose: string;
    legalBasis: string;
    accepted: boolean;
  }): Promise<ConsentRecord> {
    const record = await this.repo.recordConsent(input);
    this.logger.info('lgpd.consent.recorded', {
      userId: input.userId,
      termVersion: input.termVersion,
      accepted: input.accepted
    });
    return record;
  }

  async listConsents(userId: string): Promise<ConsentRecord[]> {
    return this.repo.listConsentsByUser(userId);
  }

  async verifyUserPassword(userId: string, password: string): Promise<boolean> {
    const user = await this.repo.findUserById(userId);
    if (!user) return false;
    return verifyPassword(password, user.passwordHash);
  }

  async deleteUserAccount(userId: string): Promise<boolean> {
    const deleted = await this.repo.deleteUserById(userId);
    if (deleted) {
      this.logger.info('lgpd.account.deleted');
    }
    return deleted;
  }

  private async createSessionForUser(
    userId: string
  ): Promise<{ rawSessionToken: string; csrfToken: string; expiresAt: Date }> {
    const { rawToken, tokenHash, csrfToken } = generateSessionToken();
    const expiresAt = new Date(Date.now() + this.sessionTtlHours * 3_600_000);
    await this.repo.createSession({
      userId,
      tokenHash,
      csrfToken,
      expiresAt
    });
    return { rawSessionToken: rawToken, csrfToken, expiresAt };
  }
}
