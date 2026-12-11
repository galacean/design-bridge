import { useEffect, useState, type RefObject } from 'react';

interface FitSize {
  width: number;
  height: number;
}

function measureAvailableWidth(container: HTMLElement | null): number | null {
  if (container == null || container.clientWidth <= 0) {
    return null;
  }

  const computedStyle = window.getComputedStyle(container);
  const horizontalPadding =
    parseFloat(computedStyle.paddingLeft || '0') + parseFloat(computedStyle.paddingRight || '0');
  const availableWidth = Math.floor(container.clientWidth - horizontalPadding);

  return Number.isFinite(availableWidth) && availableWidth > 0 ? availableWidth : null;
}

function resolveFitSize(
  availableWidth: number | null,
  sourceWidth: number,
  sourceHeight: number,
  enabled: boolean,
): FitSize {
  const safeWidth = Math.max(1, Math.round(sourceWidth || 1));
  const safeHeight = Math.max(1, Math.round(sourceHeight || 1));

  if (!enabled) {
    return { width: safeWidth, height: safeHeight };
  }

  const fittedWidth = availableWidth == null ? safeWidth : Math.max(1, Math.min(safeWidth, availableWidth));

  return {
    width: fittedWidth,
    height: Math.max(1, Math.round((fittedWidth * safeHeight) / safeWidth)),
  };
}

export function useDebouncedFitSize(
  containerRef: RefObject<HTMLElement | null>,
  sourceWidth: number,
  sourceHeight: number,
  enabled: boolean,
  delay = 180,
): FitSize {
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  // Re-measure immediately when source aspect changes because parent layout wrappers may resize their maxWidth.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const measured = measureAvailableWidth(containerRef.current);

    setAvailableWidth(previous => (previous === measured ? previous : measured));
  }, [containerRef, sourceWidth, sourceHeight, enabled]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }

    const container = containerRef.current;

    if (container == null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    let timeoutId: number | undefined;
    let wasCollapsed = measureAvailableWidth(container) == null;
    const commitWidth = (measured: number | null) => {
      setAvailableWidth(previous => (previous === measured ? previous : measured));
    };
    const scheduleWidth = () => {
      if (timeoutId != null) {
        window.clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      const measured = measureAvailableWidth(container);
      const isCollapsed = measured == null;

      if (wasCollapsed && !isCollapsed) {
        wasCollapsed = false;
        commitWidth(measured);

        return;
      }
      wasCollapsed = isCollapsed;
      timeoutId = window.setTimeout(() => {
        const latest = measureAvailableWidth(container);

        wasCollapsed = latest == null;
        commitWidth(latest);
      }, delay);
    };

    const observer = new ResizeObserver(scheduleWidth);

    observer.observe(container);

    return () => {
      observer.disconnect();
      if (timeoutId != null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [containerRef, enabled, delay]);

  return resolveFitSize(availableWidth, sourceWidth, sourceHeight, enabled);
}
