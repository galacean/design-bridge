import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extractLottieFromZip, type LottieJSON, type LottieZipResources } from '@galacean/lottie-ir';
import WorkbenchHeader from '../../components/workbench-header';
import { readInputText } from '../../features/local-inputs/input-api';
import { useInputFiles } from '../../features/local-inputs/use-input-files';
import { useInputRequest } from '../../features/local-inputs/use-input-request';
import LottiePreviewPlayer from '../../features/lottie-preview/lottie-preview-player';
import {
  createDemoLottieJson,
  runLottieRoundTripComparison,
  type LottieRoundTripMode,
  type LottieRoundTripResult,
} from './convert-lottie-round-trip';

type EditorTab = 'source' | 'roundtrip';

export default function LottieToIR() {
  const { beginRequest, cancelRequest } = useInputRequest();
  const [inputJson, setInputJson] = useState('');
  const [roundTripMode, setRoundTripMode] = useState<LottieRoundTripMode>('preserved-data');
  const [editorTab, setEditorTab] = useState<EditorTab>('source');
  const [comparison, setComparison] = useState<LottieRoundTripResult | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [isError, setIsError] = useState(false);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [zipResources, setZipResources] = useState<LottieZipResources | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const { files: fileList, error: fileListError, refresh: loadFileList } = useInputFiles('lottie');

  useEffect(() => {
    if (fileListError != null) {
      setStatusMsg(fileListError);
      setIsError(true);
    }
  }, [fileListError]);

  const doConvert = useCallback(
    (
      jsonStr: string,
      mode: LottieRoundTripMode = roundTripMode,
      sourceUrl?: string | null,
      nextZipResources?: LottieZipResources,
    ) => {
      cancelRequest();
      const baseUrl = sourceUrl != null && /^https?:\/\//i.test(sourceUrl)
        ? sourceUrl
        : window.location.href;

      try {
        const result = runLottieRoundTripComparison(jsonStr, mode, {
          resourceBaseUrl: baseUrl,
          ...(nextZipResources !== undefined ? { zipResources: nextZipResources } : {}),
        });

        setComparison(result);
        setStatusMsg(result.statusMessage);
        setIsError(result.isError);
      } catch (error) {
        setComparison(null);
        setIsError(true);
        setStatusMsg(error instanceof Error ? error.message : String(error));
      }
    },
    [cancelRequest, roundTripMode],
  );

  const loadFromFile = useCallback(
    async (file: File) => {
      const signal = beginRequest();

      setActiveFile(file.name);
      try {
        if (file.name.toLowerCase().endsWith('.zip')) {
          const buffer = await file.arrayBuffer();

          if (signal.aborted) {
            return;
          }
          const extracted = await extractLottieFromZip(buffer);

          if (signal.aborted) {
            return;
          }
          const nextZip: LottieZipResources = {
            resources: extracted.resources,
            dirPath: extracted.dirPath,
          };

          setZipResources(nextZip);
          setInputJson(extracted.json);
          doConvert(extracted.json, roundTripMode, null, nextZip);
        } else {
          const content = await file.text();

          if (signal.aborted) {
            return;
          }
          setZipResources(undefined);
          setInputJson(content);
          doConvert(content, roundTripMode, null, undefined);
        }
      } catch (error) {
        if (!signal.aborted) {
          setComparison(null);
          setIsError(true);
          setStatusMsg(`读取失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
    [beginRequest, doConvert, roundTripMode],
  );

  const loadInputFile = useCallback(
    async (fileName: string) => {
      const signal = beginRequest();

      setActiveFile(fileName);
      try {
        const isZipUrl = URL.canParse(fileName) && new URL(fileName).pathname.toLowerCase().endsWith('.zip');

        if (isZipUrl) {
          const response = await fetch(fileName, { signal });

          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          const buffer = await response.arrayBuffer();

          if (signal.aborted) {
            return;
          }
          const extracted = await extractLottieFromZip(buffer);

          if (signal.aborted) {
            return;
          }
          const nextZip: LottieZipResources = {
            resources: extracted.resources,
            dirPath: extracted.dirPath,
          };

          setZipResources(nextZip);
          setInputJson(extracted.json);
          doConvert(extracted.json, roundTripMode, fileName, nextZip);
        } else {
          const content = await readInputText('lottie', fileName, signal);

          if (signal.aborted) {
            return;
          }
          setZipResources(undefined);
          setInputJson(content);
          doConvert(content, roundTripMode, fileName, undefined);
        }
      } catch (error) {
        if (!signal.aborted) {
          setComparison(null);
          setInputJson('');
          setIsError(true);
          setStatusMsg(`加载失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
    [beginRequest, doConvert, roundTripMode],
  );

  const loadDemo = () => {
    const demoJson = createDemoLottieJson();

    setActiveFile('demo-lottie-roundtrip.json');
    setZipResources(undefined);
    setInputJson(demoJson);
    doConvert(demoJson, roundTripMode, null, undefined);
  };

  const downloadRoundTripJson = () => {
    if (comparison == null || comparison.roundTripJsonText === '') {
      return;
    }

    const suffix = roundTripMode === 'preserved-data' ? 'preserved' : 'normalized';
    const baseName = buildDownloadBaseName(activeFile);
    const blob = new Blob([comparison.roundTripJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    anchor.href = url;
    anchor.download = `${baseName}-${suffix}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const copyRoundTripJson = async () => {
    if (comparison == null || comparison.roundTripJsonText === '') {
      return;
    }

    try {
      await navigator.clipboard.writeText(comparison.roundTripJsonText);
      setIsError(false);
      setStatusMsg('已复制往返 Lottie JSON 到剪贴板');
    } catch (error) {
      setIsError(true);
      setStatusMsg(`复制失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const clear = () => {
    cancelRequest();
    setInputJson('');
    setComparison(null);
    setStatusMsg('');
    setIsError(false);
    setActiveFile(null);
    setZipResources(undefined);
    setEditorTab('source');
  };

  const previewSize = useMemo(() => {
    const data = comparison?.originalData ?? comparison?.roundTripData ?? null;

    if (!data || !data.w || !data.h) {
      return { width: 400, height: 400 };
    }
    const scale = Math.min(1, 480 / Math.max(1, data.w));

    return {
      width: Math.max(1, Math.round(data.w * scale)),
      height: Math.max(1, Math.round(data.h * scale)),
    };
  }, [comparison]);

  const filteredFiles = fileList.filter(
    file => searchQuery === '' || file.toLowerCase().includes(searchQuery.toLowerCase()),
  );
  const originalData = comparison?.originalData ?? null;
  const roundTripData = comparison?.roundTripData ?? null;
  const timing = comparison?.timing ?? null;
  const preservationReport = comparison?.preservationReport ?? null;
  const shallowDiffSummary = comparison?.shallowDiffs ?? [];
  const diagnostics = comparison?.diagnostics ?? [];
  const warningCount = diagnostics.filter(item => item.severity === 'warning').length;

  return (
    <div className="ui-soft-workbench min-h-screen">
      <div className="ui-page-shell lottie2ir-workbench">
        <WorkbenchHeader
          title="Lottie ↔ IR 验证"
          description="以原始 Lottie 为基准，手动对比 Lottie ↔ IR 保真往返或标准 IR 导出的渲染结果。"
        />

        <div
          className="ui-workspace"
          onDragOver={event => event.preventDefault()}
          onDrop={event => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            const lowerName = file?.name.toLowerCase() ?? '';

            if (file && (lowerName.endsWith('.json') || lowerName.endsWith('.zip'))) {
              void loadFromFile(file);
            }
          }}
        >
          {/* Sidebar */}
          <aside className="ui-soft-panel ui-file-sidebar">
            <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3 text-[13px] leading-[1.45] font-semibold text-[var(--color-text-emphasis)]">
              <span>Lottie 输入文件</span>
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
                  暂无文件（可点击右侧「加载示例」或上传 JSON/ZIP）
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
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] leading-[1.45] text-[var(--color-text-secondary)]">验证模式</span>
                {(
                  [
                    ['preserved-data', '保真往返'],
                    ['normalized', '标准 IR 导出'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    aria-pressed={roundTripMode === mode}
                    type="button"
                    onClick={() => {
                      cancelRequest();
                      setRoundTripMode(mode);
                      if (inputJson.trim() !== '') {
                        doConvert(inputJson.trim(), mode, activeFile, zipResources);
                      }
                    }}
                    className={roundTripMode === mode ? 'ui-btn ui-btn-primary' : 'ui-btn ui-btn-secondary'}
                  >
                    {label}
                  </button>
                ))}
                <span className="text-[12px] leading-[1.4] text-[var(--color-text-secondary)]">
                  {roundTripMode === 'preserved-data'
                    ? 'Lottie → IR → Lottie，携带保真数据'
                    : 'Lottie → IR → Lottie，不携带保真数据，仅导出标准 IR 当前可表达的内容'}
                </span>

                <div className="flex-1" />
                <button type="button" onClick={loadDemo} className="ui-btn ui-btn-secondary">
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
                  onClick={downloadRoundTripJson}
                  disabled={comparison == null || comparison.roundTripJsonText === ''}
                  className="ui-btn ui-btn-secondary"
                >
                  下载结果
                </button>
                <button type="button" onClick={clear} className="ui-btn ui-btn-ghost">
                  清空
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.zip"
                  title="选择 Lottie JSON 或 ZIP 文件"
                  aria-label="选择 Lottie JSON 或 ZIP 文件"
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

            {/* Source / Output Editor */}
            <div className="ui-card ge-source-editor flex min-w-0 flex-col">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={editorTab === 'source'}
                    onClick={() => setEditorTab('source')}
                    className={editorTab === 'source' ? 'ui-btn ui-btn-primary' : 'ui-btn ui-btn-secondary'}
                  >
                    输入 Lottie
                  </button>
                  <button
                    type="button"
                    aria-pressed={editorTab === 'roundtrip'}
                    onClick={() => setEditorTab('roundtrip')}
                    className={editorTab === 'roundtrip' ? 'ui-btn ui-btn-primary' : 'ui-btn ui-btn-secondary'}
                  >
                    往返 Lottie
                  </button>
                </div>

                {editorTab === 'source' ? (
                  <button
                    type="button"
                    onClick={() => doConvert(inputJson.trim(), roundTripMode, activeFile, zipResources)}
                    disabled={inputJson.trim() === ''}
                    className="ui-btn ui-btn-primary shrink-0 whitespace-nowrap"
                  >
                    转换并对比
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => { void copyRoundTripJson(); }}
                    disabled={comparison == null || comparison.roundTripJsonText === ''}
                    className="ui-btn ui-btn-secondary shrink-0 whitespace-nowrap"
                  >
                    复制 JSON
                  </button>
                )}
              </div>

              {editorTab === 'source' ? (
                <textarea
                  aria-label="Lottie JSON"
                  value={inputJson}
                  onChange={event => {
                    cancelRequest();
                    setZipResources(undefined);
                    setInputJson(event.target.value);
                  }}
                  placeholder="选择文件、拖入 JSON/ZIP、点击「加载示例」或粘贴 Lottie JSON。修改后点击「转换并对比」。"
                  className="ui-textarea h-[280px] w-full resize-y px-3 py-2 font-mono text-[12px] leading-[1.45]"
                  spellCheck={false}
                />
              ) : (
                <textarea
                  aria-label="往返 Lottie JSON"
                  readOnly
                  value={comparison?.roundTripJsonText ?? ''}
                  placeholder="转换完成后在此查看当前模式生成的 Lottie JSON。"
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
                      基准 Lottie
                    </h4>
                    <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
                      原始 Lottie，作为往返对比基准
                    </p>
                  </div>
                  <span className="ui-badge ui-badge-gold ui-badge-tag shrink-0 whitespace-nowrap">原始输入</span>
                </div>
                <div className="mt-auto flex min-w-0 flex-col items-center gap-2">
                  <LottiePreviewPlayer
                    animationData={comparison?.previewOriginalData ?? null}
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
                      往返 Lottie
                    </h4>
                    <p className="mt-1 text-[11px] text-[var(--color-text-secondary)]">
                      {roundTripMode === 'preserved-data'
                        ? '基准 Lottie → IR → Lottie，携带保真数据'
                        : '基准 Lottie → IR → Lottie，不携带保真数据'}
                    </p>
                  </div>
                  <span className="ui-badge ui-badge-cyan ui-badge-tag shrink-0 whitespace-nowrap">
                    {roundTripMode === 'preserved-data' ? '保真往返' : '标准 IR 导出'}
                  </span>
                </div>
                <div className="mt-auto flex min-w-0 flex-col items-center gap-2">
                  <LottiePreviewPlayer
                    animationData={comparison?.previewRoundTripData ?? null}
                    width={previewSize.width}
                    height={previewSize.height}
                    showInfo
                    fitContainer
                  />
                </div>
              </div>
            </div>

            {/* Stats & Preservation Report */}
            {originalData && (
              <details open className="ui-workspace-wide space-y-3">
                <summary className="cursor-pointer py-2 text-[12px] text-[var(--workbench-muted)]">
                  转换统计与保真详情
                </summary>

                <div className="ui-card-compact">
                  <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-[13px] leading-[1.45] text-[var(--color-text-secondary)]">
                    {activeFile != null && (
                      <span>
                        文件：
                        <strong className="text-[var(--color-text-primary)]">{activeFile}</strong>
                      </span>
                    )}
                    <span>
                      根图层数:{' '}
                      <strong className="text-[var(--color-text-primary)]">{originalData.layers.length}</strong> →{' '}
                      <strong className="text-[var(--color-text-primary)]">
                        {roundTripData?.layers.length ?? 0}
                      </strong>
                    </span>
                    <span>
                      资源池:{' '}
                      <strong className="text-[var(--color-text-primary)]">{countAssets(originalData)}</strong> →{' '}
                      <strong className="text-[var(--color-text-primary)]">{countAssets(roundTripData)}</strong>
                    </span>
                    <span>
                      字体数:{' '}
                      <strong className="text-[var(--color-text-primary)]">{countFonts(originalData)}</strong> →{' '}
                      <strong className="text-[var(--color-text-primary)]">{countFonts(roundTripData)}</strong>
                    </span>
                    <span>
                      预览尺寸:{' '}
                      <strong className="text-[var(--color-text-primary)]">
                        {previewSize.width}×{previewSize.height}
                      </strong>
                    </span>
                    {timing != null && (
                      <>
                        <span>
                          Lottie → IR:{' '}
                          <strong className="text-[var(--color-text-primary)]">
                            {timing.lottieToIR.toFixed(1)}ms
                          </strong>
                        </span>
                        <span>
                          IR → Lottie（保真往返）:{' '}
                          <strong className="text-[var(--color-text-primary)]">
                            {timing.preservedDataIRToLottie.toFixed(1)}ms
                          </strong>
                        </span>
                        <span>
                          IR → Lottie（标准 IR 导出）:{' '}
                          <strong className="text-[var(--color-text-primary)]">
                            {timing.normalizedIRToLottie == null
                              ? '不可用'
                              : `${timing.normalizedIRToLottie.toFixed(1)}ms`}
                          </strong>
                        </span>
                        <span>
                          当前模式总耗时:{' '}
                          <strong className="text-[var(--color-text-primary)]">
                            {timing.selectedRoundTrip == null
                              ? '不可用'
                              : `${timing.selectedRoundTrip.toFixed(1)}ms`}
                          </strong>
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {preservationReport && (
                  <div className="ui-card-compact">
                    <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-[12px] leading-[1.45] text-[var(--color-text-secondary)]">
                      <span>
                        保真图层数:{' '}
                        <strong className="text-[var(--color-text-primary)]">{preservationReport.layerCount}</strong>
                      </span>
                      <span>
                        保真字段数:{' '}
                        <strong className="text-[var(--color-text-primary)]">{preservationReport.fieldCount}</strong>
                      </span>
                      <span>
                        合成绑定数:{' '}
                        <strong className="text-[var(--color-text-primary)]">
                          {preservationReport.compositionBindingCount}
                        </strong>
                      </span>
                      <span>
                        资源绑定数:{' '}
                        <strong className="text-[var(--color-text-primary)]">
                          {preservationReport.assetBindingCount}
                        </strong>
                      </span>
                      {preservationReport.unmappedLayerCount > 0 && (
                        <span>
                          未映射源图层恢复:{' '}
                          <strong className="text-[var(--color-text-primary)]">
                            {preservationReport.unmappedLayerCount}
                          </strong>
                        </span>
                      )}
                      <span>
                        文档元数据:{' '}
                        <strong className="text-[var(--color-text-primary)]">
                          {preservationReport.hasSourceDocument ? '已保留' : '无'}
                        </strong>
                      </span>
                      <span>
                        保真导出相对标准导出的增量:{' '}
                        <strong className="text-[var(--color-text-primary)]">
                          {formatRestoredPools(preservationReport.restoredPools)}
                        </strong>
                      </span>
                    </div>
                    {preservationReport.normalizedShallowDiffs.length > 0 && (
                      <div className="mt-2 border-t border-[var(--border)] pt-2 text-[12px] leading-[1.5] text-[var(--color-text-secondary)]">
                        保真往返与标准 IR 导出的浅层结构差异：
                        {preservationReport.normalizedShallowDiffs.slice(0, 6).join('；')}
                      </div>
                    )}
                    {preservationReport.normalizedUnavailableReason != null && (
                      <div className="mt-2 border-t border-[var(--border)] pt-2 text-[12px] leading-[1.5] text-[var(--color-text-secondary)]">
                        标准 IR 导出不可用：{preservationReport.normalizedUnavailableReason}
                      </div>
                    )}
                  </div>
                )}
              </details>
            )}

            {/* Shallow Diff Summary */}
            {shallowDiffSummary.length > 0 && (
              <div className="ui-card ui-workspace-wide">
                <h4 className="mb-2 text-[14px] leading-[1.6] font-medium text-[var(--color-text-emphasis)]">
                  浅层结构差异
                </h4>
                <div className="max-h-[260px] overflow-y-auto font-mono text-[12px] leading-[1.6] text-[var(--color-text-secondary)]">
                  {shallowDiffSummary.map((line, index) => (
                    <div key={index} className="border-b border-[var(--border)] px-2 py-1">
                      {line}
                    </div>
                  ))}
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

function countAssets(data: LottieJSON | null): number {
  if (!data) {
    return 0;
  }
  const assets = (data as unknown as { assets?: unknown[] }).assets;

  return Array.isArray(assets) ? assets.length : 0;
}

function countFonts(data: LottieJSON | null): number {
  if (!data) {
    return 0;
  }
  const list = (data as unknown as { fonts?: { list?: unknown[] } }).fonts?.list;

  return Array.isArray(list) ? list.length : 0;
}

function formatRestoredPools(pools: Record<string, number>): string {
  const entries = Object.entries(pools);

  return entries.length === 0 ? '0' : entries.map(([pool, count]) => `${pool} +${count}`).join(', ');
}

function buildDownloadBaseName(activeFile: string | null): string {
  if (activeFile == null || activeFile === '') {
    return 'lottie-scene';
  }
  const tail = activeFile.split('/').pop() ?? 'lottie-scene';
  const stripped = tail.replace(/\.(json|zip)$/i, '').trim();

  return stripped === '' ? 'lottie-scene' : stripped;
}
