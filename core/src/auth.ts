import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  SESSION_COOKIE,
  parseBearer,
  safeEqual,
  sessionCookieValue,
  type HostPolicy,
} from './security.js';

export interface Auth {
  /** True when the request carries the owner token (bearer) or a valid owner session cookie. */
  isOwner: (request: FastifyRequest) => boolean;
  /** preHandler: 401 unless owner; cookie-authenticated mutations must also be same-origin. */
  requireOwner: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  sessionCookie: () => string;
  checkToken: (candidate: string) => boolean;
}

export function createAuth(ownerToken: string, policy: HostPolicy): Auth {
  const cookieValue = sessionCookieValue(ownerToken);

  const viaBearer = (request: FastifyRequest): boolean => {
    const bearer = parseBearer(request.headers.authorization);
    return bearer !== undefined && safeEqual(bearer, ownerToken);
  };
  const viaCookie = (request: FastifyRequest): boolean => {
    const cookie = request.cookies[SESSION_COOKIE];
    return cookie !== undefined && safeEqual(cookie, cookieValue);
  };

  return {
    isOwner: (request) => viaBearer(request) || viaCookie(request),
    sessionCookie: () => cookieValue,
    checkToken: (candidate) => safeEqual(candidate, ownerToken),
    requireOwner: async (request, reply) => {
      if (viaBearer(request)) return;
      if (!viaCookie(request)) {
        return reply
          .code(401)
          .send({ error: 'unauthorized', message: 'Owner authentication required.' });
      }
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
      if (mutating && !policy.isSameAllowedOrigin(request.headers.origin, request.headers.host)) {
        return reply
          .code(403)
          .send({ error: 'bad_origin', message: 'Cross-origin request refused.' });
      }
    },
  };
}
