import { envConfig } from '../config/env';
import type { HistoryPointDto } from '../metrics/metrics-store.service';
import type { SecurityDataSource } from '../remote/remote-security.service';
import type { WhatsappService } from '../whatsapp/whatsapp.service';
import type { AlertEventDto, AlertMonitorService } from './alert-monitor.service';
import type { TlsCertStatus } from './alert-monitor.service';
import { errorMessage } from '../shared/errors';

export interface RemoteDailyStats {
  label: string;
  failedLogins24h: number | null;
  uniquePublicIps24h: number | null;
  uniqueCountries24h: number | null;
  errors5xx24h: number | null;
  error: string | null;
}

export interface DailySummaryInput {
  nowMs: number;
  history: AlertEventDto[];
  activeIncidents: string[];
  metrics: HistoryPointDto[];
  diskPercent: number | null;
  containersRunning: number;
  containersStopped: number;
  remotes: RemoteDailyStats[];
  tls: TlsCertStatus[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 1000;
const LAST_SENT_META_KEY = 'dailySummaryLastSentDate';

const formatValue = (v: number | null) => (v === null ? '—' : String(v));

const peak = (values: number[]) => (values.length > 0 ? Math.max(...values) : null);

/** Fecha y hora local según el offset configurado (Argentina = UTC-3). */
export const toLocalParts = (nowMs: number, offsetHours: number) => {
  const local = new Date(nowMs + offsetHours * 60 * 60 * 1000);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours() };
};

export const buildDailySummaryMessage = (input: DailySummaryInput): string => {
  const since = input.nowMs - DAY_MS;
  const last24h = input.history.filter((e) => new Date(e.createdAt).getTime() >= since);
  const count = (sev: string) => last24h.filter((e) => e.severity === sev).length;
  const monitorLogins = last24h.filter((e) => e.key.startsWith('monitor-login-success')).length;

  const topTitles = Array.from(
    last24h
      .filter((e) => e.severity === 'critical' || e.severity === 'warning')
      .reduce((acc, e) => acc.set(e.title, (acc.get(e.title) || 0) + 1), new Map<string, number>()),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const cpuPeak = peak(input.metrics.map((m) => m.hostCpuPercent));
  const ramPeak = peak(
    input.metrics.map((m) => (m.hostRamTotalMb > 0 ? (m.hostRamUsedMb / m.hostRamTotalMb) * 100 : 0)),
  );
  const nextCert = input.tls.find((t) => t.daysLeft !== null);

  const lines = [
    `📊 *Resumen diario — VPS Monitor*`,
    ``,
    `*Alertas (24 h):* 🔴 ${count('critical')} críticas · 🟠 ${count('warning')} advertencias · ✅ ${count('resolved')} resueltas`,
    `*Incidentes activos ahora:* ${input.activeIncidents.length}${input.activeIncidents.length > 0 ? ` (${input.activeIncidents.slice(0, 3).join(', ')})` : ''}`,
    topTitles.length > 0
      ? `*Más frecuentes:*\n${topTitles.map(([title, n]) => `  • ${title} ×${n}`).join('\n')}`
      : null,
    ``,
    `*Servidor:* CPU pico ${cpuPeak === null ? '—' : `${cpuPeak.toFixed(0)}%`} · RAM pico ${ramPeak === null ? '—' : `${ramPeak.toFixed(0)}%`} · Disco ${input.diskPercent === null ? '—' : `${input.diskPercent.toFixed(0)}%`}`,
    `*Contenedores:* ${input.containersRunning} activos · ${input.containersStopped} detenidos`,
    `*Ingresos al monitor (24 h):* ${monitorLogins}`,
    nextCert
      ? `*Próximo certificado a vencer:* ${nextCert.domain} en ${nextCert.daysLeft} días`
      : null,
    ``,
    ...input.remotes.map((r) =>
      r.error
        ? `*${r.label}:* sin datos (${r.error})`
        : `*${r.label}:* ${formatValue(r.failedLogins24h)} logins fallidos · ${formatValue(r.uniquePublicIps24h)} IPs públicas · ${formatValue(r.uniqueCountries24h)} países · ${formatValue(r.errors5xx24h)} errores 5xx`,
    ),
  ];

  return lines.filter((l) => l !== null).join('\n');
};

interface DailySummaryDeps {
  alertService: AlertMonitorService;
  whatsappService: WhatsappService;
  getMetricsHistory: (minutes: number) => HistoryPointDto[];
  remoteTargets: Array<{ label: string; service: SecurityDataSource }>;
}

/** Envía por WhatsApp un resumen de las últimas 24 h a la hora configurada. */
export class DailySummaryService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: DailySummaryDeps) {}

  start() {
    this.timer = setInterval(() => void this.tick(), CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(nowMs = Date.now()) {
    const config = this.deps.alertService.getStatus().config;
    if (!config.enabled || !config.dailySummaryEnabled) return;

    const { date, hour } = toLocalParts(nowMs, envConfig.tzOffsetHours);
    if (hour !== config.dailySummaryHour) return;
    if (this.deps.alertService.getMeta(LAST_SENT_META_KEY) === date) return;

    this.deps.alertService.setMeta(LAST_SENT_META_KEY, date);
    try {
      await this.sendNow(nowMs);
    } catch (err) {
      console.warn(`[DailySummary] No se pudo enviar el resumen diario: ${errorMessage(err)}`);
    }
  }

  async buildMessage(nowMs = Date.now()): Promise<string> {
    const status = this.deps.alertService.getStatus();
    const snapshot = this.deps.alertService.getLatestSnapshot();
    const remotes = await Promise.all(
      this.deps.remoteTargets
        .filter((t) => t.service.isConfigured())
        .map((t) => this.fetchRemoteStats(t.label, t.service)),
    );

    return buildDailySummaryMessage({
      nowMs,
      history: status.history,
      activeIncidents: status.activeIncidents,
      metrics: this.deps.getMetricsHistory(24 * 60),
      diskPercent: snapshot?.host.diskPercent ?? null,
      containersRunning: snapshot?.host.containersRunning ?? 0,
      containersStopped: snapshot?.host.containersStopped ?? 0,
      remotes,
      tls: this.deps.alertService.getTlsStatuses(),
    });
  }

  async sendNow(nowMs = Date.now()): Promise<string> {
    const message = await this.buildMessage(nowMs);
    await this.deps.whatsappService.sendAlertMessage(message);
    return message;
  }

  private async fetchRemoteStats(label: string, service: SecurityDataSource): Promise<RemoteDailyStats> {
    try {
      const resp = await service.proxyGet('/security/access-logs', {
        page: 0,
        pageSize: 1,
        onlyPublic: 'true',
      });
      const s = resp?.summary ?? {};
      const num = (v: unknown) => (v === undefined || v === null ? null : Number(v));
      return {
        label,
        failedLogins24h: num(s.failedLogins24h),
        uniquePublicIps24h: num(s.uniquePublicIps24h),
        uniqueCountries24h: num(s.uniqueCountries24h),
        errors5xx24h: num(s.errors5xx24h),
        error: null,
      };
    } catch (err) {
      return {
        label,
        failedLogins24h: null,
        uniquePublicIps24h: null,
        uniqueCountries24h: null,
        errors5xx24h: null,
        error: errorMessage(err, 'error'),
      };
    }
  }
}
