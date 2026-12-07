import { describe, expect, it } from 'vitest';
import type { ECSCollector, GeneratedComponentData } from '../../../src/ir2ge/types';
import { applyGEMaskRemap } from '../../../src/ir2ge/post-process/ge-mask-remap';

function createCollector(components: Array<Record<string, unknown>>): ECSCollector {
  return {
    images: [],
    fonts: [],
    components: components as GeneratedComponentData[],
    items: [],
    textures: [],
    miscs: [],
  };
}

describe('applyGEMaskRemap', () => {
  it('remaps single and multi-source trackMatte references and strips default false flags', () => {
    const sourceA: Record<string, unknown> = {
      id: 'source-a-new',
      trackMatte: { isTrackMatte: true, sourceVisible: false, alphaMaskEnabled: true },
    };
    const sourceB: Record<string, unknown> = {
      id: 'source-b-new',
      trackMatte: { isTrackMatte: true },
    };
    const target: Record<string, unknown> = {
      id: 'target',
      trackMatte: {
        isTrackMatte: false,
        alphaMaskEnabled: false,
        references: [
          { source: { id: 'source-a-old' }, inverted: false },
          { source: { id: 'source-b-old' }, inverted: true },
        ],
      },
    };
    const collector = createCollector([sourceA, sourceB, target]);

    applyGEMaskRemap(collector, { 'source-a-old': 'source-a-new', 'source-b-old': 'source-b-new' });

    expect(sourceA['trackMatte']).toEqual({ isTrackMatte: true, alphaMaskEnabled: true });
    expect(target['trackMatte']).toEqual({
      references: [
        { source: { id: 'source-a-new' } },
        { source: { id: 'source-b-new' }, inverted: true },
      ],
    });
  });

  it('keeps a trackMatte reference that already targets a generated component', () => {
    const source = { id: 'source-current', trackMatte: { isTrackMatte: true, alphaMaskEnabled: false } };
    const target: Record<string, unknown> = {
      id: 'target',
      trackMatte: { isTrackMatte: false, references: [{ source: { id: 'source-current' }, inverted: false }] },
    };

    applyGEMaskRemap(createCollector([source, target]), {});

    expect(source['trackMatte']).toEqual({ isTrackMatte: true });
    expect(target['trackMatte']).toEqual({ references: [{ source: { id: 'source-current' } }] });
  });

  it('removes unresolved or reference-less non-source trackMattes', () => {
    const unresolved: Record<string, unknown> = {
      id: 'unresolved',
      trackMatte: { isTrackMatte: false, references: [{ source: { id: 'missing-source' }, inverted: true }] },
    };
    const emptyTarget: Record<string, unknown> = {
      id: 'empty',
      trackMatte: { isTrackMatte: false },
    };

    applyGEMaskRemap(createCollector([unresolved, emptyTarget]), {});

    expect(unresolved).not.toHaveProperty('trackMatte');
    expect(emptyTarget).not.toHaveProperty('trackMatte');
  });
});
