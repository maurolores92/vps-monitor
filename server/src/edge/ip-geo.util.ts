export interface IpGeoInfo {
  countryCode: string | null;
  countryName: string | null;
  region: string | null;
  city: string | null;
  ispOrg: string | null;
}

/** Campos de ipinfo.io que usamos. */
interface IpInfoResponse {
  country?: unknown;
  region?: unknown;
  city?: unknown;
  org?: unknown;
}

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const TIMEOUT_MS = 2000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Tras un error (límite de ipinfo, red caída) no se reintenta la misma IP por 10 min. */
const FAILURE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 10_000;

const countryNames = (() => {
  try {
    return new Intl.DisplayNames(['es'], { type: 'region' });
  } catch {
    return null;
  }
})();

export function countryNameFromCode(code: string): string | null {
  try {
    return countryNames?.of(code) ?? null;
  } catch {
    return null;
  }
}

const clean = (value: unknown, max: number): string | null => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

/**
 * Geolocalización por IP vía ipinfo.io.
 * `IPINFO_TOKEN` es opcional. Nunca lanza: ante error devuelve null.
 */
export class IpGeoResolver {
  private readonly cache = new Map<string, { value: IpGeoInfo | null; expiresAt: number }>();

  constructor(
    private readonly options: { token?: string; fetchImpl?: FetchLike } = {},
  ) {}

  peek(ip: string, nowMs = Date.now()): IpGeoInfo | null | undefined {
    const cached = this.cache.get(ip);
    return cached && cached.expiresAt > nowMs ? cached.value : undefined;
  }

  async lookup(ip: string, nowMs = Date.now()): Promise<IpGeoInfo | null> {
    const cached = this.peek(ip, nowMs);
    if (cached !== undefined) return cached;

    const fetchImpl = this.options.fetchImpl ?? (fetch as unknown as FetchLike);
    const token = String(this.options.token ?? '').trim();
    const url = `https://ipinfo.io/${encodeURIComponent(ip)}/json${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let value: IpGeoInfo | null = null;
    try {
      const res = await fetchImpl(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as IpInfoResponse | null;
        const code = clean(data?.country, 10)?.toUpperCase() ?? null;
        value = {
          countryCode: code,
          countryName: code ? countryNameFromCode(code) : null,
          region: clean(data?.region, 100),
          city: clean(data?.city, 100),
          ispOrg: clean(data?.org, 255),
        };
      }
    } catch {
      value = null;
    } finally {
      clearTimeout(timer);
    }

    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(ip, { value, expiresAt: nowMs + (value ? CACHE_TTL_MS : FAILURE_TTL_MS) });
    return value;
  }
}
