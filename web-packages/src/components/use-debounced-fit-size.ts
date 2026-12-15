import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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
  const timeoutIdRef = useRef<number | undefined>(undefined);
  const wasCollapsedRef = useRef(false);

  // Measure before paint so Players mount at the fitted size and cancel stale debounce timers on source changes.
  useIsomorphicLayoutEffect(() => {
    if (timeoutIdRef.current != null) {
      window.clearTimeout(timeoutIdRef.current);
      timeoutIdRef.current = undefined;
    }
    if (!enabled) {
      wasCollapsedRef.current = false;
      setAvailableWidth(previous => (previous === null ? previous : null));

      return;
    }
    const measured = measureAvailableWidth(containerRef.current);

    wasCollapsedRef.current = measured == null;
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

    wasCollapsedRef.current = measureAvailableWidth(container) == null;
    const commitWidth = (measured: number | null) => {
      setAvailableWidth(previous => (previous === measured ? previous : measured));
    };
    const scheduleWidth = () => {
      if (timeoutIdRef.current != null) {
        window.clearTimeout(timeoutIdRef.current);
        timeoutIdRef.current = undefined;
      }
      const measured = measureAvailableWidth(container);
      const isCollapsed = measured == null;

      if (wasCollapsedRef.current && !isCollapsed) {
        wasCollapsedRef.current = false;
        commitWidth(measured);

        return;
      }
      wasCollapsedRef.current = isCollapsed;
      timeoutIdRef.current = window.setTimeout(() => {
        timeoutIdRef.current = undefined;
        const latest = measureAvailableWidth(container);

        wasCollapsedRef.current = latest == null;
        commitWidth(latest);
      }, delay);
    };

    const observer = new ResizeObserver(scheduleWidth);

    observer.observe(container);

    return () => {
      observer.disconnect();
      if (timeoutIdRef.current != null) {
        window.clearTimeout(timeoutIdRef.current);
        timeoutIdRef.current = undefined;
      }
    };
  }, [containerRef, enabled, delay]);

  return resolveFitSize(availableWidth, sourceWidth, sourceHeight, enabled);
}
