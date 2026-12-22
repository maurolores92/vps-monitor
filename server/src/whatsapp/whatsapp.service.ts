import type { Boom } from '@hapi/boom';
import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketIOServer } from 'socket.io';
import QRCode from 'qrcode';
import pino from 'pino';
import type * as BaileysTypes from '@whiskeysockets/baileys';
import { envConfig } from '../config/env';
import { errorMessage } from '../shared/errors';

export type WhatsappConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected'
  | 'error';

export interface WhatsappGroupDto {
  id: string;
  subject: string;
  participantsCount: number;
}

export interface WhatsappAlertConfigDto {
  alertsEnabled: boolean;
  selectedGroupId: string | null;
  selectedGroupName: string | null;
  updatedAt: string | null;
}

export interface WhatsappStatusDto {
  status: WhatsappConnectionStatus;
  qrDataUrl: string | null;
  connectedUser: {
    id: string;
    name: string | null;
    phone: string | null;
  } | null;
  hasSavedSession: boolean;
  lastError: string | null;
  groups: WhatsappGroupDto[];
  config: WhatsappAlertConfigDto;
}

type BaileysModule = typeof BaileysTypes;

const DEFAULT_CONFIG: WhatsappAlertConfigDto = {
  alertsEnabled: false,
  selectedGroupId: null,
  selectedGroupName: null,
  updatedAt: null,
};

function defaultBaileysLoader(): Promise<BaileysModule> {
  // Evita que TypeScript (CommonJS) transforme import() en require() para cargar módulo ESM puro.
  return (new Function(
    'return import("@whiskeysockets/baileys")',
  ) as () => Promise<BaileysModule>)();
}

function extractPhoneFromJid(jid?: string | null): string | null {
  if (!jid) return null;
  const raw = jid.split('@')[0]?.split(':')[0]?.trim();
  return raw || null;
}

export class WhatsappService {
  private io: SocketIOServer | null = null;
  private sock: BaileysTypes.WASocket | null = null;
  private status: WhatsappConnectionStatus = 'disconnected';
  private qrDataUrl: string | null = null;
  private connectedUser: WhatsappStatusDto['connectedUser'] = null;
  private lastError: string | null = null;
  private groups: WhatsappGroupDto[] = [];
  private config: WhatsappAlertConfigDto;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private connectingPromise: Promise<void> | null = null;
  private stopped = false;

  private readonly authDir: string;
  private readonly configFilePath: string;

  constructor(
    private readonly dataDir = envConfig.whatsappDataDir,
    private readonly loadBaileys: () => Promise<BaileysModule> = defaultBaileysLoader,
  ) {
    this.authDir = path.join(this.dataDir, 'auth');
    this.configFilePath = path.join(this.dataDir, 'config.json');
    this.config = this.loadConfigFromDisk();
  }

  attachSocketServer(io: SocketIOServer) {
    this.io = io;
  }

  async initOnStartup() {
    this.stopped = false;
    if (this.hasSavedSession()) {
      console.log(
        '[WhatsApp] Sesión guardada detectada; iniciando reconexión automática...',
      );
      await this.connect();
    } else {
      console.log(
        '[WhatsApp] Sin sesión vinculada todavía. Configuralo desde la pestaña Configuración.',
      );
    }
  }

  hasSavedSession(): boolean {
    return fs.existsSync(path.join(this.authDir, 'creds.json'));
  }

  getStatus(): WhatsappStatusDto {
    return {
      status: this.status,
      qrDataUrl: this.qrDataUrl,
      connectedUser: this.connectedUser,
      hasSavedSession: this.hasSavedSession(),
      lastError: this.lastError,
      groups: this.groups,
      config: { ...this.config },
    };
  }

  getConfig(): WhatsappAlertConfigDto {
    return { ...this.config };
  }

  updateConfig(patch: Partial<WhatsappAlertConfigDto>): WhatsappAlertConfigDto {
    let selectedGroupId =
      patch.selectedGroupId !== undefined
        ? patch.selectedGroupId
          ? String(patch.selectedGroupId).trim()
          : null
        : this.config.selectedGroupId;

    if (selectedGroupId && !selectedGroupId.endsWith('@g.us')) {
      throw new Error(
        'El identificador del grupo debe ser un JID válido terminado en @g.us',
      );
    }

    let selectedGroupName =
      patch.selectedGroupName !== undefined
        ? patch.selectedGroupName
          ? String(patch.selectedGroupName).trim()
          : null
        : this.config.selectedGroupName;

    if (selectedGroupId && !selectedGroupName) {
      const matched = this.groups.find((g) => g.id === selectedGroupId);
      selectedGroupName = matched?.subject || null;
    }
    if (!selectedGroupId) {
      selectedGroupName = null;
    }

    const alertsEnabled =
      patch.alertsEnabled !== undefined
        ? Boolean(patch.alertsEnabled)
        : this.config.alertsEnabled;

    this.config = {
      alertsEnabled,
      selectedGroupId,
      selectedGroupName,
      updatedAt: new Date().toISOString(),
    };

    this.saveConfigToDisk(this.config);
    this.emitStatus();
    return this.getConfig();
  }

  async connect(): Promise<WhatsappStatusDto> {
    if (this.connectingPromise) {
      await this.connectingPromise;
      return this.getStatus();
    }

    if (this.status === 'connected' && this.sock) {
      return this.getStatus();
    }

    this.stopped = false;
    this.clearReconnectTimer();

    this.connectingPromise = this.openSocket().finally(() => {
      this.connectingPromise = null;
    });

    await this.connectingPromise;
    return this.getStatus();
  }

  async disconnect(clearSession = false): Promise<WhatsappStatusDto> {
    this.stopped = true;
    this.clearReconnectTimer();

    const currentSock = this.sock;
    this.sock = null;

    if (currentSock) {
      try {
        if (clearSession) {
          await currentSock.logout().catch(() => undefined);
        }
        await currentSock.end(undefined);
      } catch {
        // Ignorar errores al cerrar el socket
      }
    }

    if (clearSession) {
      fs.rmSync(this.authDir, { recursive: true, force: true });
      this.groups = [];
    }

    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    this.emitStatus();
    return this.getStatus();
  }

  async shutdown() {
    await this.disconnect(false);
  }

  async refreshGroups(): Promise<WhatsappGroupDto[]> {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('WhatsApp no está conectado. Vinculá tu sesión primero.');
    }

    const rawGroups = await this.sock.groupFetchAllParticipating();
    const list: WhatsappGroupDto[] = Object.values(rawGroups || {})
      .map((g) => ({
        id: g.id,
        subject: g.subject || 'Grupo sin nombre',
        participantsCount: Array.isArray(g.participants)
          ? g.participants.length
          : 0,
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject, 'es'));

    this.groups = list;

    if (this.config.selectedGroupId) {
      const updatedMatch = list.find(
        (g) => g.id === this.config.selectedGroupId,
      );
      if (updatedMatch && updatedMatch.subject !== this.config.selectedGroupName) {
        this.config.selectedGroupName = updatedMatch.subject;
        this.saveConfigToDisk(this.config);
      }
    }

    this.emitStatus();
    return list;
  }

  async sendAlertMessage(
    text: string,
    overrideGroupId?: string | null,
  ): Promise<{ groupId: string; sentAt: string }> {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('WhatsApp no está conectado.');
    }

    const targetGroupId = String(
      overrideGroupId || this.config.selectedGroupId || '',
    ).trim();
    if (!targetGroupId) {
      throw new Error(
        'No hay ningún grupo seleccionado para enviar alertas.',
      );
    }

    await this.sock.sendMessage(targetGroupId, { text });
    return {
      groupId: targetGroupId,
      sentAt: new Date().toISOString(),
    };
  }

  private async openSocket() {
    fs.mkdirSync(this.authDir, { recursive: true });

    if (this.sock) {
      try {
        await this.sock.end(undefined);
      } catch {
        // noop
      }
      this.sock = null;
    }

    this.status = 'connecting';
    this.lastError = null;
    this.emitStatus();

    try {
      const baileys = await this.loadBaileys();
      const { state, saveCreds } = await baileys.useMultiFileAuthState(
        this.authDir,
      );

      let version: BaileysTypes.WAVersion | undefined;
      try {
        const latest = await baileys.fetchLatestWaWebVersion();
        if (latest?.version) {
          version = latest.version;
        }
      } catch {
        // Fallback a la versión por defecto incluida en Baileys
      }

      const sock = baileys.makeWASocket({
        auth: state,
        version,
        logger: pino({ level: 'silent' }),
        browser: baileys.Browsers.ubuntu('VPS Monitor'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
      });

      this.sock = sock;

      sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
        } catch (err) {
          console.error('[WhatsApp] Error guardando credenciales:', err);
        }
      });

      sock.ev.on('connection.update', async (update) => {
        if (this.sock !== sock) return;

        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, {
              width: 280,
              margin: 2,
            });
            this.status = 'qr_ready';
            this.lastError = null;
            console.log(
              '[WhatsApp] Nuevo código QR generado. Esperando escaneo desde Configuración...',
            );
            this.emitStatus();
          } catch (err) {
            this.lastError =
              errorMessage(err, 'Error generando imagen del código QR');
            this.status = 'error';
            this.emitStatus();
          }
        }

        if (connection === 'open') {
          this.qrDataUrl = null;
          this.status = 'connected';
          this.lastError = null;
          this.connectedUser = {
            id: sock.user?.id || '',
            name: sock.user?.name || null,
            phone: extractPhoneFromJid(sock.user?.id),
          };
          console.log(
            `[WhatsApp] Conectado como ${this.connectedUser.name || this.connectedUser.phone || this.connectedUser.id}`,
          );
          this.emitStatus();

          try {
            await this.refreshGroups();
          } catch (err) {
            console.warn(
              '[WhatsApp] Conectado, pero falló la carga inicial de grupos:',
              errorMessage(err),
            );
          }
        }

        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
          const loggedOut =
            statusCode === baileys.DisconnectReason.loggedOut ||
            statusCode === baileys.DisconnectReason.forbidden;

          this.sock = null;
          this.qrDataUrl = null;
          this.connectedUser = null;

          if (this.stopped) {
            this.status = 'disconnected';
            this.emitStatus();
            return;
          }

          if (loggedOut) {
            fs.rmSync(this.authDir, { recursive: true, force: true });
            this.groups = [];
            this.status = 'disconnected';
            this.lastError =
              'La sesión de WhatsApp fue cerrada desde el teléfono. Generá un nuevo QR para vincularla.';
            console.warn('[WhatsApp] Sesión cerrada (loggedOut).');
            this.emitStatus();
            return;
          }

          const reasonMsg =
            (lastDisconnect?.error as Error | undefined)?.message ||
            `Desconectado (código ${statusCode ?? 'desconocido'})`;
          this.status = 'connecting';
          this.lastError = `${reasonMsg}. Reintentando conexión...`;
          console.warn(`[WhatsApp] Conexión cerrada: ${this.lastError}`);
          this.emitStatus();
          this.scheduleReconnect();
        }
      });
    } catch (err) {
      this.status = 'error';
      this.lastError =
        errorMessage(err, 'No se pudo inicializar el cliente de WhatsApp');
      console.error('[WhatsApp] Error al iniciar socket:', err);
      this.emitStatus();
    }
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        void this.connect();
      }
    }, 3000);
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private emitStatus() {
    if (this.io && this.io.sockets.sockets.size > 0) {
      this.io.emit('whatsapp:status', this.getStatus());
    }
  }

  private loadConfigFromDisk(): WhatsappAlertConfigDto {
    try {
      if (!fs.existsSync(this.configFilePath)) {
        return { ...DEFAULT_CONFIG };
      }
      const parsed = JSON.parse(fs.readFileSync(this.configFilePath, 'utf8'));
      return {
        alertsEnabled: Boolean(parsed?.alertsEnabled),
        selectedGroupId: parsed?.selectedGroupId
          ? String(parsed.selectedGroupId)
          : null,
        selectedGroupName: parsed?.selectedGroupName
          ? String(parsed.selectedGroupName)
          : null,
        updatedAt: parsed?.updatedAt ? String(parsed.updatedAt) : null,
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  private saveConfigToDisk(config: WhatsappAlertConfigDto) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(
      this.configFilePath,
      JSON.stringify(config, null, 2),
      'utf8',
    );
  }
}
