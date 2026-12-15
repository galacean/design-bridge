import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Player } from '@galacean/effects';

interface TrackedPlayerSize {
  player: Player | null;
  width: number;
  height: number;
}

export interface EffectsPlayerResizeControls {
  /** Record a newly created Player's initial container size so mount does not issue a duplicate resize. */
  markPlayerMounted: (player: Player | null) => void;
  /** Resize the active Player only when container dimensions changed since mount or the previous resize. */
  syncPlayerSize: () => void;
}

export function resizeEffectsPlayer(player: Player | null, container: HTMLDivElement | null): void {
  if (!player || !container || container.clientWidth < 1 || container.clientHeight < 1) {
    return;
  }
  player.resize();
}

export function useEffectsPlayerResize(
  playerRef: RefObject<Player | null>,
  containerRef: RefObject<HTMLDivElement | null>,
  width: number,
  height: number,
): EffectsPlayerResizeControls {
  const lastSizeRef = useRef<TrackedPlayerSize | null>(null);

  const markPlayerMounted = useCallback((player: Player | null) => {
    const container = containerRef.current;

    lastSizeRef.current = container != null
      ? { player, width: container.clientWidth, height: container.clientHeight }
      : null;
  }, [containerRef]);

  const syncPlayerSize = useCallback(() => {
    const container = containerRef.current;

    if (container == null) {
      return;
    }
    const player = playerRef.current;
    const nextWidth = container.clientWidth;
    const nextHeight = container.clientHeight;
    const last = lastSizeRef.current;

    if (
      player != null &&
      nextWidth >= 1 &&
      nextHeight >= 1 &&
      (last == null || last.player !== player || nextWidth !== last.width || nextHeight !== last.height)
    ) {
      resizeEffectsPlayer(player, container);
    }
    lastSizeRef.current = { player, width: nextWidth, height: nextHeight };
  }, [playerRef, containerRef]);

  useEffect(() => {
    const container = containerRef.current;

    if (container == null) {
      return;
    }
    const player = playerRef.current;
    const nextWidth = container.clientWidth;
    const nextHeight = container.clientHeight;
    const last = lastSizeRef.current;

    // `new Player({ container })` already calls `resize()` during construction; record its initial size
    // without issuing a duplicate resize, and only resize when dimensions change for the same instance.
    if (last == null || last.player !== player) {
      lastSizeRef.current = { player, width: nextWidth, height: nextHeight };

      return;
    }
    if (player != null && nextWidth >= 1 && nextHeight >= 1 && (nextWidth !== last.width || nextHeight !== last.height)) {
      resizeEffectsPlayer(player, container);
    }
    lastSizeRef.current = { player, width: nextWidth, height: nextHeight };
  }, [playerRef, containerRef, width, height]);

  useEffect(() => {
    const container = containerRef.current;

    if (container == null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    lastSizeRef.current ??= {
      player: playerRef.current,
      width: container.clientWidth,
      height: container.clientHeight,
    };
    const observer = new ResizeObserver(syncPlayerSize);

    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, [playerRef, containerRef, syncPlayerSize]);

  return { markPlayerMounted, syncPlayerSize };
}
