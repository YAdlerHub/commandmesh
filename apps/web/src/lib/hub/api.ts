import {
  HUB_API,
  MessageSchema,
  ModelListSchema,
  PriceListSchema,
  ProviderViewSchema,
  SessionSchema,
  SessionSummarySchema,
  UsageTotalsSchema,
  type CreateSession,
  type Message,
  type Price,
  type ProviderId,
  type ProviderUpdate,
  type Session,
  type UpdateSession,
} from '@aetheros/shared';
import { z } from 'zod';
import { api } from '../api.ts';

const Providers = z.array(ProviderViewSchema);
const Sessions = z.array(SessionSummarySchema);

export const hubApi = {
  providers: () => api(HUB_API.providers, { schema: Providers }),
  updateProvider: (id: ProviderId, body: ProviderUpdate) =>
    api(`${HUB_API.providers}/${id}`, { method: 'PUT', body, schema: ProviderViewSchema }),
  clearKey: (id: ProviderId) =>
    api(`${HUB_API.providers}/${id}/key`, { method: 'DELETE', schema: ProviderViewSchema }),
  models: (id: ProviderId, signal?: AbortSignal) =>
    api(`${HUB_API.providers}/${id}/models`, {
      schema: ModelListSchema,
      ...(signal ? { signal } : {}),
    }),
  prices: () => api(HUB_API.prices, { schema: PriceListSchema }),
  putPrice: (price: Price) =>
    api(HUB_API.prices, { method: 'PUT', body: price, schema: PriceListSchema }),
  deletePrice: (providerId: ProviderId, model: string) =>
    api(
      `${HUB_API.prices}?provider=${encodeURIComponent(providerId)}&model=${encodeURIComponent(model)}`,
      { method: 'DELETE', schema: PriceListSchema },
    ),
  usage: () => api(HUB_API.usage, { schema: UsageTotalsSchema }),
  sessions: () => api(HUB_API.sessions, { schema: Sessions }),
  createSession: (body: CreateSession): Promise<Session> =>
    api(HUB_API.sessions, { method: 'POST', body, schema: SessionSchema }),
  session: (id: string, signal?: AbortSignal): Promise<Session> =>
    api(`${HUB_API.sessions}/${id}`, { schema: SessionSchema, ...(signal ? { signal } : {}) }),
  updateSession: (id: string, body: UpdateSession): Promise<Session> =>
    api(`${HUB_API.sessions}/${id}`, { method: 'PATCH', body, schema: SessionSchema }),
  deleteSession: (id: string) => api(`${HUB_API.sessions}/${id}`, { method: 'DELETE' }),
  send: (sessionId: string, id: string, text: string): Promise<Message> =>
    api(`${HUB_API.sessions}/${sessionId}/messages`, {
      method: 'POST',
      body: { id, text },
      schema: MessageSchema,
    }),
  cancel: (sessionId: string) =>
    api(`${HUB_API.sessions}/${sessionId}/cancel`, { method: 'POST', body: {} }),
};
