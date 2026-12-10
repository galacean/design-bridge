import {
  IRShapePrimitiveType, IRTrimPathMode,
  type IRCustomShape, type IREllipseShape, type IRPolygonShape,
  type IRRectangleShape, type IRShape, type IRShapeTrimPath, type IRStarShape,
} from '@galacean/animation-ir';
import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type { AnimatedProperty, Shape } from '@lottie-animation-community/lottie-types';
import { normalizeJSONValue } from '../../common/json-normalization';
import {
  combineIRScalarPairProperty,
  convertIRScalarProperty,
  convertIRVec2Property,
} from './convert-ir-keyframe';
import { convertIRShapeStylesToLottie } from './convert-ir-shape-paint';
import {
  buildEpochVisibilityOpacity,
  convertIRBezierSubpathProperty,
  splitCustomPathsIntoTopologyEpochs,
  type CustomPathTopologyEpoch,
} from './convert-ir-shape-path';

export interface ConvertIRShapesOptions {
  shapes: readonly IRShape[];
  layerPath: string;
  layerId: string;
  diagnostics: ConversionDiagnostic[];
}

function buildRectangleGeometry(
  shape: IRRectangleShape,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Rectangle {
  return {
    ty: 'rc',
    d: 1,
    p: { a: 0, k: [0, 0] },
    s: combineIRScalarPairProperty(
      shape.width,
      shape.height,
      0,
      0,
      1,
      1,
      { path: `${shapePath}.size`, sourceId: layerId, diagnostics },
    ),
    r: convertIRScalarProperty(shape.cornerRadius, 0, 1, {
      path: `${shapePath}.cornerRadius`,
      sourceId: layerId,
      diagnostics,
    }),
  };
}

function buildEllipseGeometry(
  shape: IREllipseShape,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Ellipse {
  return {
    ty: 'el',
    d: 1,
    p: { a: 0, k: [0, 0] },
    s: combineIRScalarPairProperty(
      shape.xRadius,
      shape.yRadius,
      0,
      0,
      2,
      2,
      { path: `${shapePath}.size`, sourceId: layerId, diagnostics },
    ),
  };
}

function buildPolygonGeometry(
  shape: IRPolygonShape,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Polygon {
  return {
    ty: 'sr',
    sy: 2,
    d: 1,
    p: { a: 0, k: [0, 0] },
    pt: { a: 0, k: shape.pointCount },
    r: { a: 0, k: 0 },
    or: convertIRScalarProperty(shape.radius, 0, 1, {
      path: `${shapePath}.radius`,
      sourceId: layerId,
      diagnostics,
    }),
    os: convertIRScalarProperty(shape.roundness, 0, 1, {
      path: `${shapePath}.roundness`,
      sourceId: layerId,
      diagnostics,
    }),
  };
}

function buildStarGeometry(
  shape: IRStarShape,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Star {
  return {
    ty: 'sr',
    sy: 1,
    d: 1,
    p: { a: 0, k: [0, 0] },
    pt: { a: 0, k: shape.pointCount },
    r: { a: 0, k: 0 },
    ir: convertIRScalarProperty(shape.innerRadius, 0, 1, {
      path: `${shapePath}.innerRadius`,
      sourceId: layerId,
      diagnostics,
    }),
    or: convertIRScalarProperty(shape.outerRadius, 0, 1, {
      path: `${shapePath}.outerRadius`,
      sourceId: layerId,
      diagnostics,
    }),
    is: convertIRScalarProperty(shape.innerRoundness, 0, 1, {
      path: `${shapePath}.innerRoundness`,
      sourceId: layerId,
      diagnostics,
    }),
    os: convertIRScalarProperty(shape.outerRoundness, 0, 1, {
      path: `${shapePath}.outerRoundness`,
      sourceId: layerId,
      diagnostics,
    }),
  };
}

function buildEpochPathGeometries(
  epoch: CustomPathTopologyEpoch,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Path[] {
  const paths: Shape.Path[] = [];

  for (let subpathIndex = 0; subpathIndex < epoch.subpathCount; subpathIndex++) {
    paths.push({
      ty: 'sh',
      d: 1,
      ks: convertIRBezierSubpathProperty(epoch.customPaths, subpathIndex, {
        path: `${shapePath}.customPaths[${subpathIndex}]`,
        sourceId: layerId,
        diagnostics,
      }),
    });
  }

  return paths;
}

function buildPrimitiveGeometry(
  shape: Exclude<IRShape, IRCustomShape>,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Value {
  switch (shape.primitiveType) {
    case IRShapePrimitiveType.Rectangle:
      return buildRectangleGeometry(shape, shapePath, layerId, diagnostics);
    case IRShapePrimitiveType.Ellipse:
      return buildEllipseGeometry(shape, shapePath, layerId, diagnostics);
    case IRShapePrimitiveType.Polygon:
      return buildPolygonGeometry(shape, shapePath, layerId, diagnostics);
    case IRShapePrimitiveType.Star:
      return buildStarGeometry(shape, shapePath, layerId, diagnostics);
  }
}

function buildTrimModifier(
  trimPath: IRShapeTrimPath,
  shapePath: string,
  layerId: string,
  diagnostics: ConversionDiagnostic[],
): Shape.Trim {
  return {
    ty: 'tm',
    s: convertIRScalarProperty(trimPath.start, 0, 100, {
      path: `${shapePath}.trimPath.start`,
      sourceId: layerId,
      diagnostics,
    }),
    e: convertIRScalarProperty(trimPath.end, 1, 100, {
      path: `${shapePath}.trimPath.end`,
      sourceId: layerId,
      diagnostics,
    }),
    o: convertIRScalarProperty(trimPath.offset, 0, 360, {
      path: `${shapePath}.trimPath.offset`,
      sourceId: layerId,
      diagnostics,
    }),
    m: trimPath.mode === IRTrimPathMode.Sequential ? 2 : 1,
  };
}

function buildShapeGroupTransform(
  position: AnimatedProperty.Position,
  opacity: AnimatedProperty.Value,
): Shape.Transform {
  return {
    ty: 'tr',
    p: position,
    a: { a: 0, k: [0, 0] },
    s: { a: 0, k: [100, 100] },
    r: { a: 0, k: 0 },
    o: opacity,
  };
}

/**
 * Converts IR bottom-to-top `IRShape[]` entries into Lottie top-to-bottom `Shape.Group[]` items.
 */
export function convertIRShapesToLottie(options: ConvertIRShapesOptions): Shape.Group[] {
  const { shapes, layerPath, layerId, diagnostics } = options;
  const groups: Shape.Group[] = [];

  for (let index = 0; index < shapes.length; index++) {
    const shape = shapes[index];
    const shapePath = `${layerPath}.content.shapes[${index}]`;
    const styles = convertIRShapeStylesToLottie(shape.fills, shape.strokes, shape.fillRule, {
      shapePath,
      layerId,
      diagnostics,
    });

    if (styles.length === 0) {
      continue;
    }

    const trimModifier = shape.trimPath != null
      ? buildTrimModifier(shape.trimPath, shapePath, layerId, diagnostics)
      : undefined;
    const groupPosition = convertIRVec2Property(shape.position, [0, 0], {
      path: `${shapePath}.position`,
      sourceId: layerId,
      diagnostics,
    }, { scalarHandles: true, allowSpatial: false });

    if (shape.primitiveType !== IRShapePrimitiveType.Custom) {
      const geometry = buildPrimitiveGeometry(shape, shapePath, layerId, diagnostics);
      const groupTransform = buildShapeGroupTransform(groupPosition, { a: 0, k: 100 });

      groups.push({
        ty: 'gr',
        nm: `shape-${index}`,
        it: [geometry, ...(trimModifier != null ? [trimModifier] : []), ...styles, groupTransform],
      });
      continue;
    }

    const epochs = splitCustomPathsIntoTopologyEpochs(shape.customPaths).filter(epoch => epoch.subpathCount > 0);

    for (let epochIndex = 0; epochIndex < epochs.length; epochIndex++) {
      const epoch = epochs[epochIndex];
      const geometries = buildEpochPathGeometries(epoch, shapePath, layerId, diagnostics);
      const epochTrim = trimModifier == null || epochs.length === 1
        ? trimModifier
        : normalizeJSONValue(trimModifier);
      const epochStyles = epochs.length === 1 ? styles : normalizeJSONValue(styles);
      const epochPosition = epochs.length === 1 ? groupPosition : normalizeJSONValue(groupPosition);
      const epochOpacity = buildEpochVisibilityOpacity(epoch.startFrame, epoch.endFrame);
      const groupTransform = buildShapeGroupTransform(epochPosition, epochOpacity);

      groups.push({
        ty: 'gr',
        nm: epochs.length === 1 ? `shape-${index}` : `shape-${index}-epoch-${epochIndex}`,
        it: [...geometries, ...(epochTrim != null ? [epochTrim] : []), ...epochStyles, groupTransform],
      });
    }
  }

  return groups.reverse();
}
