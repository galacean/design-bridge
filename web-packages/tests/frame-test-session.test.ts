import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrameTestSession, frameTestPages, getFrameTestExitCode } from '../scripts/frame-test-session.mjs';

const passed = { status: 'completed', total: 2, passed: 2, failed: 0, skipped: 0 };

afterEach(() => vi.useRealTimers());

describe('frame test command results', () => {
  it('waits for all three suites even when an earlier suite fails', () => {
    const failed = { ...passed, passed: 1, failed: 1 };

    expect(getFrameTestExitCode([])).toBeNull();
    expect(getFrameTestExitCode([failed, { ...passed, status: 'running' }])).toBeNull();
    expect(getFrameTestExitCode([failed, passed, passed])).toBe(1);
    expect(getFrameTestExitCode([passed, passed, passed])).toBe(0);
  });

  it.each([
    { ...passed, total: 0, passed: 0 },
    { ...passed, status: 'error' },
    { ...passed, passed: 1, skipped: 1 },
    { ...passed, passed: 1 },
  ])('fails empty, errored, skipped, or incomplete runs: %j', result => {
    expect(getFrameTestExitCode([result, passed, passed])).toBe(1);
  });

  it('rejects malformed progress', () => {
    expect(() => getFrameTestExitCode({})).toThrow('Invalid frame test progress');
    expect(() => getFrameTestExitCode([{ ...passed, passed: -1 }])).toThrow('Invalid frame test progress');
  });

  it('collects independent pages out of order and ignores duplicate completion reports', async () => {
    const onProgress = vi.fn();
    const session = createFrameTestSession({ onProgress });
    const settled = vi.fn();

    void session.result.then(settled, () => undefined);
    let handle: (request: IncomingMessage, response: ServerResponse, next: () => void) => Promise<void>;

    session.plugin.configureServer({
      middlewares: { use: (middleware: typeof handle) => { handle = middleware; } },
    });
    const server = createServer((request, response) => {
      void handle(request, response, () => response.writeHead(404).end());
    });

    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();

      if (address == null || typeof address === 'string') { throw new Error('Missing test server address'); }
      const base = `http://127.0.0.1:${address.port}`;
      const endpoint = `/__frame-tests/${session.run}`;
      const post = (target: string, suite: string, progress: unknown) => fetch(`${base}${target}`, {
        method: 'POST', body: JSON.stringify({ suite, progress }),
      });

      expect((await post('/__frame-tests/another-run', frameTestPages[0].path, passed)).status).toBe(404);
      expect((await post(endpoint, '/unknown', passed)).status).toBe(400);
      expect((await post(endpoint, frameTestPages[0].path, {})).status).toBe(400);
      expect((await post(endpoint, frameTestPages[2].path, passed)).status).toBe(204);
      expect((await post(endpoint, frameTestPages[2].path, passed)).status).toBe(204);
      expect(onProgress).toHaveBeenCalledOnce();
      expect((await post(endpoint, frameTestPages[0].path, passed)).status).toBe(204);
      expect(settled).not.toHaveBeenCalled();
      expect((await post(endpoint, frameTestPages[1].path, passed)).status).toBe(204);
      await expect(session.result).resolves.toBe(0);
    } finally {
      session.cancel(new Error('Test finished'));
      if (server.listening) {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      }
    }
  });

  it('fails pages that never report progress', async () => {
    vi.useFakeTimers();
    const onProgress = vi.fn();
    const session = createFrameTestSession({ onProgress, timeout: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    await expect(session.result).resolves.toBe(1);
    expect(onProgress).toHaveBeenLastCalledWith(Array.from({ length: 3 }, () => expect.objectContaining({
      status: 'error', error: 'Frame test page stopped reporting progress.',
    })));
  });
});
