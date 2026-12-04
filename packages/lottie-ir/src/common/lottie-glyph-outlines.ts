import {
  IRLineCap, IRLineJoin, IRPaintType, IRShapePrimitiveType,
  type IRAnimatedProperty, type IRBezierPath, type IRColor, type IRShape, type IRShapePaint, type IRShapeStroke,
} from '@galacean/animation-ir';
import type { Shape, Text } from '@lottie-animation-community/lottie-types';
import type { LottieFont, LottieShapeElement } from '../conversion';
import { isRecord } from './json-normalization';
import { splitLottieFinalText } from './lottie-text-clusters';

export type GlyphFontDescriptor = Pick<LottieFont, 'fName' | 'fFamily' | 'fStyle' | 'ascent'>;

interface BakedGlyphFrame {
  frame: number;
  paths: IRBezierPath[];
  fillColor?: IRColor;
  strokeColor?: IRColor;
  strokeWidth: number;
  strokeOverFill: boolean;
}

function toFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function createEmptyGlyphPlaceholderPaths(): IRBezierPath[] {
  return [{
    closed: false,
    points: [{ x: 0, y: 0 }],
    inTangents: [{ x: 0, y: 0 }],
    outTangents: [{ x: 0, y: 0 }],
  }];
}

function isFiniteColor(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(channel => typeof channel === 'number' && Number.isFinite(channel));
}

function areColorsEqual(left: IRColor | undefined, right: IRColor | undefined): boolean {
  if (left == null || right == null) {
    return left == null && right == null;
  }

  return left.every((channel, index) => Math.abs(channel - right[index]) <= 1e-6);
}

function collectOutlinePaths(items: LottieShapeElement[]): Shape.Path[] | undefined {
  const paths: Shape.Path[] = [];

  for (const item of items) {
    if (item.hd === true) {
      continue;
    }
    if (item.ty === 'gr') {
      const nested = collectOutlinePaths(item.it ?? []);

      if (nested == null) {
        return undefined;
      }
      paths.push(...nested);
    } else if (item.ty === 'sh' && item.ks.a !== 1) {
      paths.push(item);
    } else {
      return undefined;
    }
  }

  return paths;
}

function readStaticOutlineBezier(shItem: Shape.Path, scale: number, offsetX: number, offsetY: number): IRBezierPath | undefined {
  const rawK = (shItem.ks as unknown as Record<string, unknown>)['k'];
  const candidate = Array.isArray(rawK) ? (isRecord(rawK[0]) ? rawK[0] : undefined) : (isRecord(rawK) ? rawK : undefined);

  if (candidate == null || !Array.isArray(candidate['v']) || candidate['v'].length === 0) {
    return undefined;
  }
  const vertices = candidate['v'] as unknown[];
  const rawIn = Array.isArray(candidate['i']) ? candidate['i'] : [];
  const rawOut = Array.isArray(candidate['o']) ? candidate['o'] : [];
  const closed = candidate['c'] === true;

  const points: Array<{ x: number; y: number }> = [];
  const inTangents: Array<{ x: number; y: number }> = [];
  const outTangents: Array<{ x: number; y: number }> = [];

  for (let idx = 0; idx < vertices.length; idx++) {
    const v = vertices[idx];

    if (!Array.isArray(v) || typeof v[0] !== 'number' || !Number.isFinite(v[0]) || typeof v[1] !== 'number' || !Number.isFinite(v[1])) {
      return undefined;
    }
    points.push({ x: v[0] * scale + offsetX, y: v[1] * scale + offsetY });

    const inPt = Array.isArray(rawIn[idx]) ? (rawIn[idx] as unknown[]) : undefined;
    const outPt = Array.isArray(rawOut[idx]) ? (rawOut[idx] as unknown[]) : undefined;

    inTangents.push({
      x: toFinite(inPt?.[0], 0) * scale,
      y: toFinite(inPt?.[1], 0) * scale,
    });
    outTangents.push({
      x: toFinite(outPt?.[0], 0) * scale,
      y: toFinite(outPt?.[1], 0) * scale,
    });
  }

  return { closed, points, inTangents, outTangents };
}

function findEmbeddedGlyph(
  chars: readonly Text.CharacterData[],
  font: GlyphFontDescriptor,
  cluster: string,
): Text.CharacterData | undefined {
  return chars.find(
    glyph => glyph.ch === cluster && glyph.fFamily === font.fFamily && glyph.style === font.fStyle,
  );
}

function wrapGlyphClustersToBox(
  clusters: string[],
  boxWidth: number,
  scale: number,
  tracking: number,
  chars: readonly Text.CharacterData[],
  font: GlyphFontDescriptor,
): string[] | undefined {
  const wrapped = [...clusters];
  let lineWidth = 0;
  let lastSpaceIndex = -1;

  for (let index = 0; index < wrapped.length; index++) {
    const ch = wrapped[index];
    const charCode = ch.charCodeAt(0);
    const isNewline = charCode === 13 || charCode === 3;

    if (ch === ' ') {
      lastSpaceIndex = index;
    } else if (isNewline) {
      lineWidth = 0;
    }

    const glyph = isNewline ? undefined : findEmbeddedGlyph(chars, font, ch);

    if (!isNewline && glyph == null) {
      return undefined;
    }
    const cLength = isNewline ? 0 : (glyph?.w ?? 0) * scale;

    if (lineWidth + cLength > boxWidth && ch !== ' ') {
      if (lastSpaceIndex === -1) {
        if (lineWidth === 0) {
          lineWidth += cLength + tracking;
          continue;
        }
        wrapped.splice(index, 0, '\r');
      } else {
        index = lastSpaceIndex;
        wrapped.splice(index, 1, '\r');
      }
      lastSpaceIndex = -1;
      lineWidth = 0;
    } else {
      lineWidth += cLength + tracking;
    }
  }

  return wrapped;
}

function splitClustersIntoLines(clusters: readonly string[]): string[][] {
  const lines: string[][] = [[]];

  for (const ch of clusters) {
    const code = ch.charCodeAt(0);

    if (code === 13 || code === 3) {
      lines.push([]);
    } else {
      lines[lines.length - 1].push(ch);
    }
  }

  return lines;
}

function bakeSingleDocumentFrame(
  frame: number,
  document: Record<string, unknown>,
  fonts: readonly GlyphFontDescriptor[],
  chars: readonly Text.CharacterData[],
): BakedGlyphFrame | undefined {
  const font = fonts.find(item => item.fName === document['f']);

  if (font == null || typeof document['t'] !== 'string') {
    return undefined;
  }

  const rawFc = document['fc'];
  const fillColor: IRColor | undefined = isFiniteColor(rawFc)
    ? [rawFc[0] ?? 0, rawFc[1] ?? 0, rawFc[2] ?? 0, 1]
    : undefined;
  const rawSw = toFinite(document['sw'], 0);
  const strokeWidth = rawSw > 0 ? rawSw : 0;
  const rawSc = document['sc'];

  if (strokeWidth > 0 && !isFiniteColor(rawSc)) {
    return undefined;
  }
  const strokeColor: IRColor | undefined = strokeWidth > 0 && isFiniteColor(rawSc)
    ? [rawSc[0] ?? 0, rawSc[1] ?? 0, rawSc[2] ?? 0, 1]
    : undefined;
  const strokeOverFill = document['of'] === true;

  if (fillColor == null && strokeColor == null && document['t'].trim() !== '') {
    return undefined;
  }

  const fontSize = toFinite(document['s'], 16);
  const scale = fontSize / 100;
  const tracking = (toFinite(document['tr'], 0) * fontSize) / 1000;
  const rawLh = toFinite(document['lh'], 0);
  const lineHeight = rawLh > 0 ? rawLh : fontSize * 1.2;
  const baselineShift = toFinite(document['ls'], 0);
  const ascent = toFinite(font.ascent, 0) * scale;
  const rawSz = Array.isArray(document['sz']) ? document['sz'] : undefined;
  const boxWidth = rawSz != null ? toFinite(rawSz[0], 0) : undefined;

  if (boxWidth != null && boxWidth <= 0) {
    return undefined;
  }

  const initialClusters = splitLottieFinalText(document['t']);
  const laidOutClusters = boxWidth != null
    ? wrapGlyphClustersToBox(initialClusters, boxWidth, scale, tracking, chars, font)
    : initialClusters;

  if (laidOutClusters == null) {
    return undefined;
  }

  const rawPs = Array.isArray(document['ps']) ? document['ps'] : undefined;
  const psOffsetX = rawPs != null ? toFinite(rawPs[0], 0) : 0;
  const psOffsetY = rawPs != null ? toFinite(rawPs[1], 0) + ascent : 0;
  const justify = toFinite(document['j'], 0);
  const lines = splitClustersIntoLines(laidOutClusters);
  const paths: IRBezierPath[] = [];

  for (const [lineIndex, line] of lines.entries()) {
    const glyphs = line.map(ch => findEmbeddedGlyph(chars, font, ch));

    if (glyphs.some(glyph => glyph == null)) {
      return undefined;
    }

    let trimmedLength = line.length;

    while (trimmedLength > 0 && line[trimmedLength - 1] === ' ') {
      trimmedLength -= 1;
    }
    const width = glyphs
      .slice(0, trimmedLength)
      .reduce((sum, glyph) => sum + (glyph?.w ?? 0) * scale + tracking, 0) -
      (trimmedLength > 0 ? tracking : 0);

    let x: number;

    if (boxWidth != null) {
      x = justify === 1
        ? psOffsetX + (boxWidth - width)
        : justify === 2
          ? psOffsetX + (boxWidth - width) / 2
          : psOffsetX;
    } else {
      x = justify === 1
        ? psOffsetX - width
        : justify === 2
          ? psOffsetX - width / 2
          : psOffsetX;
    }
    const y = psOffsetY + lineIndex * lineHeight + (lineIndex > 0 ? 1 : 0) - baselineShift;

    for (const glyph of glyphs) {
      if (glyph == null) {
        return undefined;
      }
      if ('shapes' in glyph.data) {
        const outlinePaths = collectOutlinePaths(glyph.data.shapes);

        if (outlinePaths == null) {
          return undefined;
        }
        for (const shItem of outlinePaths) {
          const bezier = readStaticOutlineBezier(shItem, scale, x, y);

          if (bezier == null) {
            return undefined;
          }
          paths.push(bezier);
        }
      } else if (glyph.ch.trim() !== '') {
        return undefined;
      }
      x += glyph.w * scale + tracking;
    }
  }

  return {
    frame,
    paths,
    fillColor,
    strokeColor,
    strokeWidth,
    strokeOverFill,
  };
}

function getEffectiveFrameFillColor(frame: BakedGlyphFrame): IRColor {
  if (frame.paths.length === 0 || frame.fillColor == null) {
    return [0, 0, 0, 0];
  }

  return frame.fillColor;
}

function getEffectiveFrameStrokeColor(frame: BakedGlyphFrame): IRColor {
  if (frame.paths.length === 0 || frame.strokeColor == null || frame.strokeWidth <= 0) {
    return [0, 0, 0, 0];
  }

  return frame.strokeColor;
}

function getEffectiveFrameStrokeWidth(frame: BakedGlyphFrame): number {
  return frame.paths.length === 0 ? 0 : frame.strokeWidth;
}

function buildGlyphFillPaints(frames: readonly BakedGlyphFrame[]): IRShapePaint[] {
  if (frames.every(frame => frame.fillColor == null)) {
    return [];
  }
  const firstColor = getEffectiveFrameFillColor(frames[0]);
  const uniform = frames.every(frame => areColorsEqual(getEffectiveFrameFillColor(frame), firstColor));

  return [{
    type: IRPaintType.Solid,
    color: uniform
      ? { type: 'static', value: [...firstColor] }
      : {
          type: 'keyframed',
          keyframes: frames.map(frame => ({
            frame: frame.frame,
            value: [...getEffectiveFrameFillColor(frame)],
            hold: true,
          })),
        },
  }];
}

function buildGlyphStrokes(frames: readonly BakedGlyphFrame[]): IRShapeStroke[] {
  if (frames.every(frame => frame.strokeColor == null || frame.strokeWidth <= 0)) {
    return [];
  }
  const firstColor = getEffectiveFrameStrokeColor(frames[0]);
  const firstWidth = getEffectiveFrameStrokeWidth(frames[0]);
  const uniformColor = frames.every(frame => areColorsEqual(getEffectiveFrameStrokeColor(frame), firstColor));
  const uniformWidth = frames.every(frame => Math.abs(getEffectiveFrameStrokeWidth(frame) - firstWidth) <= 1e-6);

  return [{
    paint: {
      type: IRPaintType.Solid,
      color: uniformColor
        ? { type: 'static', value: [...firstColor] }
        : {
            type: 'keyframed',
            keyframes: frames.map(frame => ({
              frame: frame.frame,
              value: [...getEffectiveFrameStrokeColor(frame)],
              hold: true,
            })),
          },
    },
    width: uniformWidth
      ? { type: 'static', value: firstWidth }
      : {
          type: 'keyframed',
          keyframes: frames.map(frame => ({
            frame: frame.frame,
            value: getEffectiveFrameStrokeWidth(frame),
            hold: true,
          })),
        },
    cap: IRLineCap.Butt,
    join: IRLineJoin.Round,
  }];
}

/** Returns `true` when Lottie `t` uses animators, mask paths, or document expressions outside `t.d.k`. */
export function hasUnbakedLottieTextModifiers(textData: Record<string, unknown>): boolean {
  const documentProp = isRecord(textData['d']) ? textData['d'] : undefined;

  if (typeof documentProp?.['x'] === 'string' && documentProp['x'].trim() !== '') {
    return true;
  }
  if (Array.isArray(textData['a']) && textData['a'].length > 0) {
    return true;
  }
  const pathProp = isRecord(textData['p']) ? textData['p'] : undefined;

  return typeof pathProp?.['m'] === 'number';
}

/**
 * Bakes Lottie `t.d.k` document keyframes (including point text, `sz`/`ps` paragraph boxes, strokes, and
 * discrete text keyframe transitions) into `IRShape[]` using embedded 100-unit `chars` outlines.
 */
export function bakeLottieTextDataGlyphShapes(
  textData: Record<string, unknown>,
  fonts: readonly GlyphFontDescriptor[],
  chars: readonly Text.CharacterData[],
): IRShape[] | undefined {
  const documentData = isRecord(textData['d']) ? textData['d'] : undefined;
  const rawKeyframes = documentData?.['k'];

  if (!Array.isArray(rawKeyframes) || rawKeyframes.length === 0) {
    return undefined;
  }

  const dedupedByFrame = new Map<number, Record<string, unknown>>();

  for (const rawEntry of rawKeyframes) {
    const entryRecord = isRecord(rawEntry) ? rawEntry : undefined;
    const doc = isRecord(entryRecord?.['s']) ? entryRecord['s'] : undefined;

    if (doc == null) {
      return undefined;
    }
    const frame = toFinite(entryRecord?.['t'], 0);

    dedupedByFrame.set(frame, doc);
  }

  const sortedEntries = Array.from(dedupedByFrame.entries()).sort(([left], [right]) => left - right);
  const bakedFrames: BakedGlyphFrame[] = [];

  for (const [frame, doc] of sortedEntries) {
    const baked = bakeSingleDocumentFrame(frame, doc, fonts, chars);

    if (baked == null) {
      return undefined;
    }
    bakedFrames.push(baked);
  }

  if (bakedFrames.every(entry => entry.paths.length === 0)) {
    return [];
  }

  const customPaths: IRAnimatedProperty<IRBezierPath[]> = bakedFrames.length === 1
    ? { type: 'static', value: bakedFrames[0].paths }
    : {
        type: 'keyframed',
        keyframes: bakedFrames.map(entry => ({
          frame: entry.frame,
          value: entry.paths.length > 0 ? entry.paths : createEmptyGlyphPlaceholderPaths(),
          hold: true,
        })),
      };

  const fills = buildGlyphFillPaints(bakedFrames);
  const strokes = buildGlyphStrokes(bakedFrames);

  if (fills.length > 0 && strokes.length > 0 && bakedFrames.every(entry => !entry.strokeOverFill)) {
    return [
      {
        primitiveType: IRShapePrimitiveType.Custom,
        customPaths,
        position: { type: 'static', value: [0, 0] },
        fills: [],
        strokes,
      },
      {
        primitiveType: IRShapePrimitiveType.Custom,
        customPaths: structuredClone(customPaths),
        position: { type: 'static', value: [0, 0] },
        fills,
        strokes: [],
      },
    ];
  }

  return [{
    primitiveType: IRShapePrimitiveType.Custom,
    customPaths,
    position: { type: 'static', value: [0, 0] },
    fills,
    strokes,
  }];
}
