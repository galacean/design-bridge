import { DataType, ValueType } from '@galacean/effects-specification';
import { resolveDataPathId } from '../common/data-path';
import { isRecord } from '../common/json-normalization';
import { particleNumber, particleRecord, particleSampler } from './sample-particle-values';

export type ParticleVector = [number, number, number];
export type ParticleMatrix = [ParticleVector, ParticleVector, ParticleVector];

export function particleVector(value: unknown, fallback = 0): ParticleVector {
  const record = particleRecord(value);
  const entries: unknown[] = Array.isArray(value) ? value : [record['x'], record['y'], record['z']];

  return [particleNumber(entries[0], fallback), particleNumber(entries[1], fallback), particleNumber(entries[2], fallback)];
}

export function rotateParticleXY(degrees: number, x: number, y: number): [number, number] {
  const angle = degrees * Math.PI / 180;

  return [Math.cos(angle) * x + Math.sin(angle) * y, -Math.sin(angle) * x + Math.cos(angle) * y];
}

export function mapParticleVector(matrix: ParticleMatrix, vector: ParticleVector): ParticleVector {
  const dot = (row: ParticleVector): number => row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2];

  return [dot(matrix[0]), dot(matrix[1]), dot(matrix[2])];
}

function multiplyParticleMatrices(left: ParticleMatrix, right: ParticleMatrix): ParticleMatrix {
  const row = (values: ParticleVector): ParticleVector => [
    values[0] * right[0][0] + values[1] * right[1][0] + values[2] * right[2][0],
    values[0] * right[0][1] + values[1] * right[1][1] + values[2] * right[2][1],
    values[0] * right[0][2] + values[1] * right[1][2] + values[2] * right[2][2],
  ];

  return [row(left[0]), row(left[1]), row(left[2])];
}

function particleEulerMatrix(euler: ParticleVector, scale: ParticleVector): ParticleMatrix {
  const [x, y, z] = euler.map(value => value * Math.PI / 360);
  const [c1, c2, c3] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  const [s1, s2, s3] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  // GE conjugates the ZYX Euler quaternion when constructing its world transform.
  const qx = -(s1 * c2 * c3 - c1 * s2 * s3);
  const qy = -(c1 * s2 * c3 + s1 * c2 * s3);
  const qz = -(c1 * c2 * s3 - s1 * s2 * c3);
  const qw = c1 * c2 * c3 + s1 * s2 * s3;
  const matrix: ParticleMatrix = [
    [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
    [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
    [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)],
  ];

  return multiplyParticleMatrices(matrix, [[scale[0], 0, 0], [0, scale[1], 0], [0, 0, scale[2]]]);
}

export type ParticleItemTransformAssets = ReadonlyMap<string, readonly Record<string, unknown>[]>;

export function collectParticleItemTransformAssets(
  scene: Record<string, unknown>,
  items: ReadonlyMap<string, Record<string, unknown>>,
): Map<string, readonly Record<string, unknown>[]> {
  const miscs = Array.isArray(scene['miscs']) ? scene['miscs'].filter(isRecord) : [];
  const components = Array.isArray(scene['components']) ? scene['components'].filter(isRecord) : [];
  const miscById = new Map<string, Record<string, unknown>>();

  for (const misc of miscs) {
    if (typeof misc['id'] === 'string') {
      miscById.set(misc['id'], misc);
    }
  }

  const assetsByItemId = new Map<string, Record<string, unknown>[]>();

  for (const component of components) {
    const bindings = Array.isArray(component['sceneBindings']) ? component['sceneBindings'].filter(isRecord) : [];

    for (const binding of bindings) {
      const itemId = resolveDataPathId(binding['value']);

      if (itemId == null || !items.has(itemId)) {
        continue;
      }
      const rootTrackId = resolveDataPathId(binding['key']);

      if (rootTrackId == null) {
        continue;
      }
      const collected = assetsByItemId.get(itemId) ?? [];
      const pending: Array<string | undefined> = [rootTrackId];
      const seen = new Set<string>();

      while (pending.length > 0) {
        const currentId = pending.pop();

        if (currentId == null || seen.has(currentId)) {
          continue;
        }
        seen.add(currentId);
        const object = miscById.get(currentId);

        if (object == null) {
          continue;
        }
        if (object['dataType'] === DataType.TransformPlayableAsset) {
          const duration = object['duration'];

          if (typeof duration !== 'number' || duration > 0) {
            collected.push(object);
          }
        }
        const children = Array.isArray(object['children']) ? object['children'] : [];
        const clips = Array.isArray(object['clips']) ? object['clips'] : [];

        for (const child of children) {
          pending.push(resolveDataPathId(child));
        }
        for (const clip of clips) {
          const clipRecord = isRecord(clip) ? clip : undefined;

          pending.push(resolveDataPathId(clipRecord?.['asset']) ?? resolveDataPathId(clip));
        }
      }
      if (collected.length > 0) {
        assetsByItemId.set(itemId, collected);
      }
    }
  }

  return assetsByItemId;
}

function selectTransformAssetAtTime(
  assets: readonly Record<string, unknown>[] | undefined,
  sampleTime: number,
): { asset: Record<string, unknown>; life: number } | undefined {
  if (assets == null || assets.length === 0) {
    return undefined;
  }

  let activeAsset: Record<string, unknown> | undefined;
  let activeStart = -Infinity;
  let activeLife = 0;
  let expiredAsset: Record<string, unknown> | undefined;
  let expiredEnd = -Infinity;

  for (const asset of assets) {
    const start = particleNumber(asset['start']);
    const duration = typeof asset['duration'] === 'number' && Number.isFinite(asset['duration'])
      ? asset['duration']
      : undefined;
    const coversTime = start <= sampleTime + 1e-4 && (duration == null || sampleTime <= start + duration + 1e-4);

    if (coversTime) {
      if (start >= activeStart) {
        activeAsset = asset;
        activeStart = start;
        activeLife = duration != null && duration > 0
          ? Math.max(0, Math.min(1, (sampleTime - start) / duration))
          : 0;
      }
      continue;
    }
    if (duration != null && start + duration < sampleTime && start + duration >= expiredEnd) {
      expiredAsset = asset;
      expiredEnd = start + duration;
    }
  }

  if (activeAsset != null) {
    return { asset: activeAsset, life: activeLife };
  }
  if (expiredAsset != null) {
    return { asset: expiredAsset, life: 1 };
  }

  return undefined;
}

function readPathKeyframeTimes(timingData: unknown, pointCount: number): number[] {
  if (!Array.isArray(timingData) || timingData.length !== pointCount) {
    return Array.from({ length: pointCount }, (_, index) =>
      pointCount > 1 ? index / (pointCount - 1) : 0,
    );
  }

  return timingData.map((entry, index) => {
    if (Array.isArray(entry)) {
      if (Array.isArray(entry[1])) {
        const offset = entry[0] === 0 || entry[0] === 1 || entry[0] === 2 || (entry[0] === 5 && entry[2] === 2)
          ? 2
          : 0;

        return particleNumber(entry[1][offset]);
      }

      return particleNumber(entry[0]);
    }

    return pointCount > 1 ? index / (pointCount - 1) : 0;
  });
}

function samplePathAtLife(path: unknown, life: number): ParticleVector | undefined {
  if (!Array.isArray(path) || path.length < 2) {
    return undefined;
  }
  const kind: unknown = path[0];
  const payload: unknown = path[1];

  if (kind === ValueType.CONSTANT_VEC3) {
    return particleVector(payload);
  }
  if (
    (kind === ValueType.LINEAR_PATH || kind === ValueType.BEZIER_PATH || kind === ValueType.BEZIER_CURVE_PATH) &&
    Array.isArray(payload) &&
    Array.isArray(payload[1]) &&
    payload[1].length > 0
  ) {
    const points: unknown[] = payload[1];

    if (points.length === 1 || life <= 0) {
      return particleVector(points[0]);
    }
    const times = readPathKeyframeTimes(payload[0], points.length);

    if (life <= times[0]) {
      return particleVector(points[0]);
    }
    if (life >= times[points.length - 1]) {
      return particleVector(points[points.length - 1]);
    }
    const controlPoints = Array.isArray(payload[2]) ? payload[2] : undefined;

    for (let index = 1; index < points.length; index++) {
      if (life <= times[index]) {
        const span = times[index] - times[index - 1];
        const progress = span > 1e-12 ? (life - times[index - 1]) / span : 0;
        const startPoint = particleVector(points[index - 1]);
        const endPoint = particleVector(points[index]);

        if (controlPoints != null && controlPoints.length >= index * 2) {
          const controlOne = particleVector(controlPoints[(index - 1) * 2]);
          const controlTwo = particleVector(controlPoints[(index - 1) * 2 + 1]);
          const inverse = 1 - progress;
          const b0 = inverse * inverse * inverse;
          const b1 = 3 * inverse * inverse * progress;
          const b2 = 3 * inverse * progress * progress;
          const b3 = progress * progress * progress;

          return [
            b0 * startPoint[0] + b1 * controlOne[0] + b2 * controlTwo[0] + b3 * endPoint[0],
            b0 * startPoint[1] + b1 * controlOne[1] + b2 * controlTwo[1] + b3 * endPoint[1],
            b0 * startPoint[2] + b1 * controlOne[2] + b2 * controlTwo[2] + b3 * endPoint[2],
          ];
        }

        return [
          startPoint[0] + (endPoint[0] - startPoint[0]) * progress,
          startPoint[1] + (endPoint[1] - startPoint[1]) * progress,
          startPoint[2] + (endPoint[2] - startPoint[2]) * progress,
        ];
      }
    }

    return particleVector(points[points.length - 1]);
  }

  return undefined;
}

function sampleTransformScalarAtLife(expression: unknown, life: number, fallback: number): number {
  return particleSampler(expression, () => 0.5, fallback)(life);
}

function resolveParticleItemTransform(
  item: Record<string, unknown>,
  sampledAsset?: { asset: Record<string, unknown>; life: number },
): { position: ParticleVector; euler: ParticleVector; scale: ParticleVector } {
  const transform = particleRecord(item['transform']);
  let position = particleVector(transform['position']);
  const euler = particleVector(transform['eulerHint'] ?? transform['rotation']);
  let scale = particleVector(transform['scale'], 1);

  if (sampledAsset == null) {
    return { position, euler, scale };
  }
  const { asset: transformAsset, life } = sampledAsset;
  const positionTrack = particleRecord(transformAsset['positionOverLifetime']);
  const sampledPoint = samplePathAtLife(positionTrack['path'], life);

  if (sampledPoint != null) {
    position = sampledPoint;
  }

  const rotationTrack = particleRecord(transformAsset['rotationOverLifetime']);

  if (rotationTrack['separateAxes'] === true) {
    if (rotationTrack['x'] != null) {
      euler[0] = sampleTransformScalarAtLife(rotationTrack['x'], life, 0);
    }
    if (rotationTrack['y'] != null) {
      euler[1] = sampleTransformScalarAtLife(rotationTrack['y'], life, 0);
    }
  }
  if (rotationTrack['z'] != null) {
    euler[2] = sampleTransformScalarAtLife(rotationTrack['z'], life, 0);
  }

  const sizeTrack = particleRecord(transformAsset['sizeOverLifetime']);

  if (sizeTrack['separateAxes'] === true) {
    if (sizeTrack['x'] != null) {
      scale[0] = sampleTransformScalarAtLife(sizeTrack['x'], life, 1);
    }
    if (sizeTrack['y'] != null) {
      scale[1] = sampleTransformScalarAtLife(sizeTrack['y'], life, 1);
    }
    if (sizeTrack['z'] != null) {
      scale[2] = sampleTransformScalarAtLife(sizeTrack['z'], life, 1);
    }
  } else if (sizeTrack['size'] != null) {
    const uniform = sampleTransformScalarAtLife(sizeTrack['size'], life, 1);

    scale = [uniform, uniform, uniform];
  }

  return { position, euler, scale };
}

export function particleItemWorld(
  items: ReadonlyMap<string, Record<string, unknown>>,
  itemId: string,
  transformAssets?: ParticleItemTransformAssets,
): { position: ParticleVector; matrix: ParticleMatrix } {
  const chain: Array<{ id: string; item: Record<string, unknown> }> = [];
  const seen = new Set<string>();
  let id: string | undefined = itemId;

  while (id != null) {
    const item = items.get(id);

    if (item == null || seen.has(id)) {
      throw new TypeError('[ge-ir:particle-layout] Invalid source Item hierarchy.');
    }
    seen.add(id);
    chain.unshift({ id, item });
    const parent: unknown = item['parentId'];

    id = typeof parent === 'string' ? parent : resolveDataPathId(parent);
  }
  const sampleTime = particleNumber(chain[chain.length - 1].item['delay']);
  let position: ParticleVector = [0, 0, 0];
  let matrix: ParticleMatrix = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  for (const entry of chain) {
    const sampledAsset = selectTransformAssetAtTime(transformAssets?.get(entry.id), sampleTime);
    const local = resolveParticleItemTransform(entry.item, sampledAsset);
    const step = mapParticleVector(matrix, local.position);

    position = [position[0] + step[0], position[1] + step[1], position[2] + step[2]];
    matrix = multiplyParticleMatrices(matrix, particleEulerMatrix(local.euler, local.scale));
  }

  return { position, matrix };
}

export function particleCameraRatio(composition: Record<string, unknown>): number {
  const preview = particleVector(composition['previewSize']);
  const camera = particleRecord(composition['camera']);
  const distance = Math.abs(particleVector(camera['position'] ?? [0, 0, 8])[2]);
  const fov = particleNumber(camera['fov'], 60);
  const clipMode = particleNumber(camera['clipMode'], 1);

  if (preview[0] <= 0 || preview[1] <= 0 || distance <= 0 || fov <= 0 || fov >= 180 ||
    (clipMode !== 0 && clipMode !== 1)) {
    throw new TypeError('[ge-ir:particle-layout] Invalid source camera or preview size.');
  }

  return 2 * distance * Math.tan(fov * Math.PI / 360) / preview[clipMode === 1 ? 0 : 1];
}

export function sampleParticleDirection(shape: Record<string, unknown>, random: () => number): ParticleVector {
  const kind = particleNumber(shape['type']);
  const arc = (): number => random() * particleNumber(shape['arc'], 360) * Math.PI / 180;
  let direction: ParticleVector;

  if (kind === 1 || kind === 3) {
    const horizontal = ((kind === 1 ? -90 : 0) + random() * (kind === 1 ? 180 : 90)) * Math.PI / 180;
    const angle = arc();

    return [Math.cos(horizontal) * Math.cos(angle), Math.cos(horizontal) * Math.sin(angle), Math.sin(horizontal)];
  }
  if (kind === 2) {
    const angle = arc();
    const slope = particleNumber(shape['radius'], 1) * Math.tan(particleNumber(shape['angle']) * Math.PI / 180);

    direction = [Math.cos(angle) * slope, Math.sin(angle) * slope, 1];
  } else if ([4, 5, 7, 9].includes(kind)) {
    const angle = kind === 5 || kind === 9 ? random() * 2 * Math.PI : arc();

    direction = [Math.cos(angle), Math.sin(angle), 0];
  } else if (kind === 6) {
    direction = [0, 0, 1];
  } else if (kind === 8) {
    direction = [0, 1, 0];
  } else if (kind === 0) {
    direction = [0, 0, 0];
  } else {
    throw new TypeError(`[ge-ir:particle-layout] Unsupported particle shape '${kind}'.`);
  }
  const length = Math.hypot(...direction) || 1;

  return [direction[0] / length, direction[1] / length, direction[2] / length];
}

export function sampleParticlePoint(shape: Record<string, unknown>, random: () => number): ParticleVector {
  const kind = particleNumber(shape['type']);
  const radius = particleNumber(shape['radius'], 1);

  if (kind === 1 || kind === 3) {
    const angle = random() * 2 * Math.PI;
    const height = Math.asin(kind === 1 ? random() * 2 - 1 : random());

    return [radius * Math.cos(height) * Math.cos(angle), radius * Math.cos(height) * Math.sin(angle),
      radius * Math.sin(height)];
  }
  if ([2, 4, 5].includes(kind)) {
    const angle = random() * 2 * Math.PI;
    const distance = kind === 4 ? radius * Math.sqrt(random()) : radius;

    return [distance * Math.cos(angle), distance * Math.sin(angle), 0];
  }
  const width = particleNumber(shape['width'], 1);
  const height = particleNumber(shape['height'], 1);

  return [kind >= 6 ? (random() - 0.5) * width : 0,
    kind === 6 || kind === 9 ? (random() - 0.5) * height : kind === 7 ? (random() < 0.5 ? -height : height) / 2 : 0, 0];
}
