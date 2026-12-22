import { demoRequest } from '../demo/demoBackend'
import type {
  HealthInfo,
  HistoryPoint,
  MonitoredProject,
  MonitorSnapshot,
  MonitorUser,
  RemoteCountrySummaryItem,
  RemoteIpSummaryItem,
  RemoteSecurityLogsResponse,
  RemoteSecurityStatus,
  RemoteSecurityTarget,
  AlertsStatus,
  AlertRulesConfig,
  DatabasesStatusResponse,
  IpActivity,
  IpBlockItem,
  TlsCertStatus,
  WhatsappAlertConfig,
  WhatsappGroup,
  WhatsappStatus,
} from '../types/monitor'

/** Panel sin servidor, con datos inventados. En una compilación normal Vite elimina ese código. */
export const IS_DEMO = import.meta.env.VITE_DEMO_MODE === 'true'

const TOKEN_STORAGE_KEY = 'vps_monitor_token'

export function getMonitorToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY)
}

export function setMonitorToken(token: string) {
  localStorage.setItem(TOKEN_STORAGE_KEY, token)
}

export function clearMonitorToken() {
  localStorage.removeItem(TOKEN_STORAGE_KEY)
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  if (IS_DEMO) return demoRequest<T>(url, options)

  const token = getMonitorToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const res = await fetch(url, { ...options, headers })
  const data = await res.json().catch(() => ({}))

  if (!res.ok) {
    if (res.status === 401 && !url.includes('/api/auth/login')) {
      clearMonitorToken()
    }
    throw new Error(data?.message || `Error HTTP ${res.status}`)
  }

  return data as T
}

export const monitorApi = {
  getHealth: () => apiFetch<HealthInfo>('/api/health'),

  login: async (username: string, password: string, otp?: string) => {
    const data = await apiFetch<{ accessToken: string; user: MonitorUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, ...(otp ? { otp } : {}) }),
    })
    setMonitorToken(data.accessToken)
    return data
  },

  me: () => apiFetch<MonitorUser>('/api/auth/me'),

  getSnapshot: () => apiFetch<MonitorSnapshot>('/api/metrics/snapshot'),

  getHistory: (minutes = 15) =>
    apiFetch<{ minutes: number; points: HistoryPoint[] }>(`/api/metrics/history?minutes=${minutes}`),

  getProjects: () => apiFetch<{ projects: MonitoredProject[] }>('/api/projects'),

  getRemoteSecurityStatus: (target: RemoteSecurityTarget) =>
    apiFetch<RemoteSecurityStatus>(`/api/remote/${target}/security/status`),

  getRemoteSecurityLogs: (
    params: Record<string, string | number | boolean | undefined>,
    target: RemoteSecurityTarget,
  ) => {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        qs.set(k, String(v))
      }
    }
    const query = qs.toString()
    return apiFetch<RemoteSecurityLogsResponse>(
      `/api/remote/${target}/security/logs${query ? `?${query}` : ''}`,
    )
  },

  getRemoteIpSummary: (
    onlyPublic: boolean,
    target: RemoteSecurityTarget,
  ) =>
    apiFetch<{ data: RemoteIpSummaryItem[] }>(
      `/api/remote/${target}/security/ips?onlyPublic=${onlyPublic}`,
    ),

  getRemoteCountrySummary: (
    onlyPublic: boolean,
    target: RemoteSecurityTarget,
  ) =>
    apiFetch<{ data: RemoteCountrySummaryItem[] }>(
      `/api/remote/${target}/security/countries?onlyPublic=${onlyPublic}`,
    ),

  getWhatsappStatus: () => apiFetch<WhatsappStatus>('/api/whatsapp/status'),

  connectWhatsapp: () =>
    apiFetch<WhatsappStatus>('/api/whatsapp/connect', { method: 'POST' }),

  disconnectWhatsapp: (logout = false) =>
    apiFetch<WhatsappStatus>('/api/whatsapp/disconnect', {
      method: 'POST',
      body: JSON.stringify({ logout }),
    }),

  refreshWhatsappGroups: () =>
    apiFetch<{ groups: WhatsappGroup[] }>('/api/whatsapp/groups?refresh=true'),

  saveWhatsappConfig: (patch: Partial<WhatsappAlertConfig>) =>
    apiFetch<{ config: WhatsappAlertConfig }>('/api/whatsapp/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  sendWhatsappTest: (payload: { groupId?: string | null; message?: string } = {}) =>
    apiFetch<{ ok: boolean; groupId: string; sentAt: string }>('/api/whatsapp/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAlertsStatus: () => apiFetch<AlertsStatus>('/api/alerts/status'),

  /** Invalida todas las sesiones y devuelve un token nuevo para la sesión actual. */
  revokeAllSessions: async () => {
    const data = await apiFetch<{ accessToken: string }>('/api/auth/revoke-sessions', { method: 'POST' })
    setMonitorToken(data.accessToken)
    return data
  },

  getIpBlocks: (target: RemoteSecurityTarget) =>
    apiFetch<{ data: IpBlockItem[] }>(`/api/remote/${target}/security/ip-blocks`),

  getIpActivity: (target: RemoteSecurityTarget, ip: string) =>
    apiFetch<IpActivity>(`/api/remote/${target}/security/ip-activity/${encodeURIComponent(ip)}`),

  getMyIp: () => apiFetch<{ ip: string }>('/api/my-ip'),

  blockIp: (
    target: RemoteSecurityTarget,
    payload: { ipAddress: string; reason?: string; durationHours?: number },
  ) =>
    apiFetch<IpBlockItem>(`/api/remote/${target}/security/ip-blocks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  unblockIp: (target: RemoteSecurityTarget, ipAddress: string) =>
    apiFetch<{ ipAddress: string; unblocked: boolean }>(
      `/api/remote/${target}/security/ip-blocks/${encodeURIComponent(ipAddress)}`,
      { method: 'DELETE' },
    ),

  getTlsStatus: () => apiFetch<{ certificates: TlsCertStatus[] }>('/api/alerts/tls'),

  runTlsCheck: () =>
    apiFetch<{ certificates: TlsCertStatus[] }>('/api/alerts/tls/check', { method: 'POST' }),

  sendDailySummaryNow: () =>
    apiFetch<{ ok: boolean; message: string }>('/api/alerts/daily-summary/send', { method: 'POST' }),

  /** Sin `key` normaliza todos los incidentes activos. */
  acknowledgeIncident: (key?: string) =>
    apiFetch<AlertsStatus>('/api/alerts/incidents/ack', {
      method: 'POST',
      body: JSON.stringify(key ? { key } : {}),
    }),

  saveAlertsConfig: (patch: Partial<AlertRulesConfig>) =>
    apiFetch<{ config: AlertRulesConfig }>('/api/alerts/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  getDatabasesStatus: (refresh = false) =>
    apiFetch<DatabasesStatusResponse>(
      `/api/databases/status${refresh ? '?refresh=true' : ''}`,
    ),
}
