import { readRows } from './security-records';
import type { QueryParams, SecurityLog, SecurityResponse } from './security-records';

export const DEFAULT_IGNORED_4XX_PATHS: string[] = [
  '/api/images/',
  '/api/auth/me',
  '/api/notifications/unread-count',
  '/robots.txt',
  '/',
  '/api',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.svg',
  '.ico',
  '.gif',
];

export function normalizeIgnoredPathRules(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,\n;]+/)
      : [];

  const normalized = items
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean);

  return Array.from(new Set(normalized));
}

export function isIgnoredSecurityLog(
  item: { path?: string | null; statusCode?: number | null },
  rules: string[],
): boolean {
  const status = Number(item?.statusCode || 0);
  if (status < 400 || status >= 500 || rules.length === 0) {
    return false;
  }

  const cleanPath = String(item?.path || '')
    .trim()
    .split('?')[0]
    .toLowerCase();
  if (!cleanPath) {
    return false;
  }

  return rules.some((rule) => {
    if (!rule) return false;
    if (rule.startsWith('.')) {
      return cleanPath.endsWith(rule);
    }
    if (rule.endsWith('*')) {
      return cleanPath.startsWith(rule.slice(0, -1));
    }
    if (rule === '/') {
      return cleanPath === '/';
    }
    if (rule.startsWith('/')) {
      if (rule.endsWith('/')) {
        return cleanPath.startsWith(rule);
      }
      return cleanPath === rule;
    }
    return cleanPath.includes(rule);
  });
}

export async function fetchFilteredRemoteSecurityLogs(
  fetchPage: (query: QueryParams) => Promise<SecurityResponse>,
  query: QueryParams,
  rules: string[],
): Promise<SecurityResponse & { hiddenIgnoredCount?: number }> {
  const requestedPage = Math.max(0, Number(query.page ?? 0) || 0);
  const requestedPageSize = Math.min(
    100,
    Math.max(1, Number(query.pageSize ?? 25) || 25),
  );

  if (rules.length === 0) {
    return fetchPage(query);
  }

  const batchSize = Math.max(requestedPageSize, 100);
  const neededForPage = (requestedPage + 1) * requestedPageSize;
  const maxRemotePages = 5;

  const collected: SecurityLog[] = [];
  let hiddenIgnoredCount = 0;
  let firstResp: SecurityResponse | null = null;
  let remoteExhausted = false;

  for (let remotePage = 0; remotePage < maxRemotePages; remotePage += 1) {
    const resp = await fetchPage({
      ...query,
      page: remotePage,
      pageSize: batchSize,
    });
    if (!firstResp) {
      firstResp = resp;
    }

    const rows = readRows<SecurityLog>(resp);
    for (const row of rows) {
      if (isIgnoredSecurityLog(row, rules)) {
        hiddenIgnoredCount += 1;
      } else {
        collected.push(row);
      }
    }

    if (rows.length < batchSize) {
      remoteExhausted = true;
      break;
    }
    if (collected.length >= neededForPage) {
      break;
    }
  }

  const start = requestedPage * requestedPageSize;
  const data = collected.slice(start, start + requestedPageSize);
  const remoteTotal = Number(firstResp?.total ?? collected.length);
  const total = remoteExhausted
    ? collected.length
    : Math.max(collected.length, remoteTotal - hiddenIgnoredCount);

  return {
    ...(firstResp || {}),
    data,
    total,
    hiddenIgnoredCount,
  };
}
