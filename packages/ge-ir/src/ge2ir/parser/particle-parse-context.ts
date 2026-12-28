import type { ConversionDiagnostic } from '@galacean/animation-ir/adapter';
import type {
  ParticleFieldDiagnostic, ParticleFieldDiagnosticReporter,
} from '../../common/parse-particle-fields';

export interface ParticleModuleParseContext {
  readonly frameRate: number;
  readonly ratio: number;
  readonly componentPath: string;
  readonly sourceId: string;
  readonly diagnostics: ConversionDiagnostic[];
  readonly reportDiagnostic: ParticleFieldDiagnosticReporter;
  readonly resolveTextureAssetId: (textureRef: unknown) => string | undefined;
  readonly particleFollowParent: boolean;
  readonly mapWorldToEmitterLocal: (worldPoint: readonly [number, number, number]) => [number, number, number];
  readonly emitterPositionDynamic: boolean;
}

export function pushParticleImportDiagnostic(
  parseCtx: Pick<ParticleModuleParseContext, 'componentPath' | 'sourceId' | 'diagnostics'>,
  options: ParticleFieldDiagnostic,
): void {
  parseCtx.diagnostics.push({
    code: options.code,
    severity: options.severity,
    action: options.action,
    path: `${parseCtx.componentPath}.${options.subpath}`,
    sourceId: parseCtx.sourceId,
    feature: options.feature,
    message: options.message,
  });
}
