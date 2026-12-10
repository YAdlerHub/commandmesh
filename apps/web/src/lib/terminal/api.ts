import {
  CreateTerminalSchema,
  ShellListSchema,
  TERMINAL_API,
  TerminalListSchema,
  TerminalSessionSchema,
  type CreateTerminal,
  type ShellList,
  type TerminalSession,
} from '@aetheros/shared';
import { api } from '../api.ts';

export const terminalApi = {
  shells: (signal?: AbortSignal): Promise<ShellList> =>
    api(TERMINAL_API.shells, { schema: ShellListSchema, ...(signal ? { signal } : {}) }),
  list: (signal?: AbortSignal): Promise<TerminalSession[]> =>
    api(TERMINAL_API.sessions, { schema: TerminalListSchema, ...(signal ? { signal } : {}) }),
  get: (id: string, signal?: AbortSignal): Promise<TerminalSession> =>
    api(`${TERMINAL_API.sessions}/${id}`, {
      schema: TerminalSessionSchema,
      ...(signal ? { signal } : {}),
    }),
  create: (body: CreateTerminal): Promise<TerminalSession> =>
    api(TERMINAL_API.sessions, {
      method: 'POST',
      body: CreateTerminalSchema.parse(body),
      schema: TerminalSessionSchema,
    }),
  kill: (id: string): Promise<TerminalSession> =>
    api(`${TERMINAL_API.sessions}/${id}/kill`, {
      method: 'POST',
      body: {},
      schema: TerminalSessionSchema,
    }),
  remove: (id: string) => api(`${TERMINAL_API.sessions}/${id}`, { method: 'DELETE' }),
};
