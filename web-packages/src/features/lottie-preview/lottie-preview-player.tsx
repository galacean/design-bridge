import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import lottie from 'lottie-web';
import type { LottieJSON } from '@galacean/lottie-ir';
import { useDebouncedFitSize } from '../../components/use-debounced-fit-size';

export type LottieRendererType = 'svg' | 'html' | 'canvas';

export interface LottiePreviewPlayerHandle {
  restart: () => void;
}

interface LottiePreviewPlayerProps {
  animationData: LottieJSON | null;
  width: number;
  height: number;
  showInfo?: boolean;
  fitContainer?: boolean;
  background?: string;
}

type LoadStatus = 'idle' | 'success' | 'error';

const LottiePreviewPlayer = forwardRef<LottiePreviewPlayerHandle, LottiePreviewPlayerProps>(
  function LottiePreviewPlayer(
    {
      animationData,
      width,
      height,
      showInfo = false,
      fitContainer = false,
      background,
    },
    ref,
  ) {
    const frameWrapRef = useRef<HTMLDivElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const animRef = useRef<ReturnType<typeof lottie.loadAnimation> | null>(null);
    const [loadStatus, setLoadStatus] = useState<LoadStatus>('idle');
    const [statusMsg, setStatusMsg] = useState('等待转换...');
    const [isPlaying, setIsPlaying] = useState(true);
    const [speed, setSpeedState] = useState(1);
    const [renderer, setRenderer] = useState<LottieRendererType>('svg');

    useImperativeHandle(ref, () => ({
      restart: () => {
        const anim = animRef.current;

        if (!anim) {
          return;
        }
        anim.goToAndPlay(0, true);
        setIsPlaying(true);
      },
    }));

    useEffect(() => {
      animRef.current?.destroy();
      animRef.current = null;

      if (!containerRef.current || !animationData) {
        setLoadStatus('idle');
        setStatusMsg('等待转换...');

        return;
      }

      try {
        const clonedData = structuredClone(animationData);
        const anim = lottie.loadAnimation({
          container: containerRef.current,
          renderer,
          loop: true,
          autoplay: true,
          animationData: clonedData,
        });

        anim.setSpeed(speed);
        animRef.current = anim;
        setLoadStatus('success');
        setStatusMsg('渲染成功');
        setIsPlaying(true);
      } catch (error) {
        setLoadStatus('error');
        setStatusMsg(error instanceof Error ? error.message : String(error));
      }

      return () => {
        animRef.current?.destroy();
        animRef.current = null;
      };
    }, [animationData, renderer]);

    const togglePlay = () => {
      const anim = animRef.current;

      if (!anim) {
        return;
      }
      if (isPlaying) {
        anim.pause();
        setIsPlaying(false);
      } else {
        anim.play();
        setIsPlaying(true);
      }
    };

    const restart = () => {
      const anim = animRef.current;

      if (!anim) {
        return;
      }
      anim.goToAndPlay(0, true);
      setIsPlaying(true);
    };

    const handleSpeedChange = (nextSpeed: number) => {
      setSpeedState(nextSpeed);
      animRef.current?.setSpeed(nextSpeed);
    };

    const statusColor =
      loadStatus === 'error'
        ? 'text-[var(--coral)]'
        : loadStatus === 'success'
          ? 'text-[var(--cyan)]'
          : 'text-[var(--color-text-secondary)]';

    const frameSize = useDebouncedFitSize(frameWrapRef, width, height, fitContainer);
    const frameRate = animationData?.fr;
    const durationSeconds = animationData != null && frameRate != null && frameRate > 0
      ? (animationData.op - animationData.ip) / frameRate
      : null;

    return (
      <div ref={frameWrapRef} className={`flex flex-col items-center gap-2 ${fitContainer ? 'w-full min-w-0' : ''}`}>
        <div
          className="ui-player-frame relative overflow-hidden border border-[var(--border)] bg-[var(--s1)]"
          data-empty={animationData == null}
          style={frameSize}
        >
          <div
            ref={containerRef}
            className={[
              'absolute inset-0 [&_canvas]:!h-full [&_canvas]:!w-full [&_svg]:!h-full [&_svg]:!w-full',
              background == null ? 'bg-black' : '',
            ].join(' ')}
            style={background == null ? undefined : { background }}
          />
          {!animationData && (
            <div className="absolute inset-0 flex items-center justify-center text-[13px] leading-[1.45] text-[var(--color-text-secondary)]">
              等待转换...
            </div>
          )}
        </div>

        <div className={`text-[12px] leading-[1.4] ${statusColor}`}>{statusMsg}</div>

        {loadStatus === 'success' && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button onClick={togglePlay} className="ui-btn ui-btn-icon" title={isPlaying ? '暂停' : '播放'}>
              {isPlaying ? '⏸' : '▶'}
            </button>
            <button onClick={restart} className="ui-btn ui-btn-icon" title="重新播放">
              ↺
            </button>
            <select
              aria-label="播放倍速"
              value={speed}
              onChange={event => handleSpeedChange(parseFloat(event.target.value))}
              className="ui-select cursor-pointer px-2 py-1 text-[12px] leading-[12px]"
            >
              <option value="0.25">0.25x</option>
              <option value="0.5">0.5x</option>
              <option value="1">1x</option>
              <option value="1.5">1.5x</option>
              <option value="2">2x</option>
            </select>
            <select
              aria-label="Lottie 渲染器"
              value={renderer}
              onChange={event => setRenderer(event.target.value as LottieRendererType)}
              className="ui-select cursor-pointer px-2 py-1 text-[12px] leading-[12px]"
            >
              <option value="svg">SVG</option>
              <option value="html">HTML (3D)</option>
              <option value="canvas">Canvas</option>
            </select>
          </div>
        )}

        {showInfo && animationData && loadStatus === 'success' && (
          <div className="ui-card-compact mt-1 grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-[12px] leading-[1.4] text-[var(--color-text-primary)]">
            <span className="text-[var(--color-text-secondary)]">版本</span>
            <span>{animationData.v ?? '未知'}</span>
            <span className="text-[var(--color-text-secondary)]">时长</span>
            <span>{durationSeconds == null ? '未知' : `${durationSeconds.toFixed(2)}s (${frameRate}fps)`}</span>
            <span className="text-[var(--color-text-secondary)]">根图层数</span>
            <span>{animationData.layers.length}</span>
            <span className="text-[var(--color-text-secondary)]">资源池</span>
            <span>{Array.isArray(animationData.assets) ? animationData.assets.length : 0}</span>
          </div>
        )}
      </div>
    );
  },
);

export default LottiePreviewPlayer;
