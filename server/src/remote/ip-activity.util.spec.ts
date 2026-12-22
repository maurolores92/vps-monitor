import { fetchIpActivity } from './ip-activity.util';

const row = (over: Record<string, unknown>) => ({
  ipAddress: '1.2.3.4',
  eventType: 'HTTP_4XX',
  method: 'GET',
  path: '/.env',
  statusCode: 404,
  createdAt: '2026-12-21T10:00:00.000Z',
  ...over,
});

describe('fetchIpActivity', () => {
  it('agrupa las URLs, cuenta logins y descarta otras IPs que contienen el texto', async () => {
    const proxyGet = jest.fn().mockResolvedValue({
      data: [
        row({ createdAt: '2026-12-21T10:05:00.000Z', path: '/.env?x=1', statusCode: 403 }),
        row({}),
        row({ ipAddress: '11.2.3.45', path: '/ajena' }),
        row({ eventType: 'LOGIN_FAILED', method: 'POST', path: '/api/auth/login', statusCode: 401, usernameAttempted: 'root' }),
      ],
    });

    const activity = await fetchIpActivity({ proxyGet } as any, '1.2.3.4');

    expect(activity.total).toBe(3);
    expect(activity.truncated).toBe(false);
    expect(activity.urls[0]).toEqual({
      path: '/.env',
      methods: ['GET'],
      statusCodes: [403, 404],
      count: 2,
      lastSeenAt: '2026-12-21T10:05:00.000Z',
    });
    expect(activity.urls.some((u) => u.path === '/ajena')).toBe(false);
    expect(activity.loginFailedCount).toBe(1);
    expect(activity.usernames).toEqual(['root']);
    expect(activity.firstSeenAt).toBe('2026-12-21T10:00:00.000Z');
  });

  it('corta en 1000 registros y avisa que hay más', async () => {
    const proxyGet = jest.fn().mockResolvedValue({ data: Array.from({ length: 200 }, () => row({})) });
    const activity = await fetchIpActivity({ proxyGet } as any, '1.2.3.4');
    expect(proxyGet).toHaveBeenCalledTimes(5);
    expect(activity.total).toBe(1000);
    expect(activity.truncated).toBe(true);
  });

  it('sin registros devuelve un resumen vacío', async () => {
    const activity = await fetchIpActivity({ proxyGet: async () => ({ data: [] }) } as any, '1.2.3.4');
    expect(activity).toMatchObject({ total: 0, urls: [], recent: [], lastSeenAt: null });
  });
});
