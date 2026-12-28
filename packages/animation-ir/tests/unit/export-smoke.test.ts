import { describe, expect, it } from 'vitest';

import * as animationIR from '@galacean/animation-ir';
import { IREndBehavior } from '@galacean/animation-ir';
import {
  createIRScene, getIRSceneEntryComposition, projectIRPoint, resolveIRPerspective,
} from '@galacean/animation-ir/adapter';
import * as validation from '@galacean/animation-ir/validator';

describe('public export smoke test', () => {
  it('keeps adapter and validator APIs separate from the schema entry', () => {
    expect(validation).toMatchObject({
      assertIRScene: expect.any(Function),
      IRValidationError: expect.any(Function),
      isIRId: expect.any(Function),
      validateIRScene: expect.any(Function),
    });
    expect(Object.keys(validation).filter(name => name in animationIR)).toEqual([]);
    expect('createIRScene' in animationIR).toBe(false);
  });

  it('exports Scene helpers from the adapter entry', () => {
    const composition = {
      id: 'root',
      name: 'root',
      width: 1,
      height: 1,
      frameRate: 30,
      inPoint: 0,
      outPoint: 1,
      endBehavior: IREndBehavior.Loop,
      layers: [],
    };
    const document = createIRScene(composition);

    expect(validation.validateIRScene(document).valid).toBe(true);
    expect(document.assets).toEqual([]);
    expect(getIRSceneEntryComposition(document)).toBe(composition);

    const resolved = resolveIRPerspective(composition);

    expect(resolved.near).toBeGreaterThan(0);
    expect(resolved.near).toBeLessThan(resolved.distance);
    expect(projectIRPoint([0.5, 0.5, 0], resolved)).toEqual([0.5, 0.5]);
    expect(projectIRPoint([0.5, 0.5, -resolved.distance], resolved)).toBeUndefined();
    expect(projectIRPoint([0.5, 0.5, Number.NaN], resolved)).toBeUndefined();
  });
});
