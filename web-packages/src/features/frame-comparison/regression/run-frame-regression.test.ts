import { afterEach, describe, expect, it, vi } from 'vitest';
import { runFrameRegression } from './run-frame-regression';
import type { FrameRegressionProgress } from './frame-regression-progress';

function createEnvironment() {
  const instances: FakeMocha[] = [];

  class FakeMocha {
    listeners = new Map<string, () => void>();
    suite = { suites: [], emit: vi.fn(), timeout: vi.fn(), slow: vi.fn() };
    abort = vi.fn();
    dispose = vi.fn();
    reporter = vi.fn();
    run = vi.fn(() => ({
      abort: this.abort,
      on: (event: string, listener: () => void) => { this.listeners.set(event, listener); },
    }));

    constructor() {
      instances.push(this);
    }
  }

  const previous = { dispose: vi.fn() };

  vi.stubGlobal('window', { Mocha: FakeMocha, mocha: previous });

  return {
    instances, previous,
    mochaRoot: { innerHTML: 'old report' } as HTMLElement,
    galleryRoot: { innerHTML: 'old gallery' } as HTMLElement,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('frame regression lifecycle', () => {
  it('replaces the previous suite and report when another regression page starts', async () => {
    const environment = createEnvironment();
    const registerSuite = vi.fn().mockResolvedValue(2);
    const first = await runFrameRegression({ ...environment, registerSuite });

    expect(environment.previous.dispose).toHaveBeenCalledOnce();
    expect(environment.mochaRoot.innerHTML).toBe('');
    expect(environment.galleryRoot.innerHTML).toBe('');
    expect(first.fixtureCount).toBe(2);
    expect(environment.instances[0].run).toHaveBeenCalledOnce();
    first.stop();
    expect(environment.instances[0].abort).toHaveBeenCalledOnce();

    await runFrameRegression({ ...environment, registerSuite });
    expect(environment.instances[0].dispose).toHaveBeenCalledOnce();
    expect(environment.instances).toHaveLength(2);
    expect(environment.instances[1].run).toHaveBeenCalledOnce();
  });

  it('does not start rendering if the page leaves while fixtures are loading', async () => {
    const environment = createEnvironment();
    const controller = new AbortController();
    let finishLoading: (count: number) => void = () => undefined;
    const registration = new Promise<number>(resolve => { finishLoading = resolve; });
    const registerSuite = vi.fn(() => registration);
    const pending = runFrameRegression({ ...environment, registerSuite, signal: controller.signal });

    expect(registerSuite).toHaveBeenCalledWith(environment.galleryRoot, { signal: controller.signal });
    controller.abort();
    finishLoading(3);
    const session = await pending;

    expect(environment.instances[0].run).not.toHaveBeenCalled();
    session.stop();
    expect(environment.instances[0].abort).not.toHaveBeenCalled();
  });

  it('reports failures and skips while waiting for the runner end event', async () => {
    const environment = createEnvironment();
    const updates: FrameRegressionProgress[] = [];

    await runFrameRegression({
      ...environment, registerSuite: async () => 3,
      onProgress: progress => updates.push(progress),
    });
    const listeners = environment.instances[0].listeners;

    listeners.get('pass')?.();
    listeners.get('fail')?.();
    listeners.get('pending')?.();
    expect(updates.at(-1)).toEqual({ status: 'running', total: 3, passed: 1, failed: 1, skipped: 1 });
    listeners.get('end')?.();
    expect(updates.at(-1)?.status).toBe('completed');
    expect(updates[0]).toEqual({ status: 'running', total: 3, passed: 0, failed: 0, skipped: 0 });
  });

  it('reports an empty selection as an error instead of a successful run', async () => {
    const environment = createEnvironment();
    const onProgress = vi.fn();

    await runFrameRegression({ ...environment, registerSuite: async () => 0, onProgress });
    environment.instances[0].listeners.get('end')?.();
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error', total: 0 }));
  });

  it('ignores late completion events from a stopped session', async () => {
    const environment = createEnvironment();
    const onProgress = vi.fn();
    const session = await runFrameRegression({ ...environment, registerSuite: async () => 1, onProgress });

    session.stop();
    environment.instances[0].listeners.get('pass')?.();
    environment.instances[0].listeners.get('end')?.();
    expect(onProgress).toHaveBeenCalledOnce();
  });
});
