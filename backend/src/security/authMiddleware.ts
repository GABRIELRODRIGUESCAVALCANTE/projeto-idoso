import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '../modules/auth/AuthRepository.js';
import { AuthError, AuthService, type AuthenticatedContext } from '../modules/auth/AuthService.js';
import type { AuditLogger } from './AuditLogger.js';

declare module 'fastify' {
  interface FastifyRequest {
    authContext?: AuthenticatedContext;
  }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface AuthGuardOptions {
  authService: AuthService;
  cookieName: string;
  enforceCsrf?: boolean;
  auditLogger?: AuditLogger;
}

export function createAuthMiddleware(options: AuthGuardOptions) {
  const enforceCsrf = options.enforceCsrf ?? true;

  const requireAuth = async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const rawCookie = request.cookies?.[options.cookieName];
    const authContext = await options.authService.authenticateCookie(rawCookie);

    if (!authContext) {
      await options.auditLogger?.record({
        action: 'auth.session.rejected',
        resourceType: 'http_route',
        resourceId: request.routeOptions?.url ?? request.url,
        outcome: 'denied',
        reasonCode: 'unauthorized',
        ipAddress: request.ip
      });
      throw new AuthError(
        'UNAUTHORIZED',
        401,
        'Sessão inválida ou expirada. Faça login para continuar.'
      );
    }

    if (enforceCsrf && MUTATING_METHODS.has(request.method.toUpperCase())) {
      const providedCsrf = request.headers['x-csrf-token'];
      const csrfValue = Array.isArray(providedCsrf) ? providedCsrf[0] : providedCsrf;
      if (!options.authService.verifyCsrfToken(authContext.session.csrfToken, csrfValue)) {
        await options.auditLogger?.record({
          actorUserId: authContext.user.id,
          actorRole: authContext.user.role,
          action: 'auth.csrf.rejected',
          resourceType: 'http_route',
          resourceId: request.routeOptions?.url ?? request.url,
          outcome: 'denied',
          reasonCode: 'csrf_invalid',
          ipAddress: request.ip
        });
        throw new AuthError(
          'CSRF_INVALID',
          403,
          'Token de proteção CSRF ausente ou inválido. Atualize a página e tente novamente.'
        );
      }
    }

    request.authContext = authContext;
  };

  const requireRoles =
    (...allowedRoles: UserRole[]) =>
    async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      if (!request.authContext) {
        await requireAuth(request, reply);
      }
      const userRole = request.authContext?.user.role;
      if (!userRole || !allowedRoles.includes(userRole)) {
        await options.auditLogger?.record({
          actorUserId: request.authContext?.user.id ?? null,
          actorRole: userRole ?? null,
          action: 'auth.rbac.denied',
          resourceType: 'admin_route',
          resourceId: request.routeOptions?.url ?? request.url,
          outcome: 'denied',
          reasonCode: 'insufficient_role',
          ipAddress: request.ip
        });
        throw new AuthError(
          'FORBIDDEN',
          403,
          'Você não tem permissão para acessar este recurso administrativo.'
        );
      }
    };

  return { requireAuth, requireRoles };
}
