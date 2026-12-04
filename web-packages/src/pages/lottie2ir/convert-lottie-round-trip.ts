import {
  convertIRToLottie,
  convertLottieToIR,
  type LottieJSON,
  type LottieToIRPreservedData,
  type LottieZipResources,
} from '@galacean/lottie-ir';

export type LottieRoundTripMode = 'preserved-data' | 'normalized';

export interface LottieRoundTripDiagnostic {
  stage: 'Lottie → IR' | 'IR → Lottie';
  severity: 'info' | 'warning';
  code: string;
  message: string;
  sourceId?: string;
}

export interface LottiePreservationReport {
  layerCount: number;
  fieldCount: number;
  compositionBindingCount: number;
  assetBindingCount: number;
  unmappedAssetCount: number;
  unmappedLayerCount: number;
  hasSourceDocument: boolean;
  restoredPools: Record<string, number>;
  normalizedShallowDiffs: string[];
  normalizedUnavailableReason?: string;
}

export interface LottieConversionTiming {
  lottieToIR: number;
  preservedDataIRToLottie: number;
  normalizedIRToLottie: number | null;
  selectedRoundTrip: number | null;
}

export interface LottieRoundTripResult {
  originalData: LottieJSON;
  previewOriginalData: LottieJSON;
  roundTripData: LottieJSON | null;
  previewRoundTripData: LottieJSON | null;
  roundTripJsonText: string;
  timing: LottieConversionTiming;
  shallowDiffs: string[];
  preservationReport: LottiePreservationReport;
  diagnostics: LottieRoundTripDiagnostic[];
  statusMessage: string;
  isError: boolean;
}

export function runLottieRoundTripComparison(
  jsonStr: string,
  mode: LottieRoundTripMode,
  options?: {
    resourceBaseUrl?: string;
    zipResources?: LottieZipResources;
  },
): LottieRoundTripResult {
  const parsed: unknown = JSON.parse(jsonStr);

  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed) || !('layers' in parsed)) {
    throw new TypeError('请输入包含 layers 的有效 Lottie JSON。');
  }

  const sourceLottie = parsed as LottieJSON;
  const previewOriginalData = resolveLottiePreviewAssetUrls(
    sourceLottie,
    options?.resourceBaseUrl,
    options?.zipResources,
  );

  const importStart = performance.now();
  const imported = convertLottieToIR(structuredClone(sourceLottie), {
    ...(options?.resourceBaseUrl !== undefined && options.resourceBaseUrl !== ''
      ? { resourceBaseUrl: options.resourceBaseUrl }
      : {}),
    ...(options?.zipResources !== undefined ? { zipResources: options.zipResources } : {}),
  });
  const lottieToIR = performance.now() - importStart;

  const importDiagnostics: LottieRoundTripDiagnostic[] = imported.diagnostics.map(item => ({
    stage: 'Lottie → IR',
    severity: item.severity,
    code: item.code,
    message: item.message,
    ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
  }));

  const preservedStart = performance.now();
  const preservedExport = convertIRToLottie(imported.scene, { preservedData: imported.preservedData });
  const preservedDataIRToLottie = performance.now() - preservedStart;
  const preservedLottie = preservedExport.animation;

  let normalizedLottie: LottieJSON | null = null;
  let normalizedIRToLottie: number | null = null;
  let normalizedExportDiagnostics: LottieRoundTripDiagnostic[] = [];
  let normalizedUnavailableReason: string | undefined;

  try {
    const normalizedStart = performance.now();
    const normalizedExport = convertIRToLottie(imported.scene);

    normalizedLottie = normalizedExport.animation;
    normalizedIRToLottie = performance.now() - normalizedStart;
    normalizedExportDiagnostics = normalizedExport.diagnostics.map(item => ({
      stage: 'IR → Lottie',
      severity: item.severity,
      code: item.code,
      message: item.message,
      ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
    }));
  } catch (error) {
    normalizedUnavailableReason = error instanceof Error ? error.message : String(error);
  }

  const preservedExportDiagnostics: LottieRoundTripDiagnostic[] = preservedExport.diagnostics.map(item => ({
    stage: 'IR → Lottie',
    severity: item.severity,
    code: item.code,
    message: item.message,
    ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
  }));

  const preservationReport = buildLottiePreservationReport(
    imported.preservedData,
    preservedLottie,
    normalizedLottie,
    normalizedUnavailableReason,
  );

  if (mode === 'normalized' && (normalizedLottie == null || normalizedIRToLottie == null)) {
    return {
      originalData: sourceLottie,
      previewOriginalData,
      roundTripData: null,
      previewRoundTripData: null,
      roundTripJsonText: '',
      timing: {
        lottieToIR,
        preservedDataIRToLottie,
        normalizedIRToLottie,
        selectedRoundTrip: null,
      },
      shallowDiffs: [],
      preservationReport,
      diagnostics: importDiagnostics,
      statusMessage: `标准 IR 导出不可用：${normalizedUnavailableReason ?? '无法生成 Lottie JSON'}`,
      isError: true,
    };
  }

  const selectedLottie = mode === 'preserved-data' ? preservedLottie : normalizedLottie!;
  const selectedExportMs = mode === 'preserved-data' ? preservedDataIRToLottie : normalizedIRToLottie!;
  const selectedRoundTrip = lottieToIR + selectedExportMs;
  const selectedExportDiagnostics = mode === 'preserved-data'
    ? preservedExportDiagnostics
    : normalizedExportDiagnostics;
  const diagnostics = [...importDiagnostics, ...selectedExportDiagnostics];
  const shallowDiffs = computeLottieShallowStructureDiff(sourceLottie, selectedLottie);
  const diffLabel = shallowDiffs.length === 0 ? '浅层结构一致' : `${shallowDiffs.length} 处浅层结构差异`;
  const diagLabel = diagnostics.length === 0 ? '' : ` · ${diagnostics.length} 条诊断`;

  return {
    originalData: sourceLottie,
    previewOriginalData,
    roundTripData: selectedLottie,
    previewRoundTripData: resolveLottiePreviewAssetUrls(
      selectedLottie,
      options?.resourceBaseUrl,
      options?.zipResources,
    ),
    roundTripJsonText: JSON.stringify(selectedLottie, null, 2),
    timing: {
      lottieToIR,
      preservedDataIRToLottie,
      normalizedIRToLottie,
      selectedRoundTrip,
    },
    shallowDiffs,
    preservationReport,
    diagnostics,
    statusMessage:
      `${mode === 'preserved-data' ? '保真往返' : '标准 IR 导出'} 完成 ` +
      `(${selectedRoundTrip.toFixed(1)}ms) — ${diffLabel}${diagLabel}`,
    isError: false,
  };
}

export function computeLottieShallowStructureDiff(
  sourceLottie: LottieJSON,
  roundTripLottie: LottieJSON,
): string[] {
  const diffs: string[] = [];
  const srcRecord = sourceLottie as unknown as Record<string, unknown>;
  const dstRecord = roundTripLottie as unknown as Record<string, unknown>;

  for (const field of ['fr', 'ip', 'op', 'w', 'h', 'ddd'] as const) {
    const a = srcRecord[field] ?? (field === 'ddd' ? 0 : undefined);
    const b = dstRecord[field] ?? (field === 'ddd' ? 0 : undefined);

    if (a !== b) {
      diffs.push(`${field}: ${String(a)} → ${String(b)}`);
    }
  }

  const arrayPools: Array<[string, unknown[], unknown[]]> = [
    ['layers', sourceLottie.layers ?? [], roundTripLottie.layers ?? []],
    ['assets', (srcRecord['assets'] as unknown[] | undefined) ?? [], (dstRecord['assets'] as unknown[] | undefined) ?? []],
    [
      'fonts',
      ((srcRecord['fonts'] as { list?: unknown[] } | undefined)?.list) ?? [],
      ((dstRecord['fonts'] as { list?: unknown[] } | undefined)?.list) ?? [],
    ],
    [
      'markers',
      (srcRecord['markers'] as unknown[] | undefined) ?? [],
      (dstRecord['markers'] as unknown[] | undefined) ?? [],
    ],
  ];

  for (const [label, a, b] of arrayPools) {
    if (a.length !== b.length) {
      diffs.push(`${label}: 数量不同 (${a.length} → ${b.length})`);
    }
  }

  const layers1 = (sourceLottie.layers ?? []) as unknown as Array<Record<string, unknown>>;
  const layers2 = (roundTripLottie.layers ?? []) as unknown as Array<Record<string, unknown>>;
  const makeKey = (layer: Record<string, unknown>) => `${String(layer['nm'] ?? '')}::ty=${String(layer['ty'] ?? '')}`;
  const count1 = new Map<string, number>();
  const count2 = new Map<string, number>();

  for (const layer of layers1) {
    const key = makeKey(layer);

    count1.set(key, (count1.get(key) ?? 0) + 1);
  }
  for (const layer of layers2) {
    const key = makeKey(layer);

    count2.set(key, (count2.get(key) ?? 0) + 1);
  }

  for (const [key, c1] of count1) {
    const c2 = count2.get(key) ?? 0;

    if (c2 < c1) {
      diffs.push(`layer ${key}: ${c1} → ${c2}`);
    }
  }
  for (const [key, c2] of count2) {
    const c1 = count1.get(key) ?? 0;

    if (c2 > c1) {
      diffs.push(`layer ${key}: ${c1} → ${c2} (新增)`);
    }
  }

  return diffs;
}

export function createDemoLottieJson(): string {
  const demoLottie = {
    v: '5.7.6',
    fr: 30,
    ip: 0,
    op: 60,
    w: 420,
    h: 320,
    nm: 'lottie-ir-roundtrip-demo',
    ddd: 0,
    meta: { g: 'design-bridge-demo' },
    markers: [{ cm: 'loop-cycle', tm: 0, dr: 60 }],
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: 'shape-accent-ring',
        sr: 1,
        ks: {
          o: { a: 0, k: 90 },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0], i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } },
              { t: 60, s: [180] },
            ],
          },
          p: { a: 0, k: [285, 160, 0] },
          a: { a: 0, k: [0, 0, 0] },
          s: { a: 0, k: [100, 100, 100] },
        },
        ao: 0,
        shapes: [
          {
            ty: 'gr',
            nm: 'ring-group',
            it: [
              {
                ty: 'rc',
                d: 1,
                s: { a: 0, k: [88, 88] },
                p: { a: 0, k: [0, 0] },
                r: { a: 0, k: 20 },
              },
              {
                ty: 'st',
                c: { a: 0, k: [1, 0.71, 0, 1] },
                o: { a: 0, k: 100 },
                w: { a: 0, k: 8 },
                lc: 2,
                lj: 2,
              },
              {
                ty: 'tr',
                p: { a: 0, k: [0, 0] },
                a: { a: 0, k: [0, 0] },
                s: { a: 0, k: [100, 100] },
                r: { a: 0, k: 0 },
                o: { a: 0, k: 100 },
              },
            ],
          },
        ],
        ip: 0,
        op: 60,
        st: 0,
        bm: 0,
      },
      {
        ddd: 0,
        ind: 2,
        ty: 1,
        nm: 'animated-solid-card',
        sw: 96,
        sh: 96,
        sc: '#00d1c1',
        sr: 1,
        ks: {
          o: {
            a: 1,
            k: [
              { t: 0, s: [100], i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } },
              { t: 30, s: [45], i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } },
              { t: 60, s: [100] },
            ],
          },
          r: {
            a: 1,
            k: [
              { t: 0, s: [0], i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } },
              { t: 60, s: [360] },
            ],
          },
          p: {
            s: true,
            x: { a: 0, k: 135 },
            y: {
              a: 1,
              k: [
                { t: 0, s: [115], i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } },
                { t: 30, s: [205], i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } },
                { t: 60, s: [115] },
              ],
            },
          },
          a: { a: 0, k: [48, 48, 0] },
          s: {
            a: 1,
            k: [
              { t: 0, s: [85, 85, 100], i: { x: [0.4, 0.4, 0.4], y: [1, 1, 1] }, o: { x: [0.6, 0.6, 0.6], y: [0, 0, 0] } },
              { t: 30, s: [120, 120, 100], i: { x: [0.4, 0.4, 0.4], y: [1, 1, 1] }, o: { x: [0.6, 0.6, 0.6], y: [0, 0, 0] } },
              { t: 60, s: [85, 85, 100] },
            ],
          },
        },
        ao: 0,
        ip: 0,
        op: 60,
        st: 0,
        bm: 0,
      },
    ],
  };

  return JSON.stringify(demoLottie, null, 2);
}

function buildLottiePreservationReport(
  preservedData: LottieToIRPreservedData,
  preservedLottie: LottieJSON,
  normalizedLottie: LottieJSON | null,
  normalizedUnavailableReason?: string,
): LottiePreservationReport {
  const compBindings = Object.values(preservedData.compositionBindings);
  const layerDataList = compBindings.flatMap(binding => Object.values(binding.layerDataById));
  const unmappedLayerCount = compBindings.reduce(
    (sum, binding) => sum + (binding.unmappedLayers?.length ?? 0),
    0,
  );
  const restoredPools: Record<string, number> = {};

  if (normalizedLottie != null) {
    const pRec = preservedLottie as unknown as Record<string, unknown>;
    const nRec = normalizedLottie as unknown as Record<string, unknown>;
    const poolPairs: Array<[string, number, number]> = [
      ['layers', preservedLottie.layers.length, normalizedLottie.layers.length],
      [
        'assets',
        ((pRec['assets'] as unknown[] | undefined) ?? []).length,
        ((nRec['assets'] as unknown[] | undefined) ?? []).length,
      ],
      [
        'fonts',
        (((pRec['fonts'] as { list?: unknown[] } | undefined)?.list) ?? []).length,
        (((nRec['fonts'] as { list?: unknown[] } | undefined)?.list) ?? []).length,
      ],
      [
        'markers',
        ((pRec['markers'] as unknown[] | undefined) ?? []).length,
        ((nRec['markers'] as unknown[] | undefined) ?? []).length,
      ],
    ];

    for (const [pool, pCount, nCount] of poolPairs) {
      if (pCount > nCount) {
        restoredPools[pool] = pCount - nCount;
      }
    }
  }

  return {
    layerCount: layerDataList.length,
    fieldCount: layerDataList.reduce((sum, data) => sum + Object.keys(data).length, 0),
    compositionBindingCount: compBindings.length,
    assetBindingCount: Object.keys(preservedData.assetBindings).length,
    unmappedAssetCount: preservedData.sourceDocument?.unmappedAssets?.length ?? 0,
    unmappedLayerCount,
    hasSourceDocument: preservedData.sourceDocument != null,
    restoredPools,
    normalizedShallowDiffs: normalizedLottie == null
      ? []
      : computeLottieShallowStructureDiff(preservedLottie, normalizedLottie),
    ...(normalizedUnavailableReason !== undefined ? { normalizedUnavailableReason } : {}),
  };
}

function normalizePreviewArchivePath(rawPath: string): string {
  const segments = rawPath.replace(/[\\/]+/g, '/').split('/');
  const stack: string[] = [];

  for (const segment of segments) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      stack.pop();
    } else {
      stack.push(segment);
    }
  }

  return stack.join('/');
}

function lookupZipResourceDataUrl(rawUrl: string, zipResources: LottieZipResources): string | undefined {
  const joined = rawUrl.startsWith('/')
    ? rawUrl.slice(1)
    : [zipResources.dirPath, rawUrl].filter(Boolean).join('/');
  const normalizedJoined = normalizePreviewArchivePath(joined);
  const normalizedRaw = normalizePreviewArchivePath(rawUrl);

  return zipResources.resources[normalizedJoined]
    ?? zipResources.resources[normalizedRaw]
    ?? zipResources.resources[rawUrl];
}

function resolveLottiePreviewAssetUrls(
  lottieData: LottieJSON,
  resourceBaseUrl?: string,
  zipResources?: LottieZipResources,
): LottieJSON {
  const cloned = structuredClone(lottieData);
  const assets = (cloned as unknown as { assets?: Array<Record<string, unknown>> }).assets;

  if (Array.isArray(assets)) {
    for (const asset of assets) {
      const p = asset['p'];

      if (typeof p !== 'string' || p === '' || asset['e'] === 1 || Array.isArray(asset['layers'])) {
        continue;
      }
      if (/^(?:data:|blob:)/i.test(p)) {
        asset['u'] = '';
        asset['e'] = 1;
        continue;
      }
      if (/^https?:\/\//i.test(p)) {
        asset['u'] = '';
        continue;
      }

      const u = typeof asset['u'] === 'string' ? asset['u'] : '';
      const rawUrl = `${u}${p}`;

      if (zipResources != null) {
        const matched = lookupZipResourceDataUrl(rawUrl, zipResources)
          ?? lookupZipResourceDataUrl(p, zipResources);

        if (matched !== undefined) {
          asset['u'] = '';
          asset['p'] = matched;
          asset['e'] = 1;
          continue;
        }
      }

      if (
        resourceBaseUrl !== undefined &&
        resourceBaseUrl !== '' &&
        URL.canParse(resourceBaseUrl) &&
        !/^[a-z][a-z0-9+.-]*:/i.test(rawUrl) &&
        URL.canParse(rawUrl, resourceBaseUrl)
      ) {
        asset['u'] = '';
        asset['p'] = new URL(rawUrl, resourceBaseUrl).href;
      }
    }
  }

  const fontList = (cloned as unknown as { fonts?: { list?: Array<Record<string, unknown>> } }).fonts?.list;

  if (Array.isArray(fontList)) {
    for (const font of fontList) {
      const fPath = font['fPath'];

      if (typeof fPath !== 'string' || fPath === '' || /^(?:data:|blob:)/i.test(fPath)) {
        continue;
      }

      if (zipResources != null && !/^https?:\/\//i.test(fPath)) {
        const matched = lookupZipResourceDataUrl(fPath, zipResources);

        if (matched !== undefined) {
          font['fPath'] = matched;
          font['origin'] = 3;
          continue;
        }
      }

      if (
        resourceBaseUrl !== undefined &&
        resourceBaseUrl !== '' &&
        URL.canParse(resourceBaseUrl) &&
        !/^[a-z][a-z0-9+.-]*:/i.test(fPath) &&
        URL.canParse(fPath, resourceBaseUrl)
      ) {
        font['fPath'] = new URL(fPath, resourceBaseUrl).href;
      }
    }
  }

  return cloned;
}
