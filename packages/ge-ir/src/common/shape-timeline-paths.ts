export const CUSTOM_SHAPE_VERTEX_TRACK_PATH_RE = /^shape\.(points|easingIns|easingOuts)\.(\d+)$/;

const SHAPE_TRANSFORM_TRACK_PATH_RE = /^shape\.transform(\.|$)/;

interface PreservedTimelineObjects {
  objects: readonly Record<string, unknown>[];
}

export function hasPreservedCustomVertexTrack(timeline: PreservedTimelineObjects | undefined): boolean {
  return timeline?.objects.some(
    object => typeof object['path'] === 'string' && CUSTOM_SHAPE_VERTEX_TRACK_PATH_RE.test(object['path']),
  ) === true;
}

export function hasPreservedShapeTransformTrack(timeline: PreservedTimelineObjects | undefined): boolean {
  return timeline?.objects.some(
    object => typeof object['path'] === 'string' && SHAPE_TRANSFORM_TRACK_PATH_RE.test(object['path']),
  ) === true;
}
