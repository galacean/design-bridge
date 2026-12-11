import { useEffect, useRef, type RefObject } from 'react';
import type { Player } from '@galacean/effects';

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
): void {
  const lastSizeRef = useRef<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const container = containerRef.current;

    resizeEffectsPlayer(playerRef.current, container);
    if (container != null) {
      lastSizeRef.current = { width: container.clientWidth, height: container.clientHeight };
    }
  }, [playerRef, containerRef, width, height]);

  useEffect(() => {
    const container = containerRef.current;

    if (container == null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    lastSizeRef.current ??= { width: container.clientWidth, height: container.clientHeight };
    const observer = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      const last = lastSizeRef.current;

      if (
        nextWidth >= 1 &&
        nextHeight >= 1 &&
        (last == null || nextWidth !== last.width || nextHeight !== last.height)
      ) {
        resizeEffectsPlayer(playerRef.current, container);
      }
      lastSizeRef.current = { width: nextWidth, height: nextHeight };
    });

    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, [playerRef, containerRef]);
}
