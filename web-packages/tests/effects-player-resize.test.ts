import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Player } from '@galacean/effects';
import { useDebouncedFitSize } from '../src/components/use-debounced-fit-size';
import { resizeEffectsPlayer, useEffectsPlayerResize } from '../src/features/ge-preview/resize-effects-player';

interface EffectRecord {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

const hooks = vi.hoisted(() => {
  const stateCells: unknown[] = [];
  const refCells: Array<{ current: unknown }> = [];
  const effectCells: EffectRecord[] = [];
  const pendingEffects: Array<{ index: number; callback: () => (() => void) | void; deps?: readonly unknown[] }> = [];
  let stateCursor = 0;
  let refCursor = 0;
  let effectCursor = 0;

  function depsChanged(prev?: readonly unknown[], next?: readonly unknown[]): boolean {
    return prev == null || next == null || prev.length !== next.length ||
      next.some((item, idx) => !Object.is(item, prev[idx]));
  }

  return {
    useState<T>(initial: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void] {
      const index = stateCursor++;

      if (!(index in stateCells)) {
        stateCells[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }

      return [stateCells[index] as T, value => {
        stateCells[index] = typeof value === 'function'
          ? (value as (previous: T) => T)(stateCells[index] as T)
          : value;
      }];
    },
    useRef<T>(initial: T): { current: T } {
      const index = refCursor++;

      if (!(index in refCells)) {
        refCells[index] = { current: initial };
      }

      return refCells[index] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(callback: T): T {
      return callback;
    },
    useEffect(callback: () => (() => void) | void, deps?: readonly unknown[]) {
      const index = effectCursor++;

      if (effectCells[index] == null || depsChanged(effectCells[index].deps, deps)) {
        pendingEffects.push({ index, callback, deps });
      }
    },
    beginRender() {
      stateCursor = 0;
      refCursor = 0;
      effectCursor = 0;
      pendingEffects.length = 0;
    },
    flushEffects() {
      for (const effect of pendingEffects.splice(0)) {
        if (typeof effectCells[effect.index]?.cleanup === 'function') {
          (effectCells[effect.index].cleanup as () => void)();
        }
        effectCells[effect.index] = { deps: effect.deps, cleanup: effect.callback() };
      }
    },
    reset() {
      for (const effect of effectCells) {
        if (typeof effect?.cleanup === 'function') {
          effect.cleanup();
        }
      }
      stateCells.length = 0;
      refCells.length = 0;
      effectCells.length = 0;
      pendingEffects.length = 0;
      stateCursor = 0;
      refCursor = 0;
      effectCursor = 0;
    },
  };
});

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useCallback: hooks.useCallback,
  useEffect: hooks.useEffect,
  useLayoutEffect: hooks.useEffect,
}));

interface FakeObserverEntry {
  callback: ResizeObserverCallback;
  disconnected: boolean;
}

function stubEnvironment(options?: {
  clientWidth?: number;
  clientHeight?: number;
  paddingLeft?: number;
  paddingRight?: number;
}) {
  const paddingLeft = options?.paddingLeft ?? 0;
  const paddingRight = options?.paddingRight ?? 0;
  const observers: FakeObserverEntry[] = [];
  const container = {
    clientWidth: options?.clientWidth ?? 400,
    clientHeight: options?.clientHeight ?? 300,
  } as unknown as HTMLDivElement;

  vi.stubGlobal('window', {
    getComputedStyle: () => ({ paddingLeft: `${paddingLeft}px`, paddingRight: `${paddingRight}px` }),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });
  vi.stubGlobal('ResizeObserver', class {
    private readonly entry: FakeObserverEntry;
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, disconnected: false };
    }
    observe() {
      observers.push(this.entry);
    }
    disconnect() {
      this.entry.disconnected = true;
    }
  });

  return {
    container,
    observers,
    triggerObservers() {
      for (const obs of observers) {
        if (!obs.disconnected) {
          obs.callback([], obs as unknown as ResizeObserver);
        }
      }
    },
  };
}

describe('resizeEffectsPlayer & useEffectsPlayerResize', () => {
  beforeEach(() => hooks.reset());
  afterEach(() => {
    hooks.reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('skips collapsed containers and resizes on both collapse recovery and non-zero dimension changes', () => {
    const resize = vi.fn();
    const player = { resize } as unknown as Player;
    const env = stubEnvironment({ clientWidth: 0, clientHeight: 0 });
    const playerRef = { current: player };
    const containerRef = { current: env.container };

    resizeEffectsPlayer(player, env.container);
    expect(resize).not.toHaveBeenCalled();

    hooks.beginRender();
    useEffectsPlayerResize(playerRef, containerRef, 320, 180);
    hooks.flushEffects();
    expect(resize).not.toHaveBeenCalled();

    // Recovering 0x0 -> 220x124 triggers resize()
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 220;
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 124;
    env.triggerObservers();
    expect(resize).toHaveBeenCalledTimes(1);

    // Subsequent non-zero container resize 220x124 -> 360x203 also triggers resize(), unchanged dims are no-ops
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 360;
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 203;
    env.triggerObservers();
    env.triggerObservers();
    expect(resize).toHaveBeenCalledTimes(2);

    // Prop-driven width/height update resizes once and updates lastSizeRef so observer doesn't double-fire
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 400;
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 225;
    hooks.beginRender();
    useEffectsPlayerResize(playerRef, containerRef, 400, 225);
    hooks.flushEffects();
    env.triggerObservers();
    expect(resize).toHaveBeenCalledTimes(3);

    // Non-zero -> collapsed -> recovered back to same size still triggers resize()
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 0;
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 0;
    env.triggerObservers();
    expect(resize).toHaveBeenCalledTimes(3);
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 400;
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 225;
    env.triggerObservers();
    expect(resize).toHaveBeenCalledTimes(4);

    hooks.reset();
    expect(env.observers[0]?.disconnected).toBe(true);
  });

  it('avoids duplicate resize on initial non-zero mount and synchronizes returned syncPlayerSize with observer', () => {
    const resize = vi.fn();
    const player = { resize } as unknown as Player;
    const env = stubEnvironment({ clientWidth: 400, clientHeight: 300 });
    const playerRef = { current: player };
    const containerRef = { current: env.container };

    hooks.beginRender();
    const { markPlayerMounted, syncPlayerSize } = useEffectsPlayerResize(playerRef, containerRef, 400, 300);

    hooks.flushEffects();

    // Constructor already sized the player for 400x300; neither mount effect nor unchanged sync should duplicate resize().
    expect(resize).not.toHaveBeenCalled();
    syncPlayerSize();
    env.triggerObservers();
    expect(resize).not.toHaveBeenCalled();

    // Async size change caught by syncPlayerSize() updates lastSizeRef so observer doesn't double-fire.
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 320;
    (env.container as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 240;
    syncPlayerSize();
    env.triggerObservers();
    expect(resize).toHaveBeenCalledTimes(1);

    // Replacing the player instance and calling markPlayerMounted records initial size without duplicate resize.
    const nextResize = vi.fn();
    const nextPlayer = { resize: nextResize } as unknown as Player;

    playerRef.current = nextPlayer;
    markPlayerMounted(nextPlayer);
    env.triggerObservers();
    expect(nextResize).not.toHaveBeenCalled();
  });
});

describe('useDebouncedFitSize', () => {
  beforeEach(() => hooks.reset());
  afterEach(() => {
    hooks.reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('commits collapse recovery without a 180ms full-width flash, debounces drags, and clears timers', () => {
    vi.useFakeTimers();
    const env = stubEnvironment({ clientWidth: 0, paddingLeft: 10, paddingRight: 10 });
    const ref = { current: env.container };

    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 320, height: 160 });
    hooks.flushEffects();

    // Hidden -> narrow (220px clientWidth - 20px padding = 200px) commits synchronously on observer callback
    (env.container as unknown as { clientWidth: number }).clientWidth = 220;
    env.triggerObservers();
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 200, height: 100 });

    // Source aspect-ratio change flushes layout effect, cancels pending debounce timers, and updates immediately
    (env.container as unknown as { clientWidth: number }).clientWidth = 180;
    env.triggerObservers();
    expect(vi.getTimerCount()).toBe(1);
    (env.container as unknown as { clientWidth: number }).clientWidth = 220;
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 320, true, 150)).toEqual({ width: 200, height: 200 });
    hooks.flushEffects();
    expect(vi.getTimerCount()).toBe(0);

    // Disabling resets stale availableWidth so re-enabling does not flash old width
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, false, 150)).toEqual({ width: 320, height: 160 });
    hooks.flushEffects();
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 320, height: 160 });
    hooks.flushEffects();
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 200, height: 100 });

    // Rapid drag events coalesce onto the final width after 150ms
    (env.container as unknown as { clientWidth: number }).clientWidth = 180;
    env.triggerObservers();
    vi.advanceTimersByTime(100);
    (env.container as unknown as { clientWidth: number }).clientWidth = 140;
    env.triggerObservers();
    vi.advanceTimersByTime(100);
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 200, height: 100 });

    vi.advanceTimersByTime(60);
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 120, height: 60 });

    // Visible -> collapsed (clientWidth <= padding) -> recovered commits synchronously on reveal
    (env.container as unknown as { clientWidth: number }).clientWidth = 20;
    env.triggerObservers();
    vi.advanceTimersByTime(160);
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 320, height: 160 });
    (env.container as unknown as { clientWidth: number }).clientWidth = 180;
    env.triggerObservers();
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 160, height: 80 });

    // Unmount cancels pending debounce timer so advancing timers does not mutate committed state
    (env.container as unknown as { clientWidth: number }).clientWidth = 120;
    env.triggerObservers();
    const getPendingTimers = () => vi.getTimerCount();

    expect(getPendingTimers()).toBe(1);
    hooks.reset();
    expect(env.observers[0]?.disconnected).toBe(true);
    expect(getPendingTimers()).toBe(0);
  });
});
