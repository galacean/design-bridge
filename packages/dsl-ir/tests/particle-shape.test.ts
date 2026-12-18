import { describe, expect, it } from 'vitest';
import { parseParticleShape } from '../src';

describe('particle shape context', () => {
  it('projects recognized shape fields and retains direction expressions', () => {
    const shape = { type: 3, radius: 0.5, arc: 80, turbulenceX: [0, 2], ignored: 'source-only' };

    expect(parseParticleShape(shape)).toEqual({
      type: 3, shape: 'Hemisphere', radius: 0.5, arc: 80, arcMode: 0, turbulenceX: [0, 2],
    });
    expect(parseParticleShape({ type: 2, radius: 0.5 })).toEqual({
      type: 2, shape: 'Cone', angle: 0, radius: 0.5, arc: 360, arcMode: 0,
    });
    expect(parseParticleShape({ type: 3, radius: 'invalid', arc: 80 })).toBeUndefined();
    expect(parseParticleShape({ type: 2, radius: 0.5, angle: 'invalid' })).toBeUndefined();
    expect(parseParticleShape({ type: 2, radius: 0.5, arc: null })).toBeUndefined();
  });
});
