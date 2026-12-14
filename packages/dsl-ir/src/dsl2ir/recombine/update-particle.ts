import type { IRLayer } from '@galacean/animation-ir';
import type { Layer, ParticleBurst } from '../../dsl/schema';
import { isDSLNumberExpressionEqual, mapDSLParticleExpressionToIR } from '../../common/particle-expression';
import { mapDSLParticleBurstsToIR, mapDSLParticleLifetimeToIR } from '../convert-particle';
import type { DSLToIRChangeReporter } from '../types';

export function updateIRParticle(
  irLayer: IRLayer,
  editedLayer: Layer,
  baselineLayer: Layer,
  frameRate: number,
  reportChange: DSLToIRChangeReporter,
): void {
  const editedParticle = editedLayer.particle;
  const baselineParticle = baselineLayer.particle;

  if (irLayer.type !== 'particle' || editedParticle == null || baselineParticle == null) {
    return;
  }

  if (editedParticle.options.maxCount !== baselineParticle.options.maxCount) {
    const previousValue = irLayer.content.maxParticles;

    irLayer.content.maxParticles = editedParticle.options.maxCount;
    reportChange({
      kind: 'layer',
      op: 'set',
      field: 'particle.options.maxCount',
      layerId: editedLayer.id,
      oldValue: previousValue,
      newValue: editedParticle.options.maxCount,
    });
  }
  if (!isDSLNumberExpressionEqual(
    editedParticle.options.startLifetime,
    baselineParticle.options.startLifetime,
  )) {
    const previousValue = irLayer.content.startLifetime;

    irLayer.content.startLifetime = mapDSLParticleLifetimeToIR(editedParticle.options.startLifetime, frameRate);
    reportChange({
      kind: 'layer',
      op: 'set',
      field: 'particle.options.startLifetime',
      layerId: editedLayer.id,
      oldValue: previousValue,
      newValue: irLayer.content.startLifetime,
    });
  }
  if (!isDSLNumberExpressionEqual(
    editedParticle.emission.rateOverTime,
    baselineParticle.emission.rateOverTime,
  )) {
    const previousValue = irLayer.content.emission.rateOverTime;

    irLayer.content.emission.rateOverTime = mapDSLParticleExpressionToIR(
      editedParticle.emission.rateOverTime,
    );
    reportChange({
      kind: 'layer',
      op: 'set',
      field: 'particle.emission.rateOverTime',
      layerId: editedLayer.id,
      oldValue: previousValue,
      newValue: irLayer.content.emission.rateOverTime,
    });
  }
  if (!areParticleBurstsEqual(editedParticle.emission.bursts, baselineParticle.emission.bursts)) {
    const previousValue = irLayer.content.emission.bursts;
    const mappedBursts = editedParticle.emission.bursts == null
      ? undefined
      : mapDSLParticleBurstsToIR(editedParticle.emission.bursts, frameRate);
    const updatedBursts = mappedBursts == null
      ? undefined
      : preserveIRBurstExtras(
          mappedBursts,
          editedParticle.emission.bursts ?? [],
          baselineParticle.emission.bursts,
          previousValue,
        );

    if (updatedBursts == null) {
      delete irLayer.content.emission.bursts;
    } else {
      irLayer.content.emission.bursts = updatedBursts;
    }
    reportChange({
      kind: 'layer',
      op: updatedBursts == null ? 'delete' : 'set',
      field: 'particle.emission.bursts',
      layerId: editedLayer.id,
      oldValue: previousValue,
      newValue: updatedBursts,
    });
  }
}

function preserveIRBurstExtras(
  mappedBursts: NonNullable<Extract<IRLayer, { type: 'particle' }>['content']['emission']['bursts']>,
  editedBursts: readonly ParticleBurst[],
  baselineBursts: readonly ParticleBurst[] | undefined,
  previousIRBursts: Extract<IRLayer, { type: 'particle' }>['content']['emission']['bursts'],
): NonNullable<Extract<IRLayer, { type: 'particle' }>['content']['emission']['bursts']> {
  if (previousIRBursts == null || previousIRBursts.length === 0) {
    return mappedBursts;
  }

  const copyExtras = (
    target: (typeof mappedBursts)[number],
    source: (typeof previousIRBursts)[number] | undefined,
  ): (typeof mappedBursts)[number] => {
    if (source == null) {
      return target;
    }

    return {
      ...target,
      ...(source.probability !== undefined && { probability: source.probability }),
      ...(source.offset !== undefined && {
        offset: [source.offset[0], source.offset[1], source.offset[2]] as [number, number, number],
      }),
    };
  };

  if (baselineBursts != null && editedBursts.length === baselineBursts.length) {
    return mappedBursts.map((burst, index) => copyExtras(burst, previousIRBursts[index]));
  }

  const usedBaselineIndices = new Set<number>();

  return mappedBursts.map((burst, index) => {
    const edited = editedBursts[index];

    if (baselineBursts == null || edited == null) {
      return burst;
    }
    const matchedIndex = baselineBursts.findIndex((candidate, candidateIndex) =>
      !usedBaselineIndices.has(candidateIndex) && isParticleBurstEqual(edited, candidate),
    );

    if (matchedIndex < 0) {
      return burst;
    }
    usedBaselineIndices.add(matchedIndex);

    return copyExtras(burst, previousIRBursts[matchedIndex]);
  });
}

function isParticleBurstEqual(left: ParticleBurst, right: ParticleBurst): boolean {
  return Object.is(left.time, right.time) && Object.is(left.count, right.count) &&
    Object.is(left.cycles, right.cycles) && Object.is(left.interval, right.interval);
}

function areParticleBurstsEqual(
  left: ParticleBurst[] | undefined,
  right: ParticleBurst[] | undefined,
): boolean {
  if (left == null || right == null) {
    return left === right;
  }
  if (left.length !== right.length) {
    return false;
  }

  return left.every((burst, index) => {
    const other = right[index];

    return other != null && isParticleBurstEqual(burst, other);
  });
}
