import net from 'node:net';
import type { Express, Request, Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import type { AlertMonitorService } from '../alerts/alert-monitor.service';
import type { DailySummaryService } from '../alerts/daily-summary.service';
import { requireMonitorAuth, signMonitorToken } from '../auth/auth.service';
import { resolveClientIp } from '../auth/client-ip.util';
import type { SessionRevocationStore } from '../auth/session-revocation.store';
import { fetchIpActivity } from '../remote/ip-activity.util';
import type { SecurityDataSource } from '../remote/remote-security.service';
import { errorDetails, errorMessage } from '../shared/errors';

interface SecurityAdminDeps {
  alertService: AlertMonitorService;
  dailySummary: DailySummaryService;
  sessionStore: SessionRevocationStore;
  resolveRemoteService: (target: unknown) => SecurityDataSource | null;
  getIo: () => SocketIOServer | null;
}

const sendRemoteError = (res: Response, err: unknown, fallback: string) => {
  res.status(errorDetails(err).statusCode || 502).json({ message: errorMessage(err, fallback) });
};

export const registerSecurityAdminRoutes = (app: Express, deps: SecurityAdminDeps) => {
  const withRemote = (
    handler: (service: SecurityDataSource, req: Request, res: Response) => Promise<void>,
  ) =>
    async (req: Request, res: Response) => {
      const service = deps.resolveRemoteService(req.params.target);
      if (!service) {
        res.status(404).json({ message: 'Proyecto remoto no soportado' });
        return;
      }
      await handler(service, req, res);
    };

  app.get(
    '/api/remote/:target/security/ip-blocks',
    requireMonitorAuth,
    withRemote(async (service, _req, res) => {
      try {
        res.json(await service.proxyGet('/security/ip-blocks'));
      } catch (err) {
        sendRemoteError(res, err, 'Error consultando IPs bloqueadas');
      }
    }),
  );

  /** Todo lo que intentó una IP en ese proyecto (o en el borde con target `edge`). */
  app.get(
    '/api/remote/:target/security/ip-activity/:ip',
    requireMonitorAuth,
    withRemote(async (service, req, res) => {
      const ip = String(req.params.ip || '').trim();
      if (!net.isIP(ip)) {
        res.status(400).json({ message: 'IP inválida' });
        return;
      }
      try {
        res.json(await fetchIpActivity(service, ip));
      } catch (err) {
        sendRemoteError(res, err, 'Error consultando la actividad de la IP');
      }
    }),
  );

  /** IP pública con la que el operador está viendo el panel. */
  app.get('/api/my-ip', requireMonitorAuth, (req, res) => {
    res.json({ ip: resolveClientIp(req) });
  });

  app.post(
    '/api/remote/:target/security/ip-blocks',
    requireMonitorAuth,
    withRemote(async (service, req, res) => {
      const ipAddress = String(req.body?.ipAddress || '').trim();
      if (!net.isIP(ipAddress)) {
        res.status(400).json({ message: 'IP inválida' });
        return;
      }
      if (deps.alertService.isTrustedIp(ipAddress)) {
        res.status(409).json({
          message: 'Es una IP de confianza. Para bloquearla, primero quitala en Configuración → Reglas.',
        });
        return;
      }
      const durationHours = Number(req.body?.durationHours) || undefined;
      try {
        const result = await service.proxyMutate('POST', '/security/ip-blocks', {
          ipAddress,
          reason: String(req.body?.reason || 'Bloqueada desde VPS Monitor').slice(0, 300),
          blockedBy: `monitor:${req.user?.username || 'superadmin'}`,
          ...(durationHours ? { durationHours } : {}),
        });
        await deps.alertService.raiseAlert({
          key: `ip-blocked:${req.params.target}:${ipAddress}`,
          severity: 'info',
          category: 'security',
          source: 'Operador',
          title: `IP ${ipAddress} bloqueada en ${req.params.target}`,
          message: `⛔ *IP bloqueada desde el monitor*\n• *IP:* ${ipAddress}\n• *Proyecto:* ${req.params.target}\n• *Duración:* ${durationHours ? `${durationHours} h` : 'permanente'}`,
          bypassCooldown: true,
          skipWhatsapp: true,
        });
        res.json(result);
      } catch (err) {
        sendRemoteError(res, err, 'Error bloqueando IP');
      }
    }),
  );

  app.delete(
    '/api/remote/:target/security/ip-blocks/:ip',
    requireMonitorAuth,
    withRemote(async (service, req, res) => {
      try {
        res.json(
          await service.proxyMutate('DELETE', `/security/ip-blocks/${encodeURIComponent(String(req.params.ip))}`),
        );
      } catch (err) {
        sendRemoteError(res, err, 'Error desbloqueando IP');
      }
    }),
  );

  app.post('/api/auth/revoke-sessions', requireMonitorAuth, (req, res) => {
    deps.sessionStore.revokeAll();
    const username = req.user?.username || 'superadmin';
    // Token nuevo para quien ejecutó la acción (emitido en el mismo segundo = válido)
    const accessToken = signMonitorToken(username);
    deps.getIo()?.disconnectSockets(true);
    void deps.alertService.raiseAlert({
      key: `sessions-revoked:${Date.now()}`,
      severity: 'info',
      category: 'security',
      source: 'VPS Monitor',
      title: 'Todas las sesiones del monitor fueron cerradas',
      message: `🔒 *Se cerraron todas las sesiones del VPS Monitor*\n• *Ejecutado por:* ${username}\n• *IP:* ${req.ip}`,
      bypassCooldown: true,
    });
    res.json({ accessToken });
  });

  app.get('/api/alerts/tls', requireMonitorAuth, (_req, res) => {
    res.json({ certificates: deps.alertService.getTlsStatuses() });
  });

  app.post('/api/alerts/tls/check', requireMonitorAuth, async (_req, res) => {
    res.json({ certificates: await deps.alertService.runTlsCheck() });
  });

  app.post('/api/alerts/daily-summary/send', requireMonitorAuth, async (_req, res) => {
    try {
      res.json({ ok: true, message: await deps.dailySummary.sendNow() });
    } catch (err) {
      res.status(400).json({ message: errorMessage(err, 'No se pudo enviar el resumen') });
    }
  });
};
