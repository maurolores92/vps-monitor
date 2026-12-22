import { errorDetails } from '../shared/errors';
import { readRows } from './security-records';
import type { QueryParams, SecurityLog, SecurityResponse, SecuritySummary } from './security-records';

export interface SecurityLogCursorState {
  /** Último id de log procesado. null = todavía no se inicializó. */
  lastSeenId: number | null;
  /** null = sin probar; false = el backend no soporta `sinceId` (modo legacy). */
  cursorSupported: boolean | null;
}

export interface SecurityLogBatch {
  errorLogs: SecurityLog[];
  clientErrorLogs: SecurityLog[];
  recentLogs: SecurityLog[];
  summary: SecuritySummary | null;
  mode: 'cursor' | 'legacy';
  /** true si se cortó por el límite de páginas y quedan eventos pendientes. */
  truncated: boolean;
}

type ProxyGet = (query: QueryParams) => Promise<SecurityResponse>;

const PAGE_SIZE = 100;
const MAX_PAGES_PER_CYCLE = 10;

const toId = (item: SecurityLog) => Number(item?.id || 0);
const is5xx = (item: SecurityLog) => Number(item?.statusCode || 0) >= 500;
const is4xx = (item: SecurityLog) => {
  const code = Number(item?.statusCode || 0);
  return code >= 400 && code < 500;
};

export const createCursorState = (): SecurityLogCursorState => ({
  lastSeenId: null,
  cursorSupported: null,
});

const splitBatch = (
  logs: SecurityLog[],
  summary: SecuritySummary | null | undefined,
  mode: SecurityLogBatch['mode'],
  truncated = false,
): SecurityLogBatch => ({
  errorLogs: logs.filter(is5xx),
  clientErrorLogs: logs.filter(is4xx),
  recentLogs: logs,
  summary: summary ?? null,
  mode,
  truncated,
});

/** Modo original: últimas N filas por tipo (puede perder eventos en ráfagas). */
const fetchLegacyBatch = async (proxyGet: ProxyGet): Promise<SecurityLogBatch> => {
  const [errorsResp, clientErrorsResp, logsResp] = await Promise.all([
    proxyGet({ page: 0, pageSize: 20, onlyPublic: 'true', statusGroup: '5XX' }),
    proxyGet({ page: 0, pageSize: 50, onlyPublic: 'true', statusGroup: '4XX' }),
    proxyGet({ page: 0, pageSize: 25, onlyPublic: 'true' }),
  ]);
  return {
    errorLogs: readRows<SecurityLog>(errorsResp),
    clientErrorLogs: readRows<SecurityLog>(clientErrorsResp),
    recentLogs: readRows<SecurityLog>(logsResp),
    summary: logsResp?.summary ?? null,
    mode: 'legacy',
    truncated: false,
  };
};

const isUnsupportedCursorError = (err: unknown) =>
  [400, 422].includes(Number(errorDetails(err).statusCode));

/**
 * Lee todos los logs nuevos desde el último id visto, paginando en orden
 * ascendente. Si el backend no soporta `sinceId`, cae al modo legacy.
 */
export const fetchSecurityLogBatch = async (
  proxyGet: ProxyGet,
  state: SecurityLogCursorState,
): Promise<SecurityLogBatch> => {
  if (state.cursorSupported === false) return fetchLegacyBatch(proxyGet);

  if (state.lastSeenId === null) {
    const latest = await proxyGet({ page: 0, pageSize: 25, onlyPublic: 'true' });
    const rows = readRows<SecurityLog>(latest);
    state.lastSeenId = rows.reduce((max, r) => Math.max(max, toId(r)), 0);
    return splitBatch(rows, latest?.summary, 'cursor');
  }

  const collected: SecurityLog[] = [];
  let summary: SecuritySummary | null = null;
  let cursor = state.lastSeenId;

  for (let pageIdx = 0; pageIdx < MAX_PAGES_PER_CYCLE; pageIdx += 1) {
    let resp: SecurityResponse;
    try {
      resp = await proxyGet({
        sinceId: cursor,
        page: 0,
        pageSize: PAGE_SIZE,
        onlyPublic: 'true',
        ...(pageIdx > 0 ? { skipSummary: 'true' } : {}),
      });
    } catch (err) {
      if (pageIdx === 0 && state.cursorSupported === null && isUnsupportedCursorError(err)) {
        state.cursorSupported = false;
        return fetchLegacyBatch(proxyGet);
      }
      throw err;
    }

    const rows = readRows<SecurityLog>(resp);
    // Un backend viejo ignora `sinceId` y devuelve filas ya vistas: no hay cursor.
    if (rows.some((r) => toId(r) <= cursor)) {
      state.cursorSupported = false;
      return splitBatch(rows.filter((r) => toId(r) > state.lastSeenId!), resp?.summary, 'legacy');
    }

    state.cursorSupported = true;
    if (pageIdx === 0) summary = resp?.summary ?? null;
    collected.push(...rows);
    if (rows.length > 0) cursor = rows.reduce((max, r) => Math.max(max, toId(r)), cursor);
    state.lastSeenId = cursor;

    if (rows.length < PAGE_SIZE) return splitBatch(collected, summary, 'cursor');
  }

  return splitBatch(collected, summary, 'cursor', true);
};
