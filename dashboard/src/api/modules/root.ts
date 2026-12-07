import { request } from "../request";

/** Liveness probe of this instance — the office identity card. */
export interface OctopHealth {
  ok: boolean;
  started_at: number;
  db: boolean;
  users_loaded: number;
  agents_running: number;
  channels: unknown[];
}

// Root API
export const rootApi = {
  readRoot: () => request<unknown>("/"),
  getVersion: () => request<{ version: string }>("/version"),
  getHealth: () => request<OctopHealth>("/health"),
};
