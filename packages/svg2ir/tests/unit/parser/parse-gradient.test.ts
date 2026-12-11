import { describe, expect, it } from 'vitest';
import EditableSVG from '../../../src/parse-svg/node';
import { readStaticShapeProperty } from '../../../src/common/shape-property';
import { resolveGradientPaint } from '../../../src/svg2ir/converter/paint/resolve-gradient';
import { convertSVGToGE } from '@galacean/svg2ir';
import { IRPaintType } from '@galacean/animation-ir';

// parser 层单测:锁死 SVG 渐变 → IRGradientPaint。
// 关键不变量:起止点必须转成相对 shape.position (bbox 中心) 的 Shape-local 像素坐标,
// 覆盖 userSpaceOnUse 的大小写归一化和 objectBoundingBox 坐标转换。
function es(svg: string) { return new EditableSVG(svg, {}); }

const BBOX = { minX: 20, minY: 40, width: 360, height: 120 };

describe('resolveGradientPaint', () => {
  it('非 url() 返回 null(纯色交由 mapSVGColorToIRColor)', () => {
    expect(resolveGradientPaint(es('<svg></svg>'), '#1677ff', 1, BBOX)).toBeNull();
    expect(resolveGradientPaint(es('<svg></svg>'), 'none', 1, BBOX)).toBeNull();
  });

  it('找不到 def 返回 null', () => {
    expect(resolveGradientPaint(es('<svg></svg>'), 'url(#missing)', 1, BBOX)).toBeNull();
  });

  it('linear userSpaceOnUse:绝对坐标 → 相对 bbox 中心的 Shape-local 像素', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs>
      <linearGradient id="g" x1="0" y1="0" x2="400" y2="0" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#1677ff"/><stop offset="1" stop-color="#eb2f96"/>
      </linearGradient></defs></svg>`;
    const g = resolveGradientPaint(es(svg), 'url(#g)', 1, BBOX)!;
    const start = readStaticShapeProperty(g.gradientStart);
    const end = readStaticShapeProperty(g.gradientEnd);

    expect(g.type).toBe(IRPaintType.LinearGradient);
    // BBOX 中心为 (200, 100); x1=0,y1=0 → (-200, -100); x2=400,y2=0 → (200, -100)
    expect(start[0]).toBeCloseTo(-200, 6);
    expect(start[1]).toBeCloseTo(-100, 6);
    expect(end[0]).toBeCloseTo(200, 6);
    expect(end[1]).toBeCloseTo(-100, 6);
  });

  it('linear 默认 objectBoundingBox:0-1 → bbox 绝对 → Shape-local 像素', () => {
    // 无 gradientUnits,默认 objectBoundingBox;x1=0 y1=0 x2=1 y2=0(水平左→右)
    // 转 bbox 绝对:(20,40)→(380,40);减中心 (200,100):(-180,-60)→(180,-60)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs>
      <linearGradient id="g"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient></defs></svg>`;
    const g = resolveGradientPaint(es(svg), 'url(#g)', 1, BBOX)!;

    expect(readStaticShapeProperty(g.gradientStart)).toEqual([-180, -60]);
    expect(readStaticShapeProperty(g.gradientEnd)).toEqual([180, -60]);
  });

  it('stops 解析 offset/stop-color/stop-opacity → [pos,r,g,b,a] 0-1', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs>
      <linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="100">
        <stop offset="0" stop-color="#1677ff"/>
        <stop offset="1" stop-color="#eb2f96" stop-opacity="0.5"/>
      </linearGradient></defs></svg>`;
    const g = resolveGradientPaint(es(svg), 'url(#g)', 1, BBOX)!;
    const stops = readStaticShapeProperty(g.gradientStops);

    expect(stops).toHaveLength(2);
    expect(stops[0]).toEqual([0, 0.08627450980392157, 0.4666666666666667, 1, 1]);
    // stop-opacity 0.5 乘进 alpha
    expect(stops[1][0]).toBe(1);
    expect(stops[1][4]).toBeCloseTo(0.5, 6);
  });

  it('radial: startPoint=圆心(cx,cy) 局部像素,endPoint=圆心+r 边界点', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs>
      <radialGradient id="r" cx="200" cy="100" r="50" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/>
      </radialGradient></defs></svg>`;
    const g = resolveGradientPaint(es(svg), 'url(#r)', 1, BBOX)!;
    const start = readStaticShapeProperty(g.gradientStart);
    const end = readStaticShapeProperty(g.gradientEnd);

    expect(g.type).toBe(IRPaintType.RadialGradient);
    // BBOX={minX:20,minY:40,width:360,height:120} 中心为 (200,100)。
    expect(start[0]).toBeCloseTo(0, 6);
    expect(start[1]).toBeCloseTo(0, 6);
    // endPoint = (cx+r, cy) 减中心 = (50, 0)
    expect(end[0]).toBeCloseTo(50, 6);
    expect(end[1]).toBeCloseTo(0, 6);
  });

  it('diagonal objectBoundingBox linearGradient on non-square bbox maps to exact SVG UV projection', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><defs>
      <linearGradient id="diag" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/>
      </linearGradient></defs>
      <rect x="20" y="40" width="360" height="120" fill="url(#diag)"/></svg>`;
    const g = resolveGradientPaint(es(svg), 'url(#diag)', 1, BBOX)!;
    const start = readStaticShapeProperty(g.gradientStart);
    const end = readStaticShapeProperty(g.gradientEnd);

    // 360x120 bbox: start=(-180,-60), equivalent pixel-orthogonal vector (72,216) => end=(-108,156)
    expect(start[0]).toBeCloseTo(-180, 6);
    expect(start[1]).toBeCloseTo(-60, 6);
    expect(end[0]).toBeCloseTo(-108, 6);
    expect(end[1]).toBeCloseTo(156, 6);

    // End-to-end convertSVGToGE (without preservedData) must map back to exact UV (0,1)->(1,0).
    const { data } = convertSVGToGE(svg);
    const shapeComp = (data.components as unknown as Array<Record<string, unknown>>).find(
      component => Array.isArray(component['fills']) && (component['fills'] as unknown[]).length > 0,
    );
    const fill = (shapeComp?.['fills'] as Array<{
      startPoint?: { x: number; y: number };
      endPoint?: { x: number; y: number };
    }>)?.[0];

    expect(fill?.startPoint?.x).toBeCloseTo(0, 4);
    expect(fill?.startPoint?.y).toBeCloseTo(1, 4);
    expect(fill?.endPoint?.x).toBeCloseTo(1, 4);
    expect(fill?.endPoint?.y).toBeCloseTo(0, 4);
  });
});
