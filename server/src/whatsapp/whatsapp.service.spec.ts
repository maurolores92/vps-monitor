import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { WhatsappService } from './whatsapp.service';

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 5000,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Condition not met within ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('WhatsappService', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-wa-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('persists selected group and alertsEnabled across restarts', () => {
    const service1 = new WhatsappService(tmpDir);
    const saved = service1.updateConfig({
      alertsEnabled: true,
      selectedGroupId: '120363000000000@g.us',
      selectedGroupName: 'Alertas VPS Tienda',
    });

    expect(saved.alertsEnabled).toBe(true);
    expect(saved.selectedGroupId).toBe('120363000000000@g.us');
    expect(saved.selectedGroupName).toBe('Alertas VPS Tienda');

    const service2 = new WhatsappService(tmpDir);
    expect(service2.getConfig()).toMatchObject({
      alertsEnabled: true,
      selectedGroupId: '120363000000000@g.us',
      selectedGroupName: 'Alertas VPS Tienda',
    });
  });

  it('rejects non-group JIDs when updating config', () => {
    const service = new WhatsappService(tmpDir);
    expect(() =>
      service.updateConfig({
        selectedGroupId: '5491112345678@s.whatsapp.net',
      }),
    ).toThrow('@g.us');
  });

  it('generates QR code, connects, lists groups, and sends test alert via Baileys mock', async () => {
    const ev = new EventEmitter();
    const sentMessages: Array<{ jid: string; content: { text?: string } }> = [];
    const mockSock = {
      ev,
      user: { id: '5491112345678:1@s.whatsapp.net', name: 'Cuenta Admin' },
      groupFetchAllParticipating: jest.fn().mockResolvedValue({
        '120363111@g.us': {
          id: '120363111@g.us',
          subject: 'Soporte Tienda',
          participants: [{}, {}, {}],
        },
        '120363222@g.us': {
          id: '120363222@g.us',
          subject: 'Alertas Servidores',
          participants: [{}, {}],
        },
      }),
      sendMessage: jest.fn(async (jid: string, content: { text?: string }) => {
        sentMessages.push({ jid, content });
      }),
      end: jest.fn(),
      logout: jest.fn(),
    };

    const mockBaileysLoader = jest.fn().mockResolvedValue({
      useMultiFileAuthState: jest.fn().mockResolvedValue({
        state: {},
        saveCreds: jest.fn(),
      }),
      fetchLatestWaWebVersion: jest
        .fn()
        .mockResolvedValue({ version: [2, 3000, 1] }),
      makeWASocket: jest.fn(() => mockSock),
      Browsers: { ubuntu: () => ['Ubuntu', 'Chrome', '22.04'] },
      DisconnectReason: { loggedOut: 401, forbidden: 403 },
    });

    const service = new WhatsappService(tmpDir, mockBaileysLoader);
    try {
      await service.connect();

      ev.emit('connection.update', { qr: 'mock-qr-payload' });
      await waitForCondition(() => service.getStatus().status === 'qr_ready');

      expect(service.getStatus().status).toBe('qr_ready');
      expect(service.getStatus().qrDataUrl).toMatch(/^data:image\/png;base64,/);

      ev.emit('connection.update', { connection: 'open' });
      await waitForCondition(
        () =>
          service.getStatus().status === 'connected' &&
          service.getStatus().groups.length === 2,
      );

      const st = service.getStatus();
      expect(st.status).toBe('connected');
      expect(st.qrDataUrl).toBeNull();
      expect(st.connectedUser).toEqual({
        id: '5491112345678:1@s.whatsapp.net',
        name: 'Cuenta Admin',
        phone: '5491112345678',
      });
      expect(st.groups).toEqual([
        {
          id: '120363222@g.us',
          subject: 'Alertas Servidores',
          participantsCount: 2,
        },
        {
          id: '120363111@g.us',
          subject: 'Soporte Tienda',
          participantsCount: 3,
        },
      ]);

      service.updateConfig({
        alertsEnabled: true,
        selectedGroupId: '120363222@g.us',
      });
      expect(service.getConfig().selectedGroupName).toBe('Alertas Servidores');

      await service.sendAlertMessage('Alerta de prueba');
      expect(sentMessages).toEqual([
        { jid: '120363222@g.us', content: { text: 'Alerta de prueba' } },
      ]);
    } finally {
      await service.shutdown();
    }
  });
});
