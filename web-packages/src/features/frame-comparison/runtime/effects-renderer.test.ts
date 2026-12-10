import { afterEach, describe, expect, it, vi } from 'vitest';
import { EffectsRenderer } from './effects-renderer';

const mocks = vi.hoisted(() => ({
  gotoAndStop: vi.fn(),
  compileAllShaders: vi.fn(),
  waitForAnimationFrame: vi.fn(),
}));

vi.mock('../../ge-runtime/register-plugins', () => ({}));
vi.mock('@galacean/effects', () => ({
  Player: class {
    compiled = false;
    renderer = {
      getShaderLibrary: () => this.library,
    };
    library = {
      compileAllShaders: (callback?: (results: unknown[]) => void) => {
        mocks.compileAllShaders(callback);
        if (callback == null) {
          this.compiled = true;
        } else if (this.compiled) {
          callback([]);
        } else {
          mocks.waitForAnimationFrame();
        }
      },
    };
    loadScene() {
      return new Promise(resolve => this.library.compileAllShaders(resolve));
    }
    gotoAndStop = mocks.gotoAndStop;
    dispose = vi.fn();
  },
  AssetManager: class {
    loadScene(scene: unknown) { return Promise.resolve(scene); }
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('manual GE capture', () => {
  it('finishes shader compilation without waiting for animation frames in a background tab', async () => {
    vi.stubGlobal('document', {
      body: { appendChild: vi.fn() },
      createElement: () => ({ style: {}, appendChild: vi.fn(), remove: vi.fn() }),
    });
    const renderer = new EffectsRenderer(100, 100);

    try {
      const loading = renderer.load({});

      await vi.waitFor(() => expect(mocks.gotoAndStop).toHaveBeenCalledWith(0), { timeout: 500 });
      await loading;
      expect(mocks.waitForAnimationFrame).not.toHaveBeenCalled();
      expect(mocks.compileAllShaders).toHaveBeenNthCalledWith(1, undefined);
    } finally {
      renderer.dispose();
    }
  });
});
