import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import WorkbenchHeader from '../../components/workbench-header';
import EffectsPlayer from '../../features/ge-preview/effects-player';
import { readGESceneMetadata } from '../../features/ge-preview/read-scene-metadata';
import { readInputText } from '../../features/local-inputs/input-api';
import { useInputFiles } from '../../features/local-inputs/use-input-files';
import { useInputRequest } from '../../features/local-inputs/use-input-request';
import {
  convertGEInputToLottie,
  createDemoGESceneJson,
  type GEToLottieConversionResult,
} from './convert-ge-to-lottie';
import LottiePreviewPlayer, {
  type LottiePreviewPlayerHandle,
} from '../../features/lottie-preview/lottie-preview-player';

type SourceTab = 'ge' | 'lottie';

export default function GEToLottie() {
  const { beginRequest, cancelRequest } = useInputRequest();
  const [inputJson, setInputJson] = useState('');
  const [frameRate, setFrameRate] = useState(30);
  const [activeTab, setActiveTab] = useState<SourceTab>('ge');
  const [result, setResult] = useState<GEToLottieConversionResult | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [isError, setIsError] = useState(false);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lottiePlayerRef = useRef<LottiePreviewPlayerHandle>(null);
  const { files: fileList, error: fileListError, refresh: loadFileList } = useInputFiles('ge-from-lottie');

  useEffect(() => {
    if (fileListError != null) {
      setStatusMsg(fileListError);
      setIsError(true);
    }
  }, [fileListError]);

  const runConvert = useCallback(
    (
      json: string,
      nextFrameRate = frameRate,
      sourceUrl?: string | null,
    ) => {
      cancelRequest();
      setInputJson(json);

      const baseUrl = sourceUrl != null && /^https?:\/\//i.test(sourceUrl)
        ? sourceUrl
        : window.location.href;

      try {
        const converted = convertGEInputToLottie(json, {
          frameRate: nextFrameRate,
          resourceBaseUrl: baseUrl,
        });

        setResult(converted);
        if (converted.error != null) {
          setIsError(true);
          setStatusMsg(converted.error);
        } else if (converted.stats != null) {
          const warningCount = converted.diagnostics.filter(item => item.severity === 'warning').length;
          const diagLabel = converted.diagnostics.length === 0
            ? '无诊断'
            : `${converted.diagnostics.length} 条诊断${warningCount > 0 ? `（${warningCount} 条警告）` : ''}`;

          setIsError(false);
          setStatusMsg(
            `转换完成 · 总耗时 ${converted.stats.totalMs.toFixed(1)}ms · ${diagLabel}`,
          );
        }
      } catch (error) {
        setResult(null);
        setIsError(true);
        setStatusMsg(`读取 GE 失败：${readErrorMessage(error)}`);
      }
    },
    [cancelRequest, frameRate],
  );

  const loadFromFile = useCallback(
    async (file: File) => {
      const signal = beginRequest();

      setActiveFile(file.name);
      try {
        const content = await file.text();

        if (!signal.aborted) {
          runConvert(content, frameRate, null);
        }
      } catch (error) {
        if (!signal.aborted) {
          setResult(null);
          setIsError(true);
          setStatusMsg(`读取文件失败：${readErrorMessage(error)}`);
        }
      }
    },
    [beginRequest, frameRate, runConvert],
  );

  const loadInputFile = useCallback(
    async (fileName: string) => {
      const signal = beginRequest();

      setActiveFile(fileName);
      try {
        const content = await readInputText('ge-from-lottie', fileName, signal);

        if (!signal.aborted) {
          runConvert(content, frameRate, fileName);
        }
      } catch (error) {
        if (!signal.aborted) {
          setResult(null);
          setInputJson('');
          setIsError(true);
          setStatusMsg(`加载失败：${readErrorMessage(error)}`);
        }
      }
    },
    [beginRequest, frameRate, runConvert],
  );

  const loadDemoScene = () => {
    const demoJson = createDemoGESceneJson();

    setActiveFile('demo-ge-to-lottie.json');
    runConvert(demoJson, frameRate, null);
  };

  const downloadLottieJson = () => {
    if (result == null || result.lottieJsonText === '') {
      return;
    }

    const baseName = buildDownloadBaseName(activeFile);
    const blob = new Blob([result.lottieJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = `${baseName}-lottie.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const copyLottieJson = async () => {
    if (result == null || result.lottieJsonText === '') {
      return;
    }

    try {
      await navigator.clipboard.writeText(result.lottieJsonText);
      setIsError(false);
      setStatusMsg('已复制 Lottie JSON 到剪贴板');
    } catch (error) {
      setIsError(true);
      setStatusMsg(`复制失败：${readErrorMessage(error)}`);
    }
  };

  const clear = () => {
    cancelRequest();
    setInputJson('');
    setResult(null);
    setStatusMsg('');
    setIsError(false);
    setActiveFile(null);
    setActiveTab('ge');
  };

  const previewSize = useMemo(() => {
    const geSize = readGESceneMetadata(result?.source ?? null).previewSize;
    const width = geSize?.width ?? result?.stats?.width ?? 400;
    const height = geSize?.height ?? result?.stats?.height ?? 400;
    const scale = Math.min(1, 480 / Math.max(1, width));

    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
  }, [result]);

  const filteredFiles = fileList.filter(
    file => searchQuery === '' || file.toLowerCase().includes(searchQuery.toLowerCase()),
  );
  const diagnostics = result?.diagnostics ?? [];
  const warningCount = diagnostics.filter(item => item.severity === 'warning').length;

  return (
    <div className="ui-soft-workbench min-h-screen">
      <div className="ui-page-shell ge2lottie-workbench">
        <WorkbenchHeader
          title="GE → Lottie 转换"
          description="将 GE 场景经 Animation IR 转换为 Lottie JSON，并排实时播放对比基础动画与序列帧效果。"
        />

        <div
          className="ui-workspace"
          onDragOver={event => event.preventDefault()}
          onDrop={event => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];

            if (file?.name.endsWith('.json') === true) {
              void loadFromFile(file);
            }
          }}
        >
          {/* Sidebar */}
          <aside className="ui-soft-panel ui-file-sidebar">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3 text-[13px] leading-[1.45] font-semibold text-[var(--color-text-emphasis)]">
              <span>GE 输入文件</span>
              <button onClick={() => { void loadFileList(); }} className="ui-btn ui-btn-icon" title="刷新列表">
                ↻
              </button>
            </div>
            <div className="border-b border-[var(--border)] px-3 py-2">
              <input
                type="text"
                value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)}
                placeholder="搜索文件..."
                aria-label="搜索文件"
                className="ui-input w-full px-2.5 py-1.5 text-[12px] leading-[1.4]"
              />
            </div>
            <div className="flex-1 overflow-y-auto py-2 text-[13px] leading-[1.45]">
              {filteredFiles.length === 0 ? (
                <div className="px-4 py-3 text-center text-[12px] leading-[1.4] text-[var(--color-text-secondary)]">
                  暂无文件（可点击右侧「加载示例」或上传 JSON）
                </div>
              ) : (
                filteredFiles.map(file => (
                  <button
                    key={file}
                    onClick={() => { void loadInputFile(file); }}
                    title={file}
                    aria-current={activeFile === file ? 'true' : undefined}
                    className="ui-soft-file w-full truncate px-3 py-2 text-left"
                  >
                    {file}
                  </button>
                ))
              )}
            </div>
          </aside>

          {/* Main content */}
          <div className="ui-workspace-content">
            {/* Toolbar */}
            <div className="ui-card ui-workspace-wide space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="ge2lottie-fps" className="text-[13px] text-[var(--color-text-secondary)]">
                  转换帧率
                </label>
                <input
                  id="ge2lottie-fps"
                  type="number"
                  min={1}
                  max={120}
                  value={frameRate}
                  onChange={event => {
                    const nextFps = Math.max(1, Number(event.target.value) || 30);

                    setFrameRate(nextFps);
                    if (inputJson.trim() !== '') {
                      runConvert(inputJson.trim(), nextFps, activeFile);
                    }
                  }}
                  className="ui-input w-20 px-2 py-1 text-[12px] leading-[1.4]"
                />
                <span className="text-[12px] leading-[1.4] text-[var(--color-text-secondary)]">fps</span>

                <div className="flex-1" />
                <button type="button" onClick={loadDemoScene} className="ui-btn ui-btn-secondary">
                  加载示例
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="ui-btn ui-btn-secondary"
                >
                  选择文件
                </button>
                <button
                  type="button"
                  onClick={downloadLottieJson}
                  disabled={result == null || result.lottieJsonText === ''}
                  className="ui-btn ui-btn-primary"
                >
                  下载 Lottie JSON
                </button>
                <button type="button" onClick={clear} className="ui-btn ui-btn-ghost">
                  清空
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json"
                  title="选择 GE JSON 文件"
                  aria-label="选择 GE JSON 文件"
                  className="hidden"
                  onChange={event => {
                    const file = event.target.files?.[0];

                    if (file) {
                      void loadFromFile(file);
                    }
                    event.target.value = '';
                  }}
                />
              </div>

              {statusMsg !== '' && (
                <div className={`text-[12px] leading-[1.4] ${isError ? 'text-[var(--coral)]' : 'text-[var(--cyan)]'}`}>
                  {statusMsg}
                </div>
              )}
            </div>

            {/* Source / Output JSON Editor */}
            <div className="ui-card ge-source-editor flex min-w-0 flex-col">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={activeTab === 'ge'}
                    onClick={() => setActiveTab('ge')}
                    className={activeTab === 'ge' ? 'ui-btn ui-btn-primary' : 'ui-btn ui-btn-secondary'}
                  >
                    输入 GE
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeTab === 'lottie'}
                    onClick={() => setActiveTab('lottie')}
                    className={activeTab === 'lottie' ? 'ui-btn ui-btn-primary' : 'ui-btn ui-btn-secondary'}
                  >
                    输出 Lottie
                  </button>
                </div>

                {activeTab === 'ge' ? (
                  <button
                    type="button"
                    onClick={() => runConvert(inputJson.trim(), frameRate, activeFile)}
                    disabled={inputJson.trim() === ''}
                    className="ui-btn ui-btn-primary shrink-0 whitespace-nowrap"
                  >
                    转换并预览
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { void copyLottieJson(); }}
                    disabled={result == null || result.lottieJsonText === ''}
                    className="ui-btn ui-btn-secondary shrink-0 whitespace-nowrap"
                  >
                    复制 JSON
                  </button>
                )}
              </div>

              {activeTab === 'ge' ? (
                <textarea
                  aria-label="GE JSON"
                  value={inputJson}
                  onChange={event => {
                    cancelRequest();
                    setInputJson(event.target.value);
                  }}
                  placeholder="点击「加载示例」、选择文件、拖入文件或粘贴 GE JSON，点击「转换并预览」。"
                  className="ui-textarea h-[280px] w-full resize-y px-3 py-2 font-mono text-[12px] leading-[1.45]"
                  spellCheck={false}
                />
              ) : (
                <textarea
                  aria-label="Lottie JSON"
                  readOnly
                  value={result?.lottieJsonText ?? ''}
                  placeholder="转换完成后在此查看生成的 Lottie JSON。"
                  className="ui-textarea h-[280px] w-full resize-y px-3 py-2 font-mono text-[12px] leading-[1.45]"
                  spellCheck={false}
                />
              )}
            </div>

            {/* Side-by-side preview */}
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 max-[900px]:grid-cols-1">
              <div className="ui-card flex min-w-0 flex-col overflow-hidden">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-[14px] leading-[1.6] font-medium text-[var(--color-text-emphasis)]">
                      基准 GE
                    </h4>
                    <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
                      Galacean Effects WebGL 实时渲染
                    </p>
                  </div>
                  <span className="ui-badge ui-badge-gold ui-badge-tag shrink-0 whitespace-nowrap">原始输入</span>
                </div>
                <div className="mt-auto flex min-w-0 flex-col items-center gap-2">
                  <EffectsPlayer
                    effectsData={result?.previewSource ?? null}
                    width={previewSize.width}
                    height={previewSize.height}
                    showInfo
                    fitContainer
                  />
                </div>
              </div>

              <div className="ui-card flex min-w-0 flex-col overflow-hidden">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-[14px] leading-[1.6] font-medium text-[var(--color-text-emphasis)]">
                      导出 Lottie
                    </h4>
                    <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
                      GE → IR → Lottie（lottie-web 实时渲染）
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {result?.stats?.is3D === true && (
                      <span className="ui-badge ui-badge-gold ui-badge-tag whitespace-nowrap">3D</span>
                    )}
                    <span className="ui-badge ui-badge-cyan ui-badge-tag whitespace-nowrap">Lottie 输出</span>
                  </div>
                </div>
                <div className="mt-auto flex min-w-0 flex-col items-center gap-2">
                  <LottiePreviewPlayer
                    ref={lottiePlayerRef}
                    animationData={result?.lottieAnimation ?? null}
                    width={previewSize.width}
                    height={previewSize.height}
                    showInfo
                    fitContainer
                  />
                </div>
              </div>
            </div>

            {/* Conversion Stats */}
            {result?.stats != null && (
              <div className="ui-card-compact ui-workspace-wide">
                <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-[13px] leading-[1.45] text-[var(--color-text-secondary)]">
                  {activeFile != null && (
                    <span>
                      输入：
                      <strong className="text-[var(--color-text-primary)]">{activeFile}</strong>
                    </span>
                  )}
                  <span>
                    画布：
                    <strong className="text-[var(--color-text-primary)]">
                      {result.stats.width}×{result.stats.height}
                    </strong>
                  </span>
                  <span>
                    帧区间：
                    <strong className="text-[var(--color-text-primary)]">
                      [{result.stats.inPoint}, {result.stats.outPoint}) @ {result.stats.frameRate}fps
                    </strong>
                  </span>
                  <span>
                    图层链路：
                    <strong className="text-[var(--color-text-primary)]">{result.stats.sourceItemCount}</strong> GE →{' '}
                    <strong className="text-[var(--color-text-primary)]">{result.stats.irLayerCount}</strong> IR →{' '}
                    <strong className="text-[var(--color-text-primary)]">{result.stats.lottieLayerCount}</strong>{' '}
                    Lottie（+{result.stats.lottieAssetCount} 资产）
                  </span>
                  <span>
                    GE → IR：
                    <strong className="text-[var(--color-text-primary)]">
                      {result.stats.geToIRMs.toFixed(1)}ms
                    </strong>
                  </span>
                  <span>
                    IR → Lottie：
                    <strong className="text-[var(--color-text-primary)]">
                      {result.stats.irToLottieMs.toFixed(1)}ms
                    </strong>
                  </span>
                </div>
              </div>
            )}

            {/* Diagnostics */}
            {diagnostics.length > 0 && (
              <details open={warningCount > 0} className="ui-workspace-wide space-y-3">
                <summary className="cursor-pointer py-2 text-[12px] text-[var(--workbench-muted)]">
                  转换诊断（{diagnostics.length} 条{warningCount > 0 ? `，含 ${warningCount} 条警告` : ''}）
                </summary>
                <div className="ui-card">
                  <div className="max-h-[260px] overflow-y-auto font-mono text-[12px] leading-[1.6] text-[var(--color-text-secondary)]">
                    {diagnostics.map((diag, idx) => (
                      <div key={idx} className="flex flex-wrap gap-2 border-b border-[var(--border)] px-2 py-1">
                        <span className={diag.severity === 'warning' ? 'text-[var(--coral)]' : 'text-[var(--sky)]'}>
                          [{diag.severity}]
                        </span>
                        <span className="text-[var(--workbench-muted)]">[{diag.stage}]</span>
                        <span className="text-[var(--color-text-primary)]">
                          {diag.code}{diag.sourceId != null ? ` · ${diag.sourceId}` : ''}
                        </span>
                        <span>{diag.message}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </details>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function buildDownloadBaseName(activeFile: string | null): string {
  if (activeFile == null || activeFile === '') {
    return 'ge-scene';
  }
  const tail = activeFile.split('/').pop() ?? 'ge-scene';
  const stripped = tail.replace(/\.json$/i, '').trim();

  return stripped === '' ? 'ge-scene' : stripped;
}

function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
