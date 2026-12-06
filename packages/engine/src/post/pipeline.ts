import * as THREE from 'three';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { RenderPipeline, type WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  floor,
  fract,
  luminance,
  max,
  mix,
  pass,
  pow,
  renderOutput,
  screenCoordinate,
  screenUV,
  select,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { LodProfile } from '../capabilities.js';
import type { HydraUniforms } from '../uniforms.js';
import { fastAoDenoise } from './fastAoDenoise.js';
import { fastDof } from './fastDof.js';

export interface HydraPostPipeline {
  render(): void;
  updateFocus(cameraDistance: number): void;
  dispose(): void;
}

/**
 * Filmic macro photography post-processing graph:
 * Scene Pass -> Conditional Half-Res GTAO + Fast Bilateral Denoise ->
 * Early-Out Half-Res Macro DoF (fused composite) -> Conditional Bloom (0 passes when strength === 0) ->
 * Filmic Color Grade -> Optical Vignette -> Micro Film Grain -> Ordered Dithering.
 */
export function createPostPipeline(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  uniforms: HydraUniforms,
  lod: LodProfile,
): HydraPostPipeline {
  // On high-PPI Retina/mobile screens (DPR >= 1.75), 2x2 pixel density already provides crisp supersampling;
  // on 1x-1.5x WebGL2 desktops, 2x MSAA halves HalfFloat RGBA16F resolve bandwidth while preserving crisp edges;
  // on 1x-1.5x WebGPU desktops, keep full 4x MSAA (WebGPU requires 1 or 4 samples).
  const skipRedundantMsaa = renderer.getPixelRatio() >= 1.75;
  const isWebGLBackend = Boolean((renderer as any).backend?.isWebGLBackend);
  const scenePass = skipRedundantMsaa
    ? pass(scene, camera, { samples: 0 })
    : isWebGLBackend
      ? pass(scene, camera, { samples: 2 })
      : pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const sceneDepth = scenePass.getTextureNode('depth');
  const viewZ = scenePass.getViewZNode();

  let working: any = sceneColor;
  let aoFactorNode: any = null;

  if (lod.enableDof) {
    // Half-res Ground-Truth Ambient Occlusion + fast half-res depth-aware bilateral denoise.
    // Completely bypassed (0 GPU passes) whenever uniforms.gtaoStrength <= 0.001!
    const aoPass: any = ao(sceneDepth, null as any, camera);
    aoPass.resolutionScale = 0.5;
    aoPass.radius.value = 0.24;
    aoPass.thickness.value = 0.9;
    aoPass.scale.value = 1.15;
    aoPass.samples.value = 6;

    const origAoUpdate = aoPass.updateBefore.bind(aoPass);
    aoPass.updateBefore = (frame: any) => {
      if (uniforms.gtaoStrength.value <= 0.001) return;
      origAoUpdate(frame);
    };

    const denoisedAo: any = fastAoDenoise(
      aoPass.getTextureNode(),
      sceneDepth,
      camera,
      uniforms.gtaoStrength,
    );
    aoFactorNode = select(
      uniforms.gtaoStrength.greaterThan(0.001),
      mix(float(1.0), clamp(denoisedAo.r, 0.15, 1.0), uniforms.gtaoStrength),
      float(1.0),
    );

    // Half-res prefiltered bokeh (14 bilinear taps = 56 effective full-res pixels, L2-cache-hot)
    // + fused composite directly into the final grading pass.
    working = fastDof(
      sceneColor,
      viewZ,
      uniforms.focusDistance,
      uniforms.focusDepth,
      uniforms.blur,
      14,
      4,
    );
  }

  if (aoFactorNode) {
    working = vec4(working.rgb.mul(aoFactorNode), working.a);
  }

  if (lod.enableBloom) {
    // Bypass all 12 bloom render passes completely whenever bloomStrength === 0 (all 10 default presets)
    const bloomNode: any = bloom(
      working,
      uniforms.bloomStrength,
      uniforms.bloomSpread,
      uniforms.bloomThreshold,
    );
    const origBloomUpdate = bloomNode.updateBefore.bind(bloomNode);
    bloomNode.updateBefore = (frame: any) => {
      if (uniforms.bloomStrength.value <= 0.0005) return;
      origBloomUpdate(frame);
    };
    const gatedBloom = select(
      uniforms.bloomStrength.greaterThan(0.0005),
      bloomNode,
      vec4(0.0, 0.0, 0.0, 0.0),
    );
    working = working.add(gatedBloom);
  }

  // Tone-mapped sRGB output followed by subtle photographic grading
  const gradedInput = renderOutput(working);

  // Exposure + warmth/tint white balance + S-curve contrast + saturation
  let rgb: any = gradedInput.rgb.mul(pow(float(2.0), uniforms.exposure));
  rgb = rgb.mul(
    vec3(
      uniforms.warmth.mul(0.25).add(1.0),
      uniforms.tint.mul(-0.25).add(1.0),
      uniforms.warmth.mul(-0.25).add(1.0),
    ),
  );
  rgb = max(rgb.sub(0.5).mul(uniforms.contrast).add(0.5), 0.0);

  const luma = luminance(rgb);
  rgb = mix(vec3(luma), rgb, uniforms.saturation);

  // Shadow / highlight split-tone calibration
  const tintWeight = float(0.35);
  const shadowMean = uniforms.shadowsColor.r
    .add(uniforms.shadowsColor.g)
    .add(uniforms.shadowsColor.b)
    .div(3.0);
  const shadowNorm = mix(
    vec3(1.0),
    uniforms.shadowsColor.div(max(shadowMean, 0.001)),
    tintWeight,
  );
  const highMean = uniforms.highlightsColor.r
    .add(uniforms.highlightsColor.g)
    .add(uniforms.highlightsColor.b)
    .div(3.0);
  const highNorm = mix(
    vec3(1.0),
    uniforms.highlightsColor.div(max(highMean, 0.001)),
    tintWeight,
  );
  rgb = rgb.mul(mix(shadowNorm, highNorm, smoothstep(0.0, 0.7, luma)));

  // Soft macro lens vignette
  const distFromCenter = screenUV.sub(0.5).length().mul(1.414);
  const vig = smoothstep(0.45, 1.35, distFromCenter).mul(uniforms.vignette);
  rgb = rgb.mul(vig.oneMinus());

  // Subtle organic sensor micro-grain + triangular ordered dither (eliminates 8-bit dark banding)
  const px = floor(screenCoordinate.xy);
  const hashA = fract(
    sin(dot(px.add(fract(uniforms.time.mul(13.7)).mul(17.0)), vec2(12.9898, 78.233))).mul(
      43758.5453,
    ),
  );
  const hashB = fract(
    sin(dot(px.add(vec2(19.3, 41.7)), vec2(93.9898, 67.345))).mul(24634.6345),
  );
  const triNoise = hashA.sub(hashB);
  rgb = rgb.add(triNoise.mul(uniforms.grain.add(1.0 / 255.0)));

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const outRgb: any = clamp(rgb, 0.0, 1.0);
  pipeline.outputNode = vec4(outRgb, gradedInput.a);

  return {
    render() {
      pipeline.render();
    },
    updateFocus(cameraDistance: number) {
      uniforms.focusDistance.value = Math.max(0.2, cameraDistance + uniforms.focus.value);
    },
    dispose() {
      pipeline.dispose();
    },
  };
}
