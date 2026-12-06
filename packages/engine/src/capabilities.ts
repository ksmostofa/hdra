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
        densityScale: 0.45,
        radiusCompensation: 1.35,
        maxBeads: 5_500,
        maxBeadIterations: 42_000,
        tentacleSegments: [8, 14],
        beadSegments: [5, 3],
        maxDpr: 1.5,
        enableDof: false,
        enableBloom: false,
      };
    case 'medium':
      return {
        tier: 'medium',
        densityScale: 0.72,
        radiusCompensation: 1.16,
        maxBeads: 11_000,
        maxBeadIterations: 75_000,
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

/**
 * Predicts the likely LOD profile synchronously before GPU init completes so geometry
 * worker generation can overlap with WebGPU/WebGL2 initialization on cold start.
 */
export function predictInitialLod(): LodProfile {
  const isBrowser = typeof window !== 'undefined' && typeof navigator !== 'undefined';
  const qualityParam = isBrowser
    ? new URLSearchParams(window.location.search).get('quality')?.toLowerCase()
    : null;
  if (qualityParam === 'medium') return getLodProfile('medium');
  if (qualityParam === 'mobile') return getLodProfile('mobile');
  return getLodProfile('high');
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

  const qualityParam = isBrowser
    ? new URLSearchParams(window.location.search).get('quality')?.toLowerCase()
    : null;
  const forceUltra = qualityParam === 'ultra';
  const forceMedium = qualityParam === 'medium';

  let gpuTier: GpuTier = 'high';
  if (forceMedium) {
    gpuTier = 'medium';
  } else if (qualityParam === 'mobile') {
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
