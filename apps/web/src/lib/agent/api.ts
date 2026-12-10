import {
  AGENT_API,
  AgentDefinitionSchema,
  AgentSessionDetailSchema,
  AgentSessionSchema,
  PermissionItemSchema,
  type AgentDefinition,
  type AgentSession,
  type AgentSessionDetail,
  type CreateAgentDefinition,
  type CreateAgentSession,
} from '@aetheros/shared';
import { z } from 'zod';
import { api } from '../api.ts';

const Agents = z.array(AgentDefinitionSchema);
const Sessions = z.array(AgentSessionSchema);

export const agentApi = {
  agents: (signal?: AbortSignal): Promise<AgentDefinition[]> =>
    api(AGENT_API.agents, { schema: Agents, ...(signal ? { signal } : {}) }),
  addAgent: (body: CreateAgentDefinition): Promise<AgentDefinition> =>
    api(AGENT_API.agents, { method: 'POST', body, schema: AgentDefinitionSchema }),
  removeAgent: (id: string) => api(`${AGENT_API.agents}/${id}`, { method: 'DELETE' }),

  sessions: (signal?: AbortSignal): Promise<AgentSession[]> =>
    api(AGENT_API.sessions, { schema: Sessions, ...(signal ? { signal } : {}) }),
  session: (id: string, signal?: AbortSignal): Promise<AgentSessionDetail> =>
    api(`${AGENT_API.sessions}/${id}`, {
      schema: AgentSessionDetailSchema,
      ...(signal ? { signal } : {}),
    }),
  create: (body: CreateAgentSession): Promise<AgentSessionDetail> =>
    api(AGENT_API.sessions, { method: 'POST', body, schema: AgentSessionDetailSchema }),
  stop: (id: string): Promise<AgentSession> =>
    api(`${AGENT_API.sessions}/${id}/stop`, {
      method: 'POST',
      body: {},
      schema: AgentSessionSchema,
    }),
  remove: (id: string) => api(`${AGENT_API.sessions}/${id}`, { method: 'DELETE' }),
  send: (id: string, promptId: string, text: string) =>
    api(`${AGENT_API.sessions}/${id}/prompts`, {
      method: 'POST',
      body: { id: promptId, text },
    }),
  cancel: (id: string) => api(`${AGENT_API.sessions}/${id}/cancel`, { method: 'POST', body: {} }),
  authenticate: (id: string, methodId: string) =>
    api(`${AGENT_API.sessions}/${id}/authenticate`, {
      method: 'POST',
      body: { methodId },
      schema: AgentSessionSchema,
    }),
  answer: (id: string, requestId: string, optionId: string) =>
    api(`${AGENT_API.sessions}/${id}/approvals/${requestId}`, {
      method: 'POST',
      body: { optionId },
      schema: PermissionItemSchema,
    }),
};
