import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startFrameRegressionReporting, type FrameRegressionProgress } from './frame-regression-progress';

const completed: FrameRegressionProgress = { status: 'completed', total: 1, passed: 1, failed: 0, skipped: 0 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {
    location: { search: '?run=test-session', pathname: '/ge-auto-frame-test' },
    setTimeout, clearTimeout,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('independent frame page reporting', () => {
  it('does not contact the command when a page is opened directly', () => {
    window.location.search = '';
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);
    const stop = startFrameRegressionReporting(() => completed, vi.fn());

    expect(fetchMock).not.toHaveBeenCalled();
    stop();
  });

  it('sends the final result when a suite finishes while an earlier report is in flight', async () => {
    let progress: FrameRegressionProgress = { ...completed, status: 'running', passed: 0 };
    let finishRequest: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn()
      .mockReturnValueOnce(new Promise<Response>(resolve => { finishRequest = resolve; }))
      .mockResolvedValue(new Response(null, { status: 204 }));

    vi.stubGlobal('fetch', fetchMock);
    const stop = startFrameRegressionReporting(() => progress, vi.fn());

    progress = completed;
    finishRequest(new Response(null, { status: 204 }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenLastCalledWith('/__frame-tests/test-session', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ suite: '/ge-auto-frame-test', progress: completed }),
    }));
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });

  it('retries a failed final report and clears the connection error after success', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 204 }));
    const onError = vi.fn();

    vi.stubGlobal('fetch', fetchMock);
    const stop = startFrameRegressionReporting(() => completed, onError);

    await vi.advanceTimersByTimeAsync(2000);
    expect(onError).toHaveBeenCalledWith('命令连接失败：HTTP 503');
    expect(onError).toHaveBeenLastCalledWith('');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    stop();
  });

  it('stops reporting when the page leaves during a request', async () => {
    let finishRequest: (response: Response) => void = () => undefined;
    const fetchMock = vi.fn(() => new Promise<Response>(resolve => { finishRequest = resolve; }));
    const onError = vi.fn();

    vi.stubGlobal('fetch', fetchMock);
    const stop = startFrameRegressionReporting(() => ({ ...completed, status: 'running' }), onError);

    stop();
    finishRequest(new Response(null, { status: 204 }));
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });
});
