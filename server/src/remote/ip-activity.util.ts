import type { SecurityDataSource } from './remote-security.service';
import { readRows } from './security-records';
import type { SecurityLog } from './security-records';

const PAGE_SIZE = 200;
const MAX_PAGES = 5;
const MAX_RECENT = 200;

export interface IpActivityUrl {
  path: string;
  methods: string[];
  statusCodes: number[];
  count: number;
  lastSeenAt: string;
}

export interface IpActivityEvent {
  createdAt: string;
  eventType: string;
  method: string | null;
  host: string | null;
  path: string | null;
  statusCode: number | null;
  usernameAttempted: string | null;
}

export interface IpActivity {
  total: number;
  /** Hay más registros de los que se leyeron: los totales son un mínimo. */
  truncated: boolean;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  loginFailedCount: number;
  loginSuccessCount: number;
  usernames: string[];
  userAgents: string[];
  location: string | null;
  ispOrg: string | null;
  urls: IpActivityUrl[];
  recent: IpActivityEvent[];
}

const LOGIN_FAILED_EVENTS = new Set(['LOGIN_FAILED', 'USER_NOT_FOUND', 'INACTIVE_USER', 'ACCOUNT_LOCKED']);
const LOGIN_SUCCESS_EVENTS = new Set(['LOGIN_SUCCESS', 'SESSION_FORCED_TAKEOVER']);

const uniqueText = (values: unknown[], max: number): string[] =>
  Array.from(new Set(values.map((v) => String(v || '').trim()).filter(Boolean))).slice(0, max);

/** Resume los eventos de una IP: URLs que probó, usuarios y últimos intentos. */
export function summarizeIpActivity(rows: SecurityLog[], truncated = false): IpActivity {
  const events = [...rows].sort((a, b) => Date.parse(b?.createdAt) - Date.parse(a?.createdAt));
  const urls = new Map<string, IpActivityUrl>();

  for (const row of events) {
    if (!row?.path) continue;
    const path = `${row.host || ''}${String(row.path).split('?')[0]}`;
    // Los eventos vienen del más nuevo al más viejo: el primero define `lastSeenAt`.
    const url: IpActivityUrl = urls.get(path) || { path, methods: [], statusCodes: [], count: 0, lastSeenAt: row.createdAt };
    url.count += 1;
    if (row.method && !url.methods.includes(row.method)) url.methods.push(row.method);
    const status = Number(row.statusCode || 0);
    if (status && !url.statusCodes.includes(status)) url.statusCodes.push(status);
    urls.set(path, url);
  }

  const located = events.find((e) => e?.countryName || e?.countryCode);
  return {
    total: events.length,
    truncated,
    firstSeenAt: events.at(-1)?.createdAt ?? null,
    lastSeenAt: events[0]?.createdAt ?? null,
    loginFailedCount: events.filter((e) => LOGIN_FAILED_EVENTS.has(e?.eventType ?? '')).length,
    loginSuccessCount: events.filter((e) => LOGIN_SUCCESS_EVENTS.has(e?.eventType ?? '')).length,
    usernames: uniqueText(events.map((e) => e?.usernameAttempted), 20),
    userAgents: uniqueText(events.map((e) => e?.userAgent), 5),
    location: located ? [located.city, located.countryName || located.countryCode].filter(Boolean).join(', ') : null,
    ispOrg: events.find((e) => e?.ispOrg)?.ispOrg ?? null,
    urls: Array.from(urls.values()).sort((a, b) => b.count - a.count),
    recent: events.slice(0, MAX_RECENT).map((e) => ({
      createdAt: e.createdAt,
      eventType: String(e.eventType || ''),
      method: e.method ?? null,
      host: e.host ?? null,
      path: e.path ?? null,
      statusCode: e.statusCode ?? null,
      usernameAttempted: e.usernameAttempted ?? null,
    })),
  };
}

/** Lee del backend remoto (o del borde) los registros de una IP, hasta 1000. */
export async function fetchIpActivity(
  service: Pick<SecurityDataSource, 'proxyGet'>,
  ip: string,
): Promise<IpActivity> {
  const rows: SecurityLog[] = [];
  let truncated = false;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const resp = await service.proxyGet('/security/access-logs', {
      search: ip,
      page,
      pageSize: PAGE_SIZE,
      skipSummary: true,
    });
    const data = readRows<SecurityLog>(resp);
    // `search` es un "contiene" sobre varios campos: 1.2.3.4 también trae 11.2.3.45
    rows.push(...data.filter((row) => row?.ipAddress === ip));
    if (data.length < PAGE_SIZE) break;
    truncated = page === MAX_PAGES - 1;
  }

  return summarizeIpActivity(rows, truncated);
}
