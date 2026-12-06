import type { CreatureGenome, HdriEnvironment } from '@hydra/genome';

export type RendererBackendKind = 'webgpu' | 'webgl2';

export type GpuTier = 'high' | 'medium' | 'mobile';

export interface RendererCapabilities {
  backend: RendererBackendKind;
  gpuTier: GpuTier;
  halfFloatColorBuffer: boolean;
  maxTextureSize: number;
  devicePixelRatio: number;
}

export interface HydraEngineOptions {
  canvas: HTMLCanvasElement;
  initialGenome: CreatureGenome;
  preferredBackend?: RendererBackendKind | 'auto';
  hdriBaseUrl?: string;
}

/**
 * Canonical public paths for bundled CC0 Poly Haven HDRIs copied into apps/studio/public/hdri/.
 */
export const HDRI_ASSET_PATHS: Record<Exclude<HdriEnvironment, 'procedural_studio'>, string> = {
  studio_small_08: '/hdri/studio_small_08_1k.hdr',
  studio_small_03: '/hdri/studio_small_03_1k.hdr',
  kloofendal_overcast: '/hdri/kloofendal_48d_partly_cloudy_1k.hdr',
};

export const ENGINE_PHASE_STATUS = 'phase-0-contract' as const;
