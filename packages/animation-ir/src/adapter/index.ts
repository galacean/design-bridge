export type { ConversionDiagnostic } from './diagnostic.js';
export { mapIRParticleScalarValues } from './map-particle-values.js';
export {
  getDefaultIRPerspectiveDistance, getDefaultIRPerspectiveNear, projectIRPoint, resolveIRPerspective,
  type ResolvedIRPerspective,
} from './perspective.js';
export { createIRResourceSource, getIRResourceSourceUrl, resolveIRResourceUrl } from './resource.js';
export { createIRScene, getIRSceneEntryComposition } from './scene.js';
