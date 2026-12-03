import {
  BezierKeyframeType,
  DataType,
  EndBehavior,
  ItemType,
  RenderMode,
  ValueType,
} from '@galacean/effects-specification';
import { convertGEToIR } from '@galacean/ge-ir';
import { convertIRToLottie, type LottieJSON } from '@galacean/lottie-ir';

const DEMO_SPRITE_SHEET_DATA_URL = [
  'data:image/png;base64,',
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAfklEQVR42u3ZMRHAMAwEQeFM4wkO0woB',
  'QzAip3WjVo32Zp7Ath+neQEAwNUzapb1Rc0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA+AYBAAAA',
  'oDFA7FWyrPnWDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIBvEEC/fpAfRP/+Q0YQAAAAAElFTkSuQmCC',
].join('');

export interface GEToLottieStageDiagnostic {
  stage: 'GE → IR' | 'IR → Lottie';
  severity: 'info' | 'warning';
  code: string;
  message: string;
  sourceId?: string;
}

export interface GEToLottieConversionStats {
  geToIRMs: number;
  irToLottieMs: number;
  totalMs: number;
  sourceItemCount: number;
  irCompositionCount: number;
  irLayerCount: number;
  lottieLayerCount: number;
  lottieAssetCount: number;
  width: number;
  height: number;
  frameRate: number;
  inPoint: number;
  outPoint: number;
  is3D: boolean;
}

export interface GEToLottieConvertOptions {
  frameRate: number;
  resourceBaseUrl?: string;
}

export interface GEToLottieConversionResult {
  source: Record<string, unknown>;
  previewSource: Record<string, unknown>;
  lottieAnimation: LottieJSON | null;
  lottieJsonText: string;
  diagnostics: GEToLottieStageDiagnostic[];
  stats: GEToLottieConversionStats | null;
  error: string | null;
}

export function convertGEInputToLottie(
  json: string,
  options: GEToLottieConvertOptions,
): GEToLottieConversionResult {
  const parsed: unknown = JSON.parse(json);

  if (
    parsed == null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !('compositions' in parsed) ||
    !Array.isArray(parsed.compositions) ||
    parsed.compositions.length === 0
  ) {
    throw new TypeError('请输入包含 compositions 的 GE 场景 JSON。');
  }
  if (!Number.isFinite(options.frameRate) || options.frameRate <= 0) {
    throw new TypeError('转换帧率必须是大于 0 的有限数。');
  }

  const source = parsed as Record<string, unknown>;
  const previewSource = resolvePreviewSourceUrls(source, options.resourceBaseUrl);
  const diagnostics: GEToLottieStageDiagnostic[] = [];
  let stage: 'GE → IR' | 'IR → Lottie' = 'GE → IR';

  try {
    const geStart = performance.now();
    const geResult = convertGEToIR(structuredClone(source), {
      frameRate: options.frameRate,
      ...(options.resourceBaseUrl !== undefined && options.resourceBaseUrl !== ''
        ? { resourceBaseUrl: options.resourceBaseUrl }
        : {}),
    });
    const geToIRMs = performance.now() - geStart;

    for (const item of geResult.diagnostics) {
      diagnostics.push({
        stage: 'GE → IR',
        severity: item.severity,
        code: item.code,
        message: item.message,
        ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
      });
    }

    stage = 'IR → Lottie';
    const lottieStart = performance.now();
    const lottieResult = convertIRToLottie(geResult.scene);
    const irToLottieMs = performance.now() - lottieStart;

    for (const item of lottieResult.diagnostics) {
      diagnostics.push({
        stage: 'IR → Lottie',
        severity: item.severity,
        code: item.code,
        message: item.message,
        ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
      });
    }

    const animation = lottieResult.animation;
    const irCompositions = Object.values(geResult.scene.compositions);
    const irLayerCount = irCompositions.reduce((sum, comp) => sum + comp.layers.length, 0);
    const sourceItems = Array.isArray(source['items']) ? source['items'] : [];
    const stats: GEToLottieConversionStats = {
      geToIRMs,
      irToLottieMs,
      totalMs: geToIRMs + irToLottieMs,
      sourceItemCount: sourceItems.length,
      irCompositionCount: irCompositions.length,
      irLayerCount,
      lottieLayerCount: animation.layers.length,
      lottieAssetCount: Array.isArray(animation.assets) ? animation.assets.length : 0,
      width: animation.w,
      height: animation.h,
      frameRate: animation.fr ?? options.frameRate,
      inPoint: animation.ip,
      outPoint: animation.op,
      is3D: animation.ddd === 1,
    };

    return {
      source,
      previewSource,
      lottieAnimation: animation,
      lottieJsonText: JSON.stringify(animation, null, 2),
      diagnostics,
      stats,
      error: null,
    };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);

    return {
      source,
      previewSource,
      lottieAnimation: null,
      lottieJsonText: '',
      diagnostics,
      stats: null,
      error: `${stage} 转换失败：${message}`,
    };
  }
}

export function createDemoGESceneJson(): string {
  const easeCurve = (v0: number, v1: number) => [
    ValueType.BEZIER_CURVE,
    [
      [BezierKeyframeType.EASE_OUT, [0, v0, 0.4, v0]],
      [BezierKeyframeType.EASE_IN, [0.6, v1, 1, v1]],
    ],
  ];

  const demoScene = {
    version: '3.6',
    type: 'ge',
    compositionId: 'demo-comp',
    requires: [],
    compositions: [
      {
        id: 'demo-comp',
        name: 'GE to Lottie Demo',
        duration: 2,
        startTime: 0,
        endBehavior: EndBehavior.restart,
        previewSize: [480, 360],
        camera: { fov: 60, far: 20, near: 0.1, position: [0, 0, 8], clipMode: 1 },
        components: [{ id: 'demo-comp-component' }],
        items: [
          { id: 'item-orbit-null' },
          { id: 'item-orbit-card' },
          { id: 'item-sprite-sheet' },
        ],
      },
    ],
    images: [
      { id: 'img-quad-sheet', url: DEMO_SPRITE_SHEET_DATA_URL },
    ],
    textures: [
      { id: 'tex-quad-sheet', dataType: DataType.Texture, source: { id: 'img-quad-sheet' } },
    ],
    items: [
      {
        id: 'item-orbit-null',
        name: 'orbit-pivot',
        type: ItemType.null,
        duration: 2,
        delay: 0,
        endBehavior: EndBehavior.restart,
        visible: true,
        children: [{ id: 'item-orbit-card' }],
        transform: {
          position: { x: -1.4, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      },
      {
        id: 'item-orbit-card',
        name: 'orbit-card',
        parentId: 'item-orbit-null',
        type: ItemType.sprite,
        duration: 2,
        delay: 0,
        endBehavior: EndBehavior.restart,
        visible: true,
        transform: {
          position: { x: 1.1, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          size: { x: 0.9, y: 0.9 },
        },
        components: [{ id: 'comp-orbit-card' }],
      },
      {
        id: 'item-sprite-sheet',
        name: 'quad-sheet-sequence',
        type: ItemType.sprite,
        duration: 2,
        delay: 0,
        endBehavior: EndBehavior.restart,
        visible: true,
        transform: {
          position: { x: 1.6, y: 0, z: 0 },
          eulerHint: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
          size: { x: 1.6, y: 1.6 },
        },
        components: [{ id: 'comp-sprite-sheet' }],
      },
    ],
    components: [
      {
        id: 'demo-comp-component',
        dataType: DataType.CompositionComponent,
        item: { id: 'demo-comp' },
        items: [
          { id: 'item-orbit-null' },
          { id: 'item-orbit-card' },
          { id: 'item-sprite-sheet' },
        ],
        timelineAsset: { id: 'timeline-demo' },
        sceneBindings: [
          { key: { id: 'track-orbit-null' }, value: { id: 'item-orbit-null' } },
          { key: { id: 'track-orbit-card' }, value: { id: 'item-orbit-card' } },
        ],
      },
      {
        id: 'comp-orbit-card',
        dataType: DataType.SpriteComponent,
        item: { id: 'item-orbit-card' },
        options: { startColor: [0.15, 0.82, 0.96, 1] },
        renderer: { renderMode: RenderMode.MESH },
      },
      {
        id: 'comp-sprite-sheet',
        dataType: DataType.SpriteComponent,
        item: { id: 'item-sprite-sheet' },
        options: { startColor: [1, 1, 1, 1] },
        renderer: {
          renderMode: RenderMode.MESH,
          texture: { id: 'tex-quad-sheet' },
        },
        textureSheetAnimation: {
          row: 2,
          col: 2,
          total: 4,
          animate: true,
          loop: true,
        },
      },
    ],
    fonts: [],
    plugins: [],
    miscs: [
      {
        id: 'timeline-demo',
        dataType: DataType.TimelineAsset,
        tracks: [{ id: 'track-orbit-null' }, { id: 'track-orbit-card' }],
      },
      {
        id: 'track-orbit-null',
        dataType: DataType.ObjectBindingTrack,
        children: [{ id: 'track-orbit-null-transform' }],
      },
      {
        id: 'track-orbit-null-transform',
        dataType: DataType.TransformTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.restart, asset: { id: 'asset-orbit-null-tf' } }],
      },
      {
        id: 'asset-orbit-null-tf',
        dataType: DataType.TransformPlayableAsset,
        positionOverLifetime: {
          asMovement: true,
          linearY: easeCurve(-0.5, 0.5),
        },
        rotationOverLifetime: {
          separateAxes: true,
          asRotation: true,
          z: easeCurve(0, -360),
        },
      },
      {
        id: 'track-orbit-card',
        dataType: DataType.ObjectBindingTrack,
        children: [{ id: 'track-orbit-card-transform' }, { id: 'track-orbit-card-color' }],
      },
      {
        id: 'track-orbit-card-transform',
        dataType: DataType.TransformTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.restart, asset: { id: 'asset-orbit-card-tf' } }],
      },
      {
        id: 'asset-orbit-card-tf',
        dataType: DataType.TransformPlayableAsset,
        sizeOverLifetime: {
          separateAxes: false,
          size: easeCurve(0.7, 1.3),
        },
      },
      {
        id: 'track-orbit-card-color',
        dataType: DataType.SpriteColorTrack,
        clips: [{ start: 0, duration: 2, endBehavior: EndBehavior.restart, asset: { id: 'asset-orbit-card-color' } }],
      },
      {
        id: 'asset-orbit-card-color',
        dataType: DataType.SpriteColorPlayableAsset,
        colorOverLifetime: {
          opacity: easeCurve(0.35, 1),
        },
      },
    ],
  };

  return JSON.stringify(demoScene, null, 2);
}

function resolvePreviewSourceUrls(
  source: Record<string, unknown>,
  resourceBaseUrl?: string,
): Record<string, unknown> {
  const cloned = structuredClone(source);

  if (resourceBaseUrl === undefined || resourceBaseUrl === '' || !URL.canParse(resourceBaseUrl)) {
    return cloned;
  }

  const images = cloned['images'];

  if (!Array.isArray(images)) {
    return cloned;
  }

  for (const entry of images) {
    if (entry != null && typeof entry === 'object' && 'url' in entry) {
      const record = entry as Record<string, unknown>;
      const rawUrl = record['url'];

      if (
        typeof rawUrl === 'string' &&
        rawUrl !== '' &&
        !/^[a-z][a-z0-9+.-]*:/i.test(rawUrl) &&
        URL.canParse(rawUrl, resourceBaseUrl)
      ) {
        record['url'] = new URL(rawUrl, resourceBaseUrl).href;
      }
    }
  }

  return cloned;
}
