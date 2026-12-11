import { useEffect, type RefObject } from 'react';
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
  useEffect(() => {
    resizeEffectsPlayer(playerRef.current, containerRef.current);
  }, [playerRef, containerRef, width, height]);

  useEffect(() => {
    const container = containerRef.current;

    if (container == null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    let wasCollapsed = container.clientWidth < 1 || container.clientHeight < 1;
    const observer = new ResizeObserver(() => {
      const isCollapsed = container.clientWidth < 1 || container.clientHeight < 1;

      if (wasCollapsed && !isCollapsed) {
        resizeEffectsPlayer(playerRef.current, container);
      }
      wasCollapsed = isCollapsed;
    });

    observer.observe(container);

    return () => {
      observer.disconnect();
    };
  }, [playerRef, containerRef]);
}
