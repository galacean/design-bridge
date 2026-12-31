import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';

type LottieDiagnosticCode =
  | 'unsupported-layer-type' | 'unsupported-shape-type' | 'unsupported-shape-feature'
  | 'unsupported-mask' | 'unsupported-track-matte' | 'unsupported-time-remap'
  | 'unsupported-expression' | 'unsupported-layer-effect' | 'unsupported-layer-style'
  | 'unsupported-text-animator'
  | 'missing-font' | 'missing-image-asset' | 'missing-text-data' | 'invalid-solid-layer'
  | 'invalid-stretch-ratio' | 'separated-position-fallback' | 'animated-anchor-fallback'
  | 'animated-gradient-fallback' | 'duplicate-layer-index' | 'unsupported-text-glyphs'
  | 'cyclic-parent-broken' | 'cyclic-precomp-broken';

interface CreateLottieDiagnosticOptions {
  code: LottieDiagnosticCode;
  message: string;
  layerInd?: number;
  featureKinds?: string[];
}

function resolveDiagnosticAction(code: LottieDiagnosticCode): ConversionDiagnostic['action'] {
  switch (code) {
    case 'invalid-stretch-ratio':
    case 'separated-position-fallback':
    case 'animated-anchor-fallback':
    case 'animated-gradient-fallback':
    case 'duplicate-layer-index':
    case 'unsupported-text-glyphs':
    case 'unsupported-text-animator':
    case 'unsupported-time-remap':
    case 'unsupported-expression':
    case 'missing-font':
      return 'approximated';
    case 'missing-image-asset':
    case 'invalid-solid-layer':
    case 'cyclic-parent-broken':
    case 'cyclic-precomp-broken':
    case 'unsupported-mask':
    case 'unsupported-track-matte':
    case 'unsupported-layer-effect':
    case 'unsupported-layer-style':
    case 'unsupported-shape-feature':
    case 'unsupported-shape-type':
    case 'missing-text-data':
      return 'dropped';
    case 'unsupported-layer-type':
      return 'unsupported';
  }
}

/** Creates a source-scoped warning for a normalized, approximated, or dropped Lottie feature. */
export function createLottieDiagnostic(options: CreateLottieDiagnosticOptions): ConversionDiagnostic {
  return {
    code: `LOTTIE_${options.code.replaceAll('-', '_').toUpperCase()}`,
    severity: 'warning',
    action: resolveDiagnosticAction(options.code),
    path: '$.layers',
    ...(options.layerInd != null && { sourceId: String(options.layerInd) }),
    feature: options.featureKinds?.join(',') ?? options.code,
    message: options.message,
  };
}

export type IRToLottieDiagnosticCode =
  | 'unsupported-layer-type'
  | 'unsupported-layer-as-parent-null'
  | 'unsupported-paint'
  | 'unsupported-matte'
  | 'unsupported-text-feature'
  | 'precomp-clip-forced'
  | 'end-behavior-approximated'
  | 'solid-alpha-normalized'
  | 'discontinuous-keyframe-approximated'
  | 'nonlinear-animation-approximated'
  | 'elliptical-gradient-approximated'
  | 'gradient-stop-count-approximated'
  | 'text-alpha-approximated'
  | 'text-layout-approximated'
  | 'text-style-range-approximated';

interface CreateIRToLottieDiagnosticOptions {
  code: IRToLottieDiagnosticCode;
  path: string;
  message: string;
  sourceId?: string;
  feature?: string;
}

function resolveExportDiagnosticMeta(code: IRToLottieDiagnosticCode): {
  severity: ConversionDiagnostic['severity'];
  action: ConversionDiagnostic['action'];
} {
  switch (code) {
    case 'solid-alpha-normalized':
      return { severity: 'info', action: 'normalized' };
    case 'precomp-clip-forced':
    case 'end-behavior-approximated':
    case 'discontinuous-keyframe-approximated':
    case 'text-alpha-approximated':
    case 'text-layout-approximated':
      return { severity: 'info', action: 'approximated' };
    case 'unsupported-layer-as-parent-null':
    case 'nonlinear-animation-approximated':
    case 'elliptical-gradient-approximated':
    case 'gradient-stop-count-approximated':
    case 'text-style-range-approximated':
      return { severity: 'warning', action: 'approximated' };
    case 'unsupported-paint':
    case 'unsupported-matte':
      return { severity: 'warning', action: 'dropped' };
    case 'unsupported-layer-type':
    case 'unsupported-text-feature':
      return { severity: 'warning', action: 'unsupported' };
  }
}

/** Creates a structured export diagnostic for normalized, approximated, or unsupported IR features. */
export function createIRToLottieDiagnostic(options: CreateIRToLottieDiagnosticOptions): ConversionDiagnostic {
  const { severity, action } = resolveExportDiagnosticMeta(options.code);

  return {
    code: `IR_TO_LOTTIE_${options.code.replaceAll('-', '_').toUpperCase()}`,
    severity,
    action,
    path: options.path,
    ...(options.sourceId != null && { sourceId: options.sourceId }),
    feature: options.feature ?? options.code,
    message: options.message,
  };
}
