import { homeConversionEdges, homeConversionNodes } from './home-conversion-map';

type ArtworkLayout = 'desktop' | 'mobile';
type ConversionEdge = (typeof homeConversionEdges)[number];

function getPort(
  layout: ArtworkLayout,
  id: (typeof homeConversionNodes)[number]['id'],
  side: ConversionEdge['fromSide'] | ConversionEdge['toSide'],
) {
  const node = homeConversionNodes.find(candidate => candidate.id === id);

  if (node === undefined) {
    throw new Error(`Unknown conversion node: ${id}`);
  }
  const [left, top, width, height] = node[layout];

  return {
    left: side === 'left' ? left : side === 'right' ? left + width : left + width / 2,
    top: side === 'top' ? top : side === 'bottom' ? top + height : top + height / 2,
  };
}

function buildEdgePaths(layout: ArtworkLayout) {
  return homeConversionEdges.map(edge => {
    const start = getPort(layout, edge.from, edge.fromSide);
    const end = getPort(layout, edge.to, edge.toSide);
    const vertical = edge.fromSide === 'top' || edge.fromSide === 'bottom';

    // Keep incoming arrows clear of the bidirectional ports on IR and GE.
    if (edge.from === 'svg' || edge.from === 'figma') {
      end.top += 20;
    }
    const first = {
      left: vertical ? start.left : (start.left + end.left) / 2,
      top: vertical ? (start.top + end.top) / 2 : start.top,
    };
    const second = { left: vertical ? end.left : first.left, top: vertical ? first.top : end.top };

    return { start, end, first, second, bidirectional: edge.bidirectional, application: !('package' in edge) };
  });
}

const edgePaths = { desktop: buildEdgePaths('desktop'), mobile: buildEdgePaths('mobile') };
const artworkTop = Math.min(...homeConversionNodes.map(node => node.desktop[1]));
const artworkBottom = Math.max(...homeConversionNodes.map(node => node.desktop[1] + node.desktop[3]));

interface ArtworkFrame {
  width: number;
  height: number;
  direction: 'ltr' | 'rtl';
  motion: number;
  styles: CSSStyleDeclaration;
}

function readColors(styles: CSSStyleDeclaration) {
  const color = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;

  return {
    ink: color('--site-ink', '#202320'),
    muted: color('--site-muted', '#71766f'),
    paper: color('--art-paper', '#fcfcfa'),
    line: color('--art-line', '#ced5ca'),
    red: color('--site-accent', '#d94432'),
    green: color('--site-green', '#306455'),
    grid: color('--art-grid', '#d6dcd3'),
    wash: color('--site-wash', '#f1f3ef'),
  };
}

type ArtworkColors = ReturnType<typeof readColors>;

function drawEdges(
  context: CanvasRenderingContext2D,
  layout: ArtworkLayout,
  motion: number,
  { green, line, red }: ArtworkColors,
) {
  const arrow = (left: number, top: number, angle: number) => {
    context.save();
    context.translate(left, top);
    context.rotate(angle);
    context.beginPath();
    context.moveTo(-6, -4);
    context.lineTo(0, 0);
    context.lineTo(-6, 4);
    context.stroke();
    context.restore();
  };

  for (const [index, edge] of edgePaths[layout].entries()) {
    const { start, end, first, second } = edge;

    context.strokeStyle = edge.bidirectional || edge.application ? green : line;
    context.lineWidth = edge.bidirectional ? 1.6 : 1.3;
    if (edge.application) {
      context.setLineDash([4, 4]);
    }
    context.beginPath();
    context.moveTo(start.left, start.top);
    context.bezierCurveTo(first.left, first.top, second.left, second.top, end.left, end.top);
    context.stroke();
    if (edge.application) {
      context.setLineDash([]);
    }
    context.strokeStyle = green;
    arrow(end.left, end.top, Math.atan2(end.top - second.top, end.left - second.left));
    if (edge.bidirectional) {
      arrow(start.left, start.top, Math.atan2(start.top - first.top, start.left - first.left));
    }
    const phase = (motion + index * 0.17) % 2;
    const progress = edge.bidirectional && phase > 1 ? 2 - phase : phase % 1;
    const inverse = 1 - progress;
    const pointX =
      inverse ** 3 * start.left +
      3 * inverse ** 2 * progress * first.left +
      3 * inverse * progress ** 2 * second.left +
      progress ** 3 * end.left;
    const pointY =
      inverse ** 3 * start.top +
      3 * inverse ** 2 * progress * first.top +
      3 * inverse * progress ** 2 * second.top +
      progress ** 3 * end.top;

    context.fillStyle = red;
    context.beginPath();
    context.arc(pointX, pointY, 2.8, 0, Math.PI * 2);
    context.fill();
  }
}

function drawNodes(
  context: CanvasRenderingContext2D,
  layout: ArtworkLayout,
  motion: number,
  { ink, muted, paper, line, red, green, wash }: ArtworkColors,
) {
  const mobile = layout === 'mobile';
  const text = (value: string, left: number, top: number, size = 13, fill = muted, bold = false) => {
    context.fillStyle = fill;
    context.font = `${bold ? '600' : '400'} ${size}px "IBM Plex Mono", monospace`;
    context.fillText(value, left, top);
  };
  const diamond = (left: number, top: number, fill: string) => {
    context.fillStyle = fill;
    context.beginPath();
    context.moveTo(left, top - 4);
    context.lineTo(left + 4, top);
    context.lineTo(left, top + 4);
    context.lineTo(left - 4, top);
    context.closePath();
    context.fill();
  };
  const artwork = (left: number, top: number, artworkScale: number, animated = false) => {
    context.save();
    context.translate(left, top);
    context.scale(artworkScale, artworkScale);
    context.rotate(-0.22 + (animated ? Math.sin(motion * 3) * 0.2 : 0));
    context.fillStyle = red;
    context.beginPath();
    context.roundRect(-24, -24, 48, 48, 12);
    context.fill();
    context.fillStyle = green;
    context.beginPath();
    context.arc(23, -20, 14, 0, Math.PI * 2);
    context.fill();
    context.restore();
  };

  for (const node of homeConversionNodes) {
    const [left, top, nodeWidth, nodeHeight] = node[layout];
    const isAgent = node.id === 'kiwi-beat';

    context.fillStyle = node.id === 'ir' ? wash : paper;
    context.strokeStyle = node.id === 'ir' || node.id === 'ge' || isAgent ? green : line;
    context.lineWidth = 1;
    if (isAgent) {
      context.setLineDash([4, 3]);
    }
    context.beginPath();
    context.roundRect(left, top, nodeWidth, nodeHeight, 6);
    context.fill();
    context.stroke();
    if (isAgent) {
      context.setLineDash([]);
    }
    if (node.id === 'ir' || node.id === 'ge') {
      text(node.id === 'ir' ? 'Animation' : 'Galacean', left + 10, top + 23, mobile ? 14 : 18, ink, true);
      text(node.id === 'ir' ? 'IR' : 'Effects', left + 10, top + 45, mobile ? 16 : 19, green, true);
    } else {
      text(node.label, left + 10, top + 22, mobile ? 12 : 14, ink, true);
    }
    text(node.detail, left + 10, top + nodeHeight - 12, mobile ? 9 : 11);
    if (node.id === 'lottie' || node.id === 'svg' || node.id === 'ge' || node.id === 'figma') {
      artwork(
        left + nodeWidth / 2 - 4,
        top + (node.id === 'ge' ? 88 : nodeHeight / 2 + 3),
        mobile ? 0.42 : 0.6,
        node.id === 'lottie' || node.id === 'ge',
      );
      if (node.id === 'svg' || node.id === 'figma') {
        context.strokeStyle = green;
        const previewTop = top + nodeHeight / 2 - 17;

        context.strokeRect(left + nodeWidth / 2 - 25, previewTop, 47, 39);
        for (const anchorX of [-25, 22]) {
          context.fillStyle = paper;
          context.fillRect(left + nodeWidth / 2 + anchorX - 2, previewTop - 2, 4, 4);
          context.strokeRect(left + nodeWidth / 2 + anchorX - 2, previewTop - 2, 4, 4);
        }
      }
    } else if (node.id === 'ir') {
      context.strokeStyle = line;
      for (const track of [0, 1, 2]) {
        const trackY = top + 70 + track * 17;

        context.beginPath();
        context.moveTo(left + 12, trackY);
        context.lineTo(left + nodeWidth - 12, trackY);
        context.stroke();
        diamond(left + 22, trackY, green);
        diamond(left + nodeWidth - 22, trackY, red);
      }
      context.fillStyle = red;
      context.fillRect(left + 15 + (nodeWidth - 30) * (motion % 1), top + 62, 1, 52);
    } else if (isAgent) {
      const x = left + nodeWidth / 2;
      const y = top + nodeHeight / 2 + 4;
      const span = mobile ? 24 : 33;

      context.beginPath();
      context.moveTo(x - span, y + 6);
      context.bezierCurveTo(x - span / 2, y + 6, x - span / 2, y - 7, x, y - 7);
      context.bezierCurveTo(x + span / 2, y - 7, x + span / 2, y + 6, x + span, y);
      context.stroke();
      diamond(x - span, y + 6, green);
      diamond(x, y - 7, red);
      diamond(x + span, y, green);
    } else if (node.id === 'html') {
      context.fillStyle = red;
      context.fillRect(left + 12, top + 33, 14, 18);
      context.fillStyle = line;
      context.fillRect(left + 32, top + 33, nodeWidth - 44, 3);
      context.fillRect(left + 32, top + 41, nodeWidth - 50, 3);
    } else {
      text(
        node.id === 'shader' ? 'mainImage()' : '{ ... }',
        left + 10,
        top + 47,
        mobile ? 9 : 12,
        node.id === 'shader' ? red : green,
      );
    }
  }
}

export function drawHeroArtwork(
  context: CanvasRenderingContext2D,
  { width, height, direction, motion, styles }: ArtworkFrame,
) {
  const colors = readColors(styles);
  const mobile = width <= 1000;
  const scale = mobile ? Math.min((width * 0.9) / 350, 1) : Math.min((width * 0.47) / 670, 1);
  const originX = mobile ? (width - 350 * scale) / 2 : width * (direction === 'rtl' ? 0.05 : 0.48);
  const originY = mobile
    ? height - 500 * scale - 55
    : (height - (artworkBottom - artworkTop) * scale) / 2 - artworkTop * scale;

  context.fillStyle = colors.paper;
  context.fillRect(0, 0, width, height);
  context.fillStyle = colors.grid;
  for (let gridX = originX; gridX < width * 0.97; gridX += 24) {
    for (let gridY = mobile ? originY - 16 : 36; gridY < height - 65; gridY += 24) {
      context.fillRect(gridX, gridY, 1, 1);
    }
  }
  context.save();
  context.translate(originX, originY);
  context.scale(scale, scale);
  const layout = mobile ? 'mobile' : 'desktop';

  drawEdges(context, layout, motion, colors);
  drawNodes(context, layout, motion, colors);
  context.restore();
}
