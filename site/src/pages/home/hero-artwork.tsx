import { useEffect, useRef } from 'react';
import { drawHeroArtwork } from './draw-hero-artwork';

export function HeroArtwork({ playing, label, theme, direction }: {
  playing: boolean; label: string; theme: 'light' | 'dark'; direction: 'ltr' | 'rtl';
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (canvas === null) {
      return;
    }
    const context = canvas.getContext('2d');

    if (context === null) {
      return;
    }
    let motion = 0;
    let frame = 0;
    let lastTime: number | undefined;
    const styles = getComputedStyle(canvas);
    const draw = (time = 0) => {
      const bounds = canvas.getBoundingClientRect();

      if (bounds.width === 0 || bounds.height === 0) {
        lastTime = undefined;

        return;
      }
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const width = bounds.width;
      const height = bounds.height;
      const pixelWidth = Math.round(width * pixelRatio);
      const pixelHeight = Math.round(height * pixelRatio);

      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      drawHeroArtwork(context, { width, height, direction, motion, styles });
      if (playing && !document.hidden) {
        motion += lastTime === undefined ? 0.004 : Math.min((time - lastTime) / 1000, 0.05) * 0.3;
        lastTime = time;
        frame = window.requestAnimationFrame(draw);
      } else {
        lastTime = undefined;
      }
    };
    const restart = () => {
      window.cancelAnimationFrame(frame);
      lastTime = undefined;
      draw();
    };
    const resizeObserver = new ResizeObserver(restart);

    resizeObserver.observe(canvas);
    document.addEventListener('visibilitychange', restart);
    restart();

    return () => {
      window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', restart);
    };
  }, [playing, theme, direction]);

  return <canvas ref={canvasRef} className="hero-artwork" role="img" aria-label={label} dir="ltr" />;
}
