import type { IRAnimatedProperty, IRPropertyValue, IRStaticProperty } from '@galacean/animation-ir';

export function buildStaticShapeProperty<T extends IRPropertyValue>(value: T): IRStaticProperty<T> {
  return { type: 'static', value };
}

export function readStaticShapeProperty<T extends IRPropertyValue>(property: IRAnimatedProperty<T>): T;
export function readStaticShapeProperty<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
): T | undefined;
export function readStaticShapeProperty<T extends IRPropertyValue>(
  property: IRAnimatedProperty<T> | undefined,
): T | undefined {
  if (property == null) {
    return undefined;
  }

  return property.type === 'static' ? property.value : property.keyframes[0]?.value;
}
