export type RendererBackendKind = 'webgpu' | 'webgl2';
export type GpuTier = 'high' | 'medium' | 'mobile';

export interface LodProfile {
  tier: GpuTier;
  /** Multiplier applied to raw instance counts (tentacles, beads, scales, ocelli). */
  densityScale: number;
  /** Compensating radius/thickness multiplier so visual fullness stays 1:1 across tiers. */
  radiusCompensation: number;
  /** Maximum bead count cap. */
  maxBeads: number;
  /** Maximum Poisson iterations for beads. */
  maxBeadIterations: number;
  /** Tentacle radial/length segment resolution. */
  tentacleSegments: [number, number];
  /** Bead segment resolution. */
  beadSegments: [number, number];
  /** Max device pixel ratio cap. */
  maxDpr: number;
  /** Enable full bokeh Depth-of-Field pass. */
  enableDof: boolean;
  /** Enable multi-mip bloom pass. */
  enableBloom: boolean;
}

export interface RendererCapabilities {
  backend: RendererBackendKind;
  gpuTier: GpuTier;
  gpuRenderer: string;
  isSoftwareRenderer: boolean;
  halfFloatColorBuffer: boolean;
  maxTextureSize: number;
  devicePixelRatio: number;
  lod: LodProfile;
}

export function getLodProfile(tier: GpuTier): LodProfile {
  switch (tier) {
    case 'mobile':
      return {
        tier: 'mobile',
        densityScale: 0.55,
        radiusCompensation: 1.24,
        maxBeads: 8_000,
        maxBeadIterations: 60_000,
        tentacleSegments: [8, 14],
        beadSegments: [6, 4],
        maxDpr: 1.5,
        enableDof: false,
        enableBloom: false,
      };
    case 'medium':
      return {
        tier: 'medium',
        densityScale: 0.78,
        radiusCompensation: 1.12,
        maxBeads: 20_000,
        maxBeadIterations: 140_000,
        tentacleSegments: [12, 20],
        beadSegments: [6, 4],
        maxDpr: 1.75,
        enableDof: true,
        enableBloom: true,
      };
    case 'high':
    default:
      return {
        tier: 'high',
        densityScale: 1.0,
        radiusCompensation: 1.0,
        maxBeads: 60_000,
        maxBeadIterations: 380_000,
        tentacleSegments: [14, 22],
        beadSegments: [8, 5],
        maxDpr: 2.0,
        enableDof: true,
        enableBloom: true,
      };
  }
}

export function resolveRequestedBackend(
  explicit?: RendererBackendKind | 'auto',
): RendererBackendKind | 'auto' {
  if (explicit && explicit !== 'auto') return explicit;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('renderer')?.toLowerCase();
    if (param === 'webgl' || param === 'webgl2') return 'webgl2';
    if (param === 'webgpu') return 'webgpu';
  }
  return 'auto';
}

export async function detectWebGpuSupport(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter: (opts?: { powerPreference?: string }) => Promise<unknown | null> };
  };
  if (!nav.gpu) return false;
  try {
    const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
    return adapter !== null;
  } catch {
    return false;
  }
}

export const QUALITY_STORAGE_KEY = 'hydra.quality';

/** Normalizes user-facing quality names ('ultra' | 'balanced' | 'fast') and legacy tier names. */
export function parseQualityTier(value: string | null | undefined): GpuTier | null {
  switch (value?.toLowerCase()) {
    case 'ultra':
    case 'high':
      return 'high';
    case 'balanced':
    case 'medium':
      return 'medium';
    case 'fast':
    case 'mobile':
      return 'mobile';
    default:
      return null;
  }
}

/** Explicit quality request: `?quality=` URL param wins, then the persisted in-app toggle choice. */
export function readRequestedQuality(): GpuTier | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = parseQualityTier(new URLSearchParams(window.location.search).get('quality'));
  if (fromUrl) return fromUrl;
  try {
    return parseQualityTier(window.localStorage?.getItem(QUALITY_STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Persists the in-app quality toggle choice so reloads keep it. */
export function persistQualityPreference(tier: GpuTier): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(QUALITY_STORAGE_KEY, tier);
  } catch {
    // Storage unavailable (private mode); choice still applies for this session
  }
}

/**
 * Predicts the likely LOD profile synchronously before GPU init completes so geometry
 * worker generation can overlap with WebGPU/WebGL2 initialization on cold start.
 */
export function predictInitialLod(): LodProfile {
  return getLodProfile(readRequestedQuality() ?? 'high');
}

export function probeCapabilities(backend: RendererBackendKind): RendererCapabilities {
  const isBrowser = typeof window !== 'undefined' && typeof navigator !== 'undefined';
  const ua = isBrowser ? navigator.userAgent : '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cores = isBrowser ? (navigator.hardwareConcurrency ?? 4) : 8;
  const dpr = isBrowser ? window.devicePixelRatio || 1 : 1;

  let halfFloatColorBuffer = backend === 'webgpu';
  let maxTextureSize = 4096;
  let gpuRenderer = 'unknown';
  let isSoftwareRenderer = false;

  if (typeof document !== 'undefined') {
    try {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2', { powerPreference: 'high-performance' });
      if (gl) {
        if (backend === 'webgl2') {
          halfFloatColorBuffer = Boolean(
            gl.getExtension('EXT_color_buffer_half_float') ||
              gl.getExtension('EXT_color_buffer_float'),
          );
        }
        maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) {
          gpuRenderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? 'unknown');
        } else {
          gpuRenderer = String(gl.getParameter(gl.RENDERER) ?? 'unknown');
        }
        isSoftwareRenderer = /SwiftShader|llvmpipe|Software|Basic Render|Subzero/i.test(
          gpuRenderer,
        );
      }
    } catch {
      // Ignore probe error on restricted environments
    }
  }

  const requested = readRequestedQuality();
  const forceUltra = requested === 'high';
  const forceMedium = requested === 'medium';
  const forceFast = requested === 'mobile';

  let gpuTier: GpuTier = 'high';
  if (forceMedium) {
    gpuTier = 'medium';
  } else if (forceFast) {
    gpuTier = 'mobile';
  } else if (!forceUltra) {
    if (isSoftwareRenderer || maxTextureSize <= 2048) {
      gpuTier = 'mobile';
    } else if (!isMobileUa && backend === 'webgl2' && (!halfFloatColorBuffer || cores <= 4)) {
      gpuTier = 'medium';
    }
  }

  const lod = getLodProfile(gpuTier);
  if (isSoftwareRenderer && !forceUltra && !forceMedium) {
    lod.maxDpr = 1.0;
    lod.enableDof = false;
    lod.enableBloom = false;
  }
  if (!halfFloatColorBuffer && !forceUltra && !forceMedium) {
    lod.enableDof = false;
  }

  return {
    backend,
    gpuTier,
    gpuRenderer,
    isSoftwareRenderer,
    halfFloatColorBuffer,
    maxTextureSize,
    devicePixelRatio: Math.min(dpr, lod.maxDpr),
    lod,
  };
}
