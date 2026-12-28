export interface FrameRegressionProgress {
  status: 'loading' | 'running' | 'completed' | 'error';
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  error?: string;
}

export function startFrameRegressionReporting(
  readProgress: () => FrameRegressionProgress, onError: (message: string) => void,
): () => void {
  const run = new URLSearchParams(window.location.search).get('run');

  if (run == null) { return () => undefined; }

  const endpoint = `/__frame-tests/${encodeURIComponent(run)}`;
  const suite = window.location.pathname;
  let stopped = false;
  let timer: number | undefined;

  async function report(): Promise<void> {
    try {
      const progress = readProgress();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suite, progress }),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) { throw new Error(`HTTP ${response.status}`); }
      if (!stopped) { onError(''); }
      if (progress.status === 'completed' || progress.status === 'error') { return; }
    } catch (error) {
      if (!stopped) {
        onError(`命令连接失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!stopped) { timer = window.setTimeout(() => { void report(); }, 2000); }
  }

  void report();

  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}
