import { buildCombinedMessage } from './alert-dispatch-batcher';
import { buildDefaultAlertConfig, normalizeAlertConfig } from './alert-config';
import type { AlertSeverity } from './alert-monitor.service';
import { buildDailySummaryMessage, toLocalParts } from './daily-summary.service';

describe('normalizeAlertConfig', () => {
  it('fills defaults, clamps numbers and keeps base values for missing fields', () => {
    const base = buildDefaultAlertConfig();

    const next = normalizeAlertConfig(
      { cpuThresholdPercent: 500, dailySummaryHour: 30, allowedCountries: 'ar, uy, xx1' },
      base,
      '2026-12-05T00:00:00.000Z',
    );

    expect(next.cpuThresholdPercent).toBe(100);
    expect(next.dailySummaryHour).toBe(23);
    expect(next.allowedCountries).toEqual(['AR', 'UY']);
    expect(next.ramThresholdPercent).toBe(base.ramThresholdPercent);
    expect(next.updatedAt).toBe('2026-12-05T00:00:00.000Z');
  });

  it('falls back to AR when allowed countries end up empty', () => {
    expect(normalizeAlertConfig({ allowedCountries: [] }, null).allowedCountries).toEqual(['AR']);
  });
});

describe('buildCombinedMessage', () => {
  it('returns the original message for a single alert and combines several', () => {
    const a = { groupKey: 'g', source: 'Tienda', ip: '1.1.1.1', title: 'Fuerza bruta', message: 'A', severity: 'critical' };
    const b = { ...a, title: 'Escaneo 4xx', message: 'B', severity: 'warning' };

    expect(buildCombinedMessage([a])).toBe('A');
    const combined = buildCombinedMessage([a, b]);
    expect(combined).toContain('Fuerza bruta + Escaneo 4xx');
    expect(combined).toContain('🚨');
  });
});

describe('daily summary', () => {
  it('computes local date/hour with the Argentina offset', () => {
    const nowMs = Date.UTC(2026, 11, 5, 2, 30);
    expect(toLocalParts(nowMs, -3)).toEqual({ date: '2026-12-04', hour: 23 });
  });

  it('summarizes last 24h alerts, peaks and remote stats', () => {
    const nowMs = Date.UTC(2026, 11, 5, 11);
    const event = (severity: AlertSeverity, title: string, hoursAgo: number, key = 'k') => ({
      id: title,
      key,
      severity,
      category: 'security' as const,
      source: 'Tienda',
      title,
      message: '',
      sentViaWhatsapp: false,
      whatsappError: null,
      createdAt: new Date(nowMs - hoursAgo * 3600_000).toISOString(),
    });

    const msg = buildDailySummaryMessage({
      nowMs,
      history: [
        event('critical', 'Fuerza bruta', 1),
        event('critical', 'Fuerza bruta', 2),
        event('warning', 'CPU alta', 3),
        event('info', 'Ingreso', 4, 'monitor-login-success:1.1.1.1:1'),
        event('critical', 'Viejo', 30),
      ],
      activeIncidents: ['vps-disk-high'],
      metrics: [
        { timestamp: '', hostCpuPercent: 40, hostRamUsedMb: 2000, hostRamTotalMb: 4000, containersRunning: 5, perContainer: {} },
        { timestamp: '', hostCpuPercent: 91, hostRamUsedMb: 3000, hostRamTotalMb: 4000, containersRunning: 5, perContainer: {} },
      ],
      diskPercent: 87.4,
      containersRunning: 12,
      containersStopped: 0,
      remotes: [{ label: 'Tienda Online', failedLogins24h: 7, uniquePublicIps24h: 40, uniqueCountries24h: 3, errors5xx24h: 0, error: null }],
      tls: [{ domain: 'example.com', daysLeft: 20, validTo: null, issuer: null, error: null, checkedAt: '' }],
    });

    expect(msg).toContain('🔴 2 críticas');
    expect(msg).toContain('Fuerza bruta ×2');
    expect(msg).toContain('CPU pico 91%');
    expect(msg).toContain('RAM pico 75%');
    expect(msg).toContain('Disco 87%');
    expect(msg).toContain('Ingresos al monitor (24 h):* 1');
    expect(msg).toContain('7 logins fallidos');
    expect(msg).toContain('example.com en 20 días');
    expect(msg).not.toContain('Viejo');
  });
});
