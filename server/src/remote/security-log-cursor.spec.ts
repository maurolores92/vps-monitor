import { createCursorState, fetchSecurityLogBatch } from './security-log-cursor';

const log = (id: number, statusCode = 200) => ({ id, statusCode });

describe('fetchSecurityLogBatch', () => {
  it('initializes the cursor from the latest logs without paging', async () => {
    const state = createCursorState();
    const proxyGet = jest.fn().mockResolvedValue({ data: [log(50), log(48, 500)], summary: { x: 1 } });

    const batch = await fetchSecurityLogBatch(proxyGet, state);

    expect(state.lastSeenId).toBe(50);
    expect(batch.errorLogs).toHaveLength(1);
    expect(batch.summary).toEqual({ x: 1 });
    expect(proxyGet).toHaveBeenCalledTimes(1);
  });

  it('pages through every new log since the cursor (no events lost in bursts)', async () => {
    const state = { lastSeenId: 100, cursorSupported: true };
    const page1 = Array.from({ length: 100 }, (_, i) => log(101 + i, 404));
    const page2 = [log(201, 500), log(202)];
    const proxyGet = jest
      .fn()
      .mockResolvedValueOnce({ data: page1, summary: { s: 1 } })
      .mockResolvedValueOnce({ data: page2 });

    const batch = await fetchSecurityLogBatch(proxyGet, state);

    expect(batch.recentLogs).toHaveLength(102);
    expect(batch.clientErrorLogs).toHaveLength(100);
    expect(batch.errorLogs).toHaveLength(1);
    expect(state.lastSeenId).toBe(202);
    expect(proxyGet.mock.calls[1][0]).toMatchObject({ sinceId: 200, skipSummary: 'true' });
  });

  it('falls back to legacy mode when the backend rejects sinceId (HTTP 400)', async () => {
    const state = { lastSeenId: 10, cursorSupported: null };
    const proxyGet = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('bad'), { statusCode: 400 }))
      .mockResolvedValue({ data: [log(11, 500)] });

    const batch = await fetchSecurityLogBatch(proxyGet, state);

    expect(state.cursorSupported).toBe(false);
    expect(batch.mode).toBe('legacy');
    expect(proxyGet).toHaveBeenCalledTimes(4);
  });

  it('detects a backend that ignores sinceId and switches to legacy', async () => {
    const state = { lastSeenId: 10, cursorSupported: null };
    const proxyGet = jest.fn().mockResolvedValue({ data: [log(12), log(9)] });

    const batch = await fetchSecurityLogBatch(proxyGet, state);

    expect(state.cursorSupported).toBe(false);
    expect(batch.recentLogs.map((l) => l.id)).toEqual([12]);
  });
});
