import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import { envConfig } from './config/env';
import {
  configureSessionRevocation,
  loginGlobalRateLimiter,
  loginRateLimiter,
  requireMonitorAuth,
  signMonitorToken,
  verifyMonitorToken,
  verifySuperAdminCredentials,
} from './auth/auth.service';
import { isIpAllowed, resolveClientIp } from './auth/client-ip.util';
import { SessionRevocationStore } from './auth/session-revocation.store';
import { verifyTotp } from './auth/totp.util';
import { DailySummaryService } from './alerts/daily-summary.service';
import { registerSecurityAdminRoutes } from './routes/security-admin.routes';
import { DockerStatsService } from './docker/docker-stats.service';
import { MetricsStoreService } from './metrics/metrics-store.service';
import { RemoteSecurityService, type SecurityDataSource } from './remote/remote-security.service';
import { EdgeSecurityService, EDGE_TARGET_ID, EDGE_TARGET_LABEL } from './edge/edge-security.service';
import { IpGeoResolver } from './edge/ip-geo.util';
import { hostsFromApiUrls } from './edge/traefik-access-log.util';
import { fetchFilteredRemoteSecurityLogs } from './remote/security-filter.util';
import { WhatsappService } from './whatsapp/whatsapp.service';
import { AlertMonitorService } from './alerts/alert-monitor.service';
import { DbMonitorService } from './db/db-monitor.service';
import { NodeDomainChecker } from './domains/domain-check.service';
import { errorDetails, errorMessage } from './shared/errors';


async function bootstrap() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // MUI/Emotion inyecta estilos inline
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Restricción opcional por IP (MONITOR_ALLOWED_IPS). /api/health queda libre para healthchecks.
  if (envConfig.allowedIps.length > 0) {
    app.use((req, res, next) => {
      if (req.path === '/api/health' || isIpAllowed(resolveClientIp(req), envConfig.allowedIps)) {
        next();
        return;
      }
      console.warn(`[VPS Monitor] Acceso denegado por IP: ${resolveClientIp(req)} ${req.method} ${req.path}`);
      res.status(403).json({ message: 'Acceso no permitido desde esta IP' });
    });
  }

  app.use(
    cors({
      origin: envConfig.corsOrigins,
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '100kb' }));

  const dockerStatsService = new DockerStatsService();
  const metricsStore = new MetricsStoreService(dockerStatsService);
  const whatsappService = new WhatsappService();
  const edgeService = envConfig.edgeMonitorEnabled
    ? new EdgeSecurityService({
        dataDir: envConfig.whatsappDataDir,
        containerName: envConfig.traefikContainer,
        dockerSocketPath: envConfig.dockerSocketPath,
        geo: new IpGeoResolver({ token: envConfig.ipinfoToken }),
        ignoredIps: envConfig.edgeIgnoredIps,
        getExcludedHosts: () =>
          new Set([
            ...hostsFromApiUrls(envConfig.monitoredProjects.map((p) => p.apiUrl)),
            ...envConfig.edgeExcludedHosts,
          ]),
      })
    : null;

  const remoteTargets: Array<{ id: string; label: string; service: SecurityDataSource }> = [
    ...envConfig.monitoredProjects.map((project) => ({
      id: project.id,
      label: project.label,
      service: new RemoteSecurityService(project),
    })),
    ...(edgeService ? [{ id: EDGE_TARGET_ID, label: EDGE_TARGET_LABEL, service: edgeService }] : []),
  ];

  const resolveRemoteService = (targetRaw?: unknown): SecurityDataSource | null => {
    const id = String(targetRaw || '').trim().toLowerCase();
    return remoteTargets.find((t) => t.id === id)?.service ?? null;
  };

  const dbMonitorService = new DbMonitorService();
  const sessionStore = new SessionRevocationStore(envConfig.whatsappDataDir);
  configureSessionRevocation(sessionStore);
  let ioRef: SocketIOServer | null = null;

  const alertMonitorService = new AlertMonitorService(
    whatsappService,
    remoteTargets,
    envConfig.whatsappDataDir,
    dbMonitorService,
    new NodeDomainChecker(),
  );

  app.get('/api/health', (_req, res) => {
    const snapshot = metricsStore.getLatestSnapshot();
    res.json({
      ok: true,
      mode: snapshot?.host.mode || 'starting',
      otpRequired: Boolean(envConfig.totpSecret),
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/auth/login', loginGlobalRateLimiter, loginRateLimiter, async (req, res) => {
    const username = String(req.body?.username || '');
    const password = String(req.body?.password || '');
    const clientIp = resolveClientIp(req);
    const reportFailure = () =>
      void alertMonitorService.recordMonitorLogin({
        ip: clientIp,
        username,
        success: false,
        userAgent: req.headers['user-agent'],
      });

    const result = await verifySuperAdminCredentials(username, password);
    if (!result.valid) {
      if (result.reason === 'NOT_CONFIGURED') {
        console.error(
          '[VPS Monitor] Login rechazado: MONITOR_ADMIN_PASSWORD ni MONITOR_ADMIN_PASSWORD_HASH están configurados en .env',
        );
        res.status(500).json({
          message:
            'Falta configurar MONITOR_ADMIN_PASSWORD en el archivo .env o en las variables de entorno.',
        });
        return;
      }

      // No loguear el usuario esperado: si alguien lee los logs le regala la mitad de la credencial
      console.warn(
        `[VPS Monitor] Login fallido (${result.reason}) desde ${clientIp} para usuario="${username.trim().slice(0, 60)}"`,
      );
      reportFailure();
      res.status(401).json({ message: 'Usuario o contraseña incorrecta' });
      return;
    }

    if (envConfig.totpSecret && !verifyTotp(envConfig.totpSecret, String(req.body?.otp || ''))) {
      console.warn(`[VPS Monitor] Código 2FA inválido desde ${clientIp}`);
      reportFailure();
      res.status(401).json({ message: 'Código de verificación (2FA) inválido', requiresOtp: true });
      return;
    }

    const accessToken = signMonitorToken(envConfig.adminUser);
    void alertMonitorService.recordMonitorLogin({
      ip: clientIp,
      username: envConfig.adminUser,
      success: true,
      userAgent: req.headers['user-agent'],
    });
    res.json({
      accessToken,
      user: {
        username: envConfig.adminUser,
        role: 'superadmin',
      },
    });
  });

  app.get('/api/auth/me', requireMonitorAuth, (req, res) => {
    res.json(req.user);
  });

  app.get('/api/metrics/snapshot', requireMonitorAuth, async (_req, res) => {
    const snapshot =
      metricsStore.getLatestSnapshot() || (await metricsStore.pollOnce());
    res.json(snapshot);
  });

  app.get('/api/metrics/history', requireMonitorAuth, (req, res) => {
    const minutes = Number(req.query.minutes || 15);
    res.json({
      minutes: Number.isFinite(minutes) ? minutes : 15,
      points: metricsStore.getHistory(minutes),
    });
  });

  /** Proyectos que el panel puede consultar. No incluye URLs ni claves. */
  app.get('/api/projects', requireMonitorAuth, (_req, res) => {
    res.json({
      projects: [
        ...envConfig.monitoredProjects.map(({ id, label, apiUrlEnvVar, monitorKeyEnvVar }) => ({
          id,
          label,
          canBlockIps: true,
          apiUrlEnvVar,
          monitorKeyEnvVar,
        })),
        ...(edgeService
          ? [
              {
                id: EDGE_TARGET_ID,
                label: EDGE_TARGET_LABEL,
                canBlockIps: false,
                apiUrlEnvVar: 'TRAEFIK_CONTAINER',
                monitorKeyEnvVar: 'EDGE_MONITOR_ENABLED',
              },
            ]
          : []),
      ],
    });
  });

  const registerRemoteSecurityRoutes = (prefix: string) => {
    app.get(`${prefix}/status`, requireMonitorAuth, async (req, res) => {
      const service = resolveRemoteService(req.params.target);
      if (!service) {
        res.status(404).json({ message: 'Proyecto remoto no soportado' });
        return;
      }
      if (req.query.verify === 'true') {
        await service.checkConnection('manual');
      }
      res.json(service.getStatus());
    });

    app.get(`${prefix}/logs`, requireMonitorAuth, async (req, res) => {
      const service = resolveRemoteService(req.params.target);
      if (!service) {
        res.status(404).json({ message: 'Proyecto remoto no soportado' });
        return;
      }
      try {
        const {
          target: _ignoredTarget,
          excludeIgnored,
          ...forwardQuery
        } = req.query;

        const shouldExcludeIgnored =
          String(excludeIgnored || '').toLowerCase() === 'true';

        if (shouldExcludeIgnored) {
          const rules = alertMonitorService.getStatus().config.ignored4xxPaths;
          const data = await fetchFilteredRemoteSecurityLogs(
            (q) => service.proxyGet('/security/access-logs', q),
            forwardQuery,
            rules,
          );
          res.json(data);
          return;
        }

        const data = await service.proxyGet('/security/access-logs', forwardQuery);
        res.json(data);
      } catch (err) {
        res.status(errorDetails(err).statusCode || 502).json({
          message: errorMessage(err, 'Error consultando logs remotos'),
        });
      }
    });

    app.get(`${prefix}/ips`, requireMonitorAuth, async (req, res) => {
      const service = resolveRemoteService(req.params.target);
      if (!service) {
        res.status(404).json({ message: 'Proyecto remoto no soportado' });
        return;
      }
      try {
        const data = await service.proxyGet('/security/ip-summary', {
          onlyPublic: req.query.onlyPublic ?? 'true',
        });
        res.json(data);
      } catch (err) {
        res.status(errorDetails(err).statusCode || 502).json({
          message: errorMessage(err, 'Error consultando resumen de IPs'),
        });
      }
    });

    app.get(`${prefix}/countries`, requireMonitorAuth, async (req, res) => {
      const service = resolveRemoteService(req.params.target);
      if (!service) {
        res.status(404).json({ message: 'Proyecto remoto no soportado' });
        return;
      }
      try {
        const data = await service.proxyGet('/security/country-summary', {
          onlyPublic: req.query.onlyPublic ?? 'true',
        });
        res.json(data);
      } catch (err) {
        res.status(errorDetails(err).statusCode || 502).json({
          message: errorMessage(err, 'Error consultando resumen de países'),
        });
      }
    });
  };

  registerRemoteSecurityRoutes('/api/remote/:target/security');

  app.get('/api/whatsapp/status', requireMonitorAuth, (_req, res) => {
    res.json(whatsappService.getStatus());
  });

  app.post('/api/whatsapp/connect', requireMonitorAuth, async (_req, res) => {
    try {
      const status = await whatsappService.connect();
      res.json(status);
    } catch (err) {
      res.status(500).json({
        message: errorMessage(err, 'Error iniciando conexión con WhatsApp'),
      });
    }
  });

  app.post('/api/whatsapp/disconnect', requireMonitorAuth, async (req, res) => {
    try {
      const logout = Boolean(req.body?.logout);
      const status = await whatsappService.disconnect(logout);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        message: errorMessage(err, 'Error desconectando WhatsApp'),
      });
    }
  });

  app.get('/api/whatsapp/groups', requireMonitorAuth, async (req, res) => {
    try {
      const shouldRefresh = req.query.refresh === 'true';
      const groups = shouldRefresh
        ? await whatsappService.refreshGroups()
        : whatsappService.getStatus().groups;
      res.json({ groups });
    } catch (err) {
      res.status(400).json({
        message: errorMessage(err, 'No se pudieron obtener los grupos de WhatsApp'),
      });
    }
  });

  app.put('/api/whatsapp/config', requireMonitorAuth, (req, res) => {
    try {
      const config = whatsappService.updateConfig({
        alertsEnabled: req.body?.alertsEnabled,
        selectedGroupId: req.body?.selectedGroupId,
        selectedGroupName: req.body?.selectedGroupName,
      });
      res.json({ config });
    } catch (err) {
      res.status(400).json({
        message: errorMessage(err, 'Configuración de WhatsApp inválida'),
      });
    }
  });

  app.post('/api/whatsapp/test', requireMonitorAuth, async (req, res) => {
    try {
      const customText = String(req.body?.message || '').trim();
      const text =
        customText ||
        `[VPS Monitor] Mensaje de prueba enviado el ${new Date().toLocaleString('es-AR')}. Conexión de alertas WhatsApp verificada.`;
      const result = await whatsappService.sendAlertMessage(
        text,
        req.body?.groupId,
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        message: errorMessage(err, 'No se pudo enviar el mensaje de prueba'),
      });
    }
  });

  app.get('/api/alerts/status', requireMonitorAuth, (_req, res) => {
    res.json(alertMonitorService.getStatus());
  });

  app.post('/api/alerts/incidents/ack', requireMonitorAuth, async (req, res) => {
    try {
      const key = typeof req.body?.key === 'string' ? req.body.key : null;
      if (key) {
        const ok = await alertMonitorService.acknowledgeIncident(key);
        if (!ok) {
          res.status(404).json({ message: 'Incidente no encontrado o ya resuelto' });
          return;
        }
      } else {
        await alertMonitorService.acknowledgeAllIncidents();
      }
      res.json(alertMonitorService.getStatus());
    } catch (err) {
      res.status(400).json({
        message: errorMessage(err, 'Error normalizando incidente'),
      });
    }
  });

  app.put('/api/alerts/config', requireMonitorAuth, (req, res) => {
    try {
      const config = alertMonitorService.updateConfig(req.body || {});
      res.json({ config });
    } catch (err) {
      res.status(400).json({
        message: errorMessage(err, 'Error guardando configuración de alertas'),
      });
    }
  });

  app.get('/api/databases/status', requireMonitorAuth, async (req, res) => {
    try {
      if (req.query.refresh === 'true' && dbMonitorService.hasConfiguredTargets()) {
        await dbMonitorService.pollAll();
      }
      res.json(dbMonitorService.getCombinedStatus(metricsStore.getLatestSnapshot()));
    } catch (err) {
      res.status(500).json({
        message: errorMessage(err, 'Error consultando estado de bases de datos'),
      });
    }
  });

  const dailySummaryService = new DailySummaryService({
    alertService: alertMonitorService,
    whatsappService,
    getMetricsHistory: (minutes) => metricsStore.getHistory(minutes),
    remoteTargets,
  });

  registerSecurityAdminRoutes(app, {
    alertService: alertMonitorService,
    dailySummary: dailySummaryService,
    sessionStore,
    resolveRemoteService,
    getIo: () => ioRef,
  });

  // Servir build estático del dashboard frontend si existe
  if (fs.existsSync(envConfig.staticWebDir)) {
    app.use(express.static(envConfig.staticWebDir));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        next();
        return;
      }
      res.sendFile(path.join(envConfig.staticWebDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: envConfig.corsOrigins,
      credentials: true,
    },
  });

  ioRef = io;

  io.use((socket, next) => {
    if (envConfig.allowedIps.length > 0) {
      const clientIp = resolveClientIp({
        headers: socket.handshake.headers,
        ip: socket.handshake.address,
      });
      if (!isIpAllowed(clientIp, envConfig.allowedIps)) {
        next(new Error('Forbidden'));
        return;
      }
    }

    const token =
      socket.handshake.auth?.token ||
      String(socket.handshake.headers?.authorization || '').replace(
        /^Bearer\s+/i,
        '',
      );

    if (!token) {
      next(new Error('Unauthorized'));
      return;
    }

    try {
      const user = verifyMonitorToken(token);
      socket.data.user = user;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const snapshot = metricsStore.getLatestSnapshot();
    if (snapshot) {
      socket.emit('metrics:update', snapshot);
    }
    socket.emit('whatsapp:status', whatsappService.getStatus());
    socket.emit('alerts:update', alertMonitorService.getStatus());
    socket.emit('databases:update', dbMonitorService.getCombinedStatus(snapshot));
  });

  metricsStore.attachSocketServer(io);
  metricsStore.attachSnapshotListener((snapshot) =>
    alertMonitorService.evaluateSnapshot(snapshot),
  );
  whatsappService.attachSocketServer(io);
  alertMonitorService.attachSocketServer(io);
  await metricsStore.start();
  alertMonitorService.start();
  dailySummaryService.start();
  edgeService?.start();

  httpServer.listen(envConfig.port, '0.0.0.0', () => {
    console.log(
      `[VPS Monitor] Running on http://0.0.0.0:${envConfig.port} (poll=${envConfig.pollIntervalMs}ms, env=${envConfig.loadedEnvPath || 'process.env'}, passwordConfigured=${Boolean(envConfig.adminPassword || envConfig.adminPasswordHash)})`,
    );
    // Diagnóstico de credenciales sin exponerlas: detecta valores mutilados por la interpolación de `$`
    const hash = envConfig.adminPasswordHash;
    console.log(
      `[VPS Monitor] Credenciales admin: passwordLen=${envConfig.adminPassword.length}, hash=${
        !hash ? 'vacío' : /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash) ? 'bcrypt válido' : `INVÁLIDO (len=${hash.length})`
      }`,
    );
    for (const { id, service } of remoteTargets) {
      if (id !== EDGE_TARGET_ID) void service.checkConnection('startup');
    }
    void dbMonitorService.checkAllOnStartup();
    void whatsappService.initOnStartup();
  });

  const shutdown = () => {
    metricsStore.stop();
    alertMonitorService.stop();
    dailySummaryService.stop();
    edgeService?.stop();
    void dbMonitorService.shutdown();
    void whatsappService.shutdown();
    httpServer.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('[VPS Monitor] Fatal startup error:', err);
  process.exit(1);
});
