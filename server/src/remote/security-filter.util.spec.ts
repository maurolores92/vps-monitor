import {
  DEFAULT_IGNORED_4XX_PATHS,
  fetchFilteredRemoteSecurityLogs,
  isIgnoredSecurityLog,
  normalizeIgnoredPathRules,
} from './security-filter.util';
import { readRows } from './security-records';
import type { QueryParams, SecurityLog } from './security-records';

describe('security-filter.util', () => {
  it('ignores 404 image/asset requests matching prefix or extension rules, never 5xx', () => {
    expect(
      isIgnoredSecurityLog(
        {
          statusCode: 404,
          path: '/api/images/models/325%20-%20HP%20-%20PAGEWIDE.png',
        },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(true);

    expect(
      isIgnoredSecurityLog(
        {
          statusCode: 404,
          path: '/favicon.ico?v=2',
        },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(true);

    expect(
      isIgnoredSecurityLog(
        {
          statusCode: 404,
          path: '/wp-login.php',
        },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(false);

    // Exact matches for '/', '/api', '/api/auth/me', '/robots.txt' must NOT hide other routes
    expect(
      isIgnoredSecurityLog({ statusCode: 404, path: '/' }, DEFAULT_IGNORED_4XX_PATHS),
    ).toBe(true);
    expect(
      isIgnoredSecurityLog({ statusCode: 404, path: '/api' }, DEFAULT_IGNORED_4XX_PATHS),
    ).toBe(true);
    expect(
      isIgnoredSecurityLog(
        { statusCode: 401, path: '/api/auth/me' },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(true);
    expect(
      isIgnoredSecurityLog(
        { statusCode: 401, path: '/api/notifications/unread-count' },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(true);
    expect(
      isIgnoredSecurityLog(
        { statusCode: 500, path: '/api/notifications/unread-count' },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(false);
    expect(
      isIgnoredSecurityLog(
        { statusCode: 401, path: '/api/auth/login' },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(false);
    expect(
      isIgnoredSecurityLog(
        { statusCode: 401, path: '/api/clients?page=0' },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(false);

    // Never hide 5xx even on image paths
    expect(
      isIgnoredSecurityLog(
        {
          statusCode: 500,
          path: '/api/images/models/test.png',
        },
        DEFAULT_IGNORED_4XX_PATHS,
      ),
    ).toBe(false);
  });

  it('normalizes comma/newline/semicolon path rules cleanly', () => {
    expect(
      normalizeIgnoredPathRules(' /API/Images/ , .PNG ; /api/auth/me \n .png '),
    ).toEqual(['/api/images/', '.png', '/api/auth/me']);
  });

  it('refills remote security log pages cleanly when noisy 404 images are filtered out', async () => {
    const allRows = [
      { id: 10, statusCode: 404, path: '/api/images/models/1.png' },
      { id: 9, statusCode: 404, path: '/api/images/models/2.png' },
      { id: 8, statusCode: 404, path: '/wp-login.php' },
      { id: 7, statusCode: 404, path: '/api/images/models/3.png' },
      { id: 6, statusCode: 500, path: '/api/orders' },
      { id: 5, statusCode: 401, path: '/api/auth/login' },
    ];

    const fetchPage = jest.fn(async (q: QueryParams) => {
      const page = Number(q.page || 0);
      const pageSize = Number(q.pageSize || 25);
      const start = page * pageSize;
      return {
        data: allRows.slice(start, start + pageSize),
        total: allRows.length,
        summary: { errors4xx24h: 5, errors5xx24h: 1 },
      };
    });

    const result = await fetchFilteredRemoteSecurityLogs(
      fetchPage,
      { page: 0, pageSize: 2, statusGroup: 'ERRORS' },
      DEFAULT_IGNORED_4XX_PATHS,
    );

    expect(readRows<SecurityLog>(result).map((r) => r.id)).toEqual([8, 6]);
    expect(result.total).toBe(3);
    expect(result.hiddenIgnoredCount).toBe(3);
    expect(result.summary).toEqual({ errors4xx24h: 5, errors5xx24h: 1 });
  });
});
