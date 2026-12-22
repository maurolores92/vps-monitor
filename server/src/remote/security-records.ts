/** Parámetros de consulta hacia una fuente de seguridad. Se convierten a texto al armar la URL. */
export type QueryParams = Record<string, unknown>;

interface GeoFields {
  countryCode?: string | null;
  countryName?: string | null;
  city?: string | null;
  ispOrg?: string | null;
}

/** Evento de `/security/access-logs`. Cada backend completa los campos que conoce. */
export interface SecurityLog extends GeoFields {
  id: number;
  createdAt: string;
  eventType?: string;
  ipAddress?: string | null;
  isPrivateIp?: boolean;
  method?: string | null;
  host?: string | null;
  path?: string | null;
  statusCode?: number | null;
  userId?: number | string | null;
  usernameAttempted?: string | null;
  userAgent?: string | null;
  /** JSON en texto. */
  details?: string | null;
}

/** Fila de `/security/ip-summary`: totales por dirección IP. */
export interface IpSummary extends GeoFields {
  ipAddress: string;
  isPrivateIp?: boolean;
  totalEvents?: number;
  loginSuccessCount?: number;
  loginFailedCount?: number;
  apiRejectedCount?: number;
  clientErrorCount?: number;
  serverErrorCount?: number;
  usernamesAttempted?: string | null;
}

export interface SecuritySummary {
  uniquePublicIps24h?: number;
  uniqueCountries24h?: number;
  failedLogins24h?: number;
  errors4xx24h?: number;
  errors5xx24h?: number;
  activeDbConnections?: number;
  publicDbConnections?: number;
}

/** Respuesta de una fuente de seguridad. Viene de afuera: `data` se lee con `readRows`. */
export interface SecurityResponse {
  data?: unknown;
  total?: number;
  summary?: SecuritySummary | null;
  message?: unknown;
}

/** Filas de una respuesta, o una lista vacía si el backend no devolvió una lista. */
export const readRows = <T>(response: SecurityResponse | null | undefined): T[] =>
  Array.isArray(response?.data) ? (response.data as T[]) : [];
