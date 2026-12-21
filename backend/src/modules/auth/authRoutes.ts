import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { EnvConfig } from '../../config/env.js';
import type { AuthService } from './AuthService.js';

const registerBodySchema = z.object({
  email: z.string().email('Informe um e-mail válido.').max(160),
  fullName: z.string().min(2, 'Informe seu nome completo.').max(120),
  password: z
    .string()
    .min(8, 'A senha deve ter no mínimo 8 caracteres.')
    .max(128, 'A senha excede o limite permitido.')
});

const loginBodySchema = z.object({
  email: z.string().email('Informe um e-mail válido.').max(160),
  password: z.string().min(1, 'Informe sua senha.').max(128)
});

const consentBodySchema = z.object({
  termVersion: z.string().min(1).max(40).default('1.0.0'),
  purpose: z
    .string()
    .min(5)
    .max(300)
    .default('Uso educativo do Assistente Virtual de Saúde e histórico conversacional'),
  legalBasis: z
    .string()
    .min(5)
    .max(160)
    .default('LGPD Art. 7º, I e Art. 11, I — Consentimento específico do titular'),
  accepted: z.boolean()
});

export interface AuthRoutesDeps {
  authService: AuthService;
  env: EnvConfig;
  requireAuth: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>;
}

export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();
  const isProd = deps.env.NODE_ENV === 'production';

  const setSessionCookie = (reply: import('fastify').FastifyReply, rawToken: string, expiresAt: Date) => {
    reply.setCookie(deps.env.SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt
    });
  };

  typedApp.post(
    '/api/auth/register',
    {
      schema: {
        tags: ['Autenticação'],
        summary: 'Cadastro de paciente com emissão de sessão em cookie HttpOnly',
        body: registerBodySchema
      }
    },
    async (request, reply) => {
      const result = await deps.authService.registerPatient(request.body);
      setSessionCookie(reply, result.rawSessionToken, result.expiresAt);
      return reply.status(201).send({
        success: true,
        user: result.user,
        csrfToken: result.csrfToken
      });
    }
  );

  typedApp.post(
    '/api/auth/login',
    {
      schema: {
        tags: ['Autenticação'],
        summary: 'Autenticação de usuário com sessão segura em cookie HttpOnly',
        body: loginBodySchema
      }
    },
    async (request, reply) => {
      const result = await deps.authService.login(request.body);
      setSessionCookie(reply, result.rawSessionToken, result.expiresAt);
      return reply.status(200).send({
        success: true,
        user: result.user,
        csrfToken: result.csrfToken
      });
    }
  );

  typedApp.post(
    '/api/auth/logout',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Autenticação'],
        summary: 'Encerra a sessão autenticada e remove o cookie HttpOnly'
      }
    },
    async (request, reply) => {
      const rawCookie = request.cookies?.[deps.env.SESSION_COOKIE_NAME];
      await deps.authService.logout(rawCookie);
      reply.clearCookie(deps.env.SESSION_COOKIE_NAME, {
        httpOnly: true,
        secure: isProd,
        sameSite: 'lax',
        path: '/'
      });
      return reply.status(200).send({ success: true });
    }
  );

  typedApp.get(
    '/api/auth/me',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['Autenticação'],
        summary: 'Retorna perfil autenticado, token CSRF e estado do consentimento LGPD'
      }
    },
    async (request) => {
      const ctx = request.authContext!;
      return {
        success: true,
        user: ctx.user,
        csrfToken: ctx.session.csrfToken,
        consent: ctx.consent
      };
    }
  );

  typedApp.post(
    '/api/auth/consent',
    {
      preHandler: [deps.requireAuth],
      schema: {
        tags: ['LGPD & Privacidade'],
        summary: 'Registra consentimento, finalidade e base legal do tratamento de dados',
        body: consentBodySchema
      }
    },
    async (request, reply) => {
      const ctx = request.authContext!;
      const consent = await deps.authService.recordConsent({
        userId: ctx.user.id,
        ...request.body
      });
      return reply.status(201).send({
        success: true,
        consent
      });
    }
  );
}
