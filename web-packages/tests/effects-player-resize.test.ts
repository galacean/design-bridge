import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { spec } from '@galacean/effects';
import EffectsPlayer from '../src/features/ge-preview/effects-player';
import PlayerPanel from '../src/pages/figma2ge/components/player-panel';
import { useDebouncedFitSize } from '../src/components/use-debounced-fit-size';

interface EffectRecord {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

interface PendingEffect {
  index: number;
  callback: () => (() => void) | void;
  deps: readonly unknown[] | undefined;
}

const hooks = vi.hoisted(() => {
  const stateCells: unknown[] = [];
  const refCells: Array<{ current: unknown }> = [];
  const effectCells: EffectRecord[] = [];
  const pendingEffects: PendingEffect[] = [];
  let stateCursor = 0;
  let refCursor = 0;
  let effectCursor = 0;

  function depsChanged(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
    if (prev == null || next == null || prev.length !== next.length) {
      return true;
    }

    return next.some((item, index) => !Object.is(item, prev[index]));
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
    useEffect(callback: () => (() => void) | void, deps?: readonly unknown[]) {
      const index = effectCursor++;
      const previous = effectCells[index];

      if (previous == null || depsChanged(previous.deps, deps)) {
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
        const previous = effectCells[effect.index];

        if (typeof previous?.cleanup === 'function') {
          previous.cleanup();
        }
        effectCells[effect.index] = {
          deps: effect.deps,
          cleanup: effect.callback(),
        };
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

const playerMocks = vi.hoisted(() => {
  const resize = vi.fn();
  const dispose = vi.fn();
  const play = vi.fn();
  const loadScene = vi.fn(async () => ({}));
  const assetLoadScene = vi.fn(async (data: unknown) => data);

  class MockPlayer {
    renderer = {};
    resize = resize;
    dispose = dispose;
    play = play;
    pause = vi.fn();
    resume = vi.fn(async () => undefined);
    gotoAndPlay = vi.fn();
    setSpeed = vi.fn();
    loadScene = loadScene;
  }

  class MockAssetManager {
    loadScene = assetLoadScene;
  }

  return { MockPlayer, MockAssetManager, resize, dispose, play, loadScene, assetLoadScene };
});

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useState: hooks.useState,
  useRef: hooks.useRef,
  useEffect: hooks.useEffect,
}));
vi.mock('../src/features/ge-runtime/register-plugins', () => ({}));
vi.mock('@galacean/effects', () => ({
  Player: playerMocks.MockPlayer,
  AssetManager: playerMocks.MockAssetManager,
}));

interface FakeObserverEntry {
  target: Element;
  callback: ResizeObserverCallback;
  disconnected: boolean;
}

function stubEnvironment(options?: {
  clientWidth?: number;
  paddingLeft?: number;
  paddingRight?: number;
  withResizeObserver?: boolean;
}) {
  const clientWidth = options?.clientWidth ?? 400;
  const paddingLeft = options?.paddingLeft ?? 0;
  const paddingRight = options?.paddingRight ?? 0;
  const observers: FakeObserverEntry[] = [];
  const fakeWindow = {
    devicePixelRatio: 2,
    getComputedStyle: () => ({ paddingLeft: `${paddingLeft}px`, paddingRight: `${paddingRight}px` }),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };

  vi.stubGlobal('window', fakeWindow);

  if (options?.withResizeObserver === true) {
    class FakeResizeObserver {
      private entry: FakeObserverEntry | null = null;
      private readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe(target: Element) {
        this.entry = { target, callback: this.callback, disconnected: false };
        observers.push(this.entry);
      }

      unobserve() { /* no-op */ }

      disconnect() {
        if (this.entry != null) {
          this.entry.disconnected = true;
        }
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  }

  return {
    container: { clientWidth, clientHeight: 200 } as unknown as HTMLDivElement,
    observers,
    triggerObservers(target?: Element) {
      for (const entry of observers) {
        if (!entry.disconnected && (target == null || entry.target === target)) {
          entry.callback([], {} as ResizeObserver);
        }
      }
    },
  };
}

function collectElementRefs(node: unknown, out: Array<{ current: unknown }> = []): Array<{ current: unknown }> {
  if (node == null || typeof node !== 'object') {
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectElementRefs(child, out);
    }

    return out;
  }
  const el = node as ReactElement<{ children?: unknown; ref?: { current: unknown } }>;
  const ref = el.props?.ref;

  if (ref != null && typeof ref === 'object' && 'current' in ref) {
    out.push(ref);
  }
  if (el.props?.children != null) {
    collectElementRefs(el.props.children, out);
  }

  return out;
}

beforeEach(() => {
  hooks.reset();
  playerMocks.resize.mockClear();
  playerMocks.dispose.mockClear();
  playerMocks.loadScene.mockClear();
  playerMocks.assetLoadScene.mockClear();
  vi.unstubAllGlobals();
});

afterEach(() => {
  hooks.reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useDebouncedFitSize', () => {
  it('immediately reflects new source aspect ratio on the same render instead of returning stale size', () => {
    const { container } = stubEnvironment({ clientWidth: 220 });
    const ref = { current: container };

    hooks.beginRender();
    const initial = useDebouncedFitSize(ref, 320, 320, true);

    expect(initial).toEqual({ width: 320, height: 320 });
    hooks.flushEffects();

    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 320, true)).toEqual({ width: 220, height: 220 });
    hooks.flushEffects();

    // Switching to 1920x1080 (320x180) must immediately yield 16:9 (220x124) on the first render.
    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 180, true)).toEqual({ width: 220, height: 124 });
  });

  it('keeps source aspect ratio when container is hidden or collapsed inside horizontal padding', () => {
    const { container } = stubEnvironment({ clientWidth: 24, paddingLeft: 16, paddingRight: 16 });
    const ref = { current: container };

    hooks.beginRender();
    useDebouncedFitSize(ref, 320, 180, true);
    hooks.flushEffects();

    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 180, true)).toEqual({ width: 320, height: 180 });
  });

  it('debounces ResizeObserver updates with padding subtraction and cleans up timer & observer on unmount', () => {
    vi.useFakeTimers();
    const env = stubEnvironment({ clientWidth: 320, paddingLeft: 10, paddingRight: 10, withResizeObserver: true });
    const ref = { current: env.container };

    hooks.beginRender();
    useDebouncedFitSize(ref, 320, 160, true, 150);
    hooks.flushEffects();

    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 300, height: 150 });
    hooks.flushEffects();

    // Rapid resizes coalesce into a single debounced commit.
    (env.container as unknown as { clientWidth: number }).clientWidth = 240;
    env.triggerObservers();
    vi.advanceTimersByTime(100);
    (env.container as unknown as { clientWidth: number }).clientWidth = 200;
    env.triggerObservers();
    vi.advanceTimersByTime(100);

    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 300, height: 150 });
    vi.advanceTimersByTime(60);

    hooks.beginRender();
    expect(useDebouncedFitSize(ref, 320, 160, true, 150)).toEqual({ width: 180, height: 90 });

    // Pending timer and observer must be cleaned up on unmount without firing after reset.
    (env.container as unknown as { clientWidth: number }).clientWidth = 140;
    env.triggerObservers();
    hooks.reset();
    expect(env.observers[0]?.disconnected).toBe(true);
    vi.advanceTimersByTime(200);
  });
});

describe('EffectsPlayer & PlayerPanel resize sync', () => {
  const sampleScene = {
    version: '3.10',
    compositionId: 'c1',
    compositions: [{ id: 'c1', duration: 2, previewSize: [1920, 1080] }],
    items: [],
  };

  it('independently triggers player.resize() before loadScene and on post-load frameSize changes', async () => {
    vi.useFakeTimers();
    const env = stubEnvironment({ clientWidth: 220, withResizeObserver: true });
    const canvasContainer = { clientWidth: 220, clientHeight: 124 } as unknown as HTMLDivElement;

    hooks.beginRender();
    const initialTree = EffectsPlayer({ effectsData: null, width: 320, height: 320, fitContainer: true });
    const [frameWrapRef, containerRef] = collectElementRefs(initialTree);

    frameWrapRef.current = env.container;
    containerRef.current = canvasContainer;
    hooks.flushEffects();

    // Mount scene: pre-loadScene resize inside assetManager.loadScene().then(...) must fire once.
    hooks.beginRender();
    EffectsPlayer({ effectsData: sampleScene, width: 320, height: 180, fitContainer: true });
    playerMocks.resize.mockClear();
    hooks.flushEffects();
    // Flush effect-driven resize separately from async loadScene resolution.
    playerMocks.resize.mockClear();
    await Promise.resolve();
    await Promise.resolve();
    expect(playerMocks.resize).toHaveBeenCalledTimes(1);

    // Post-load resize: widening wrapper fires debounced ResizeObserver, updating frameSize -> player.resize().
    playerMocks.resize.mockClear();
    (env.container as unknown as { clientWidth: number }).clientWidth = 400;
    (canvasContainer as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 320;
    (canvasContainer as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 180;
    env.triggerObservers(env.container);
    vi.advanceTimersByTime(200);
    hooks.beginRender();
    EffectsPlayer({ effectsData: sampleScene, width: 320, height: 180, fitContainer: true });
    hooks.flushEffects();

    expect(playerMocks.resize).toHaveBeenCalledTimes(1);
  });

  it('skips player.resize() while collapsed and resizes once when becoming visible from 0x0', async () => {
    const env = stubEnvironment({ clientWidth: 0, withResizeObserver: true });
    const canvasContainer = { clientWidth: 0, clientHeight: 0 } as unknown as HTMLDivElement;

    hooks.beginRender();
    const tree = EffectsPlayer({ effectsData: null, width: 320, height: 180, fitContainer: true });
    const [frameWrapRef, containerRef] = collectElementRefs(tree);

    frameWrapRef.current = env.container;
    containerRef.current = canvasContainer;
    hooks.flushEffects();

    hooks.beginRender();
    EffectsPlayer({ effectsData: sampleScene, width: 320, height: 180, fitContainer: true });
    hooks.flushEffects();
    await Promise.resolve();
    await Promise.resolve();
    expect(playerMocks.resize).not.toHaveBeenCalled();

    // Container becomes visible at >= sourceWidth: frameSize stays 320x180, but ResizeObserver wakes player.resize().
    (env.container as unknown as { clientWidth: number }).clientWidth = 500;
    (canvasContainer as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 320;
    (canvasContainer as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 180;
    env.triggerObservers(canvasContainer);

    expect(playerMocks.resize).toHaveBeenCalledTimes(1);
  });

  it('skips pre-loadScene resize if effectsData unmounts while assetManager.loadScene is in flight', async () => {
    const env = stubEnvironment({ clientWidth: 320 });
    const canvasContainer = { clientWidth: 320, clientHeight: 180 } as unknown as HTMLDivElement;
    let resolveLoad!: (data: unknown) => void;

    playerMocks.assetLoadScene.mockImplementationOnce(
      () => new Promise(resolve => { resolveLoad = resolve; }),
    );

    hooks.beginRender();
    const tree = EffectsPlayer({ effectsData: null, width: 320, height: 180, fitContainer: true });
    const [frameWrapRef, containerRef] = collectElementRefs(tree);

    frameWrapRef.current = env.container;
    containerRef.current = canvasContainer;
    hooks.flushEffects();

    hooks.beginRender();
    EffectsPlayer({ effectsData: sampleScene, width: 320, height: 180, fitContainer: true });
    hooks.flushEffects();
    playerMocks.resize.mockClear();

    hooks.reset();
    resolveLoad(sampleScene);
    await Promise.resolve();
    await Promise.resolve();

    expect(playerMocks.resize).not.toHaveBeenCalled();
  });

  it('resizes PlayerPanel when displaySize updates after Player creation', () => {
    vi.useFakeTimers();
    const env = stubEnvironment({ clientWidth: 260, withResizeObserver: true });
    const canvasContainer = { clientWidth: 260, clientHeight: 146 } as unknown as HTMLDivElement;
    const geScene = sampleScene as unknown as spec.JSONScene;

    hooks.beginRender();
    const tree = PlayerPanel({ scene: geScene });
    const [wrapRef, containerRef] = collectElementRefs(tree);

    wrapRef.current = env.container;
    containerRef.current = canvasContainer;
    hooks.flushEffects();

    hooks.beginRender();
    PlayerPanel({ scene: geScene });
    hooks.flushEffects();

    playerMocks.resize.mockClear();
    (env.container as unknown as { clientWidth: number }).clientWidth = 500;
    (canvasContainer as unknown as { clientWidth: number; clientHeight: number }).clientWidth = 500;
    (canvasContainer as unknown as { clientWidth: number; clientHeight: number }).clientHeight = 281;
    env.triggerObservers(env.container);
    vi.advanceTimersByTime(200);

    hooks.beginRender();
    PlayerPanel({ scene: geScene });
    hooks.flushEffects();

    expect(playerMocks.resize).toHaveBeenCalledTimes(1);
  });
});
