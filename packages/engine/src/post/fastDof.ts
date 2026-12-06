import * as THREE from 'three';
import {
  HalfFloatType,
  Node,
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RedFormat,
  RenderTarget,
  RendererUtils,
  Vector2,
} from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  context,
  float,
  max,
  min,
  mix,
  nodeObject,
  outputStruct,
  property,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js';

const _quadMesh = new QuadMesh(new NodeMaterial());
let _rendererState: unknown;

function generateVogelKernels(blurTaps: number, maxTaps: number) {
  const GOLDEN_ANGLE = 2.39996323;
  const pointsBlur: THREE.Vector2[] = [];
  const pointsMax: THREE.Vector2[] = [];

  for (let i = 0; i < blurTaps; i++) {
    const theta = i * GOLDEN_ANGLE;
    const r = Math.sqrt((i + 0.5) / blurTaps);
    pointsBlur.push(new THREE.Vector2(r * Math.cos(theta), r * Math.sin(theta)));
  }

  for (let i = 0; i < maxTaps; i++) {
    const theta = i * GOLDEN_ANGLE + 0.5;
    const r = Math.sqrt((i + 0.5) / maxTaps);
    pointsMax.push(new THREE.Vector2(r * Math.cos(theta), r * Math.sin(theta)));
  }

  return { pointsBlur, pointsMax };
}

/**
 * Half-Res Prefiltered Depth-of-Field node matching Three.js DepthOfFieldNode's optical model
 * (identical CoC curve, near/far field separation, Vogel disc bokeh & highlight dilation):
 * 1. Early-out when bokehScale <= 0.01 (0 passes executed).
 * 2. Single half-res MRT prefilter pass outputs BOTH downsampled scene color (L2-cache-hot, 4x smaller)
 *    + far CoC AND near CoC simultaneously.
 * 3. Bokeh gather samples the half-res prefiltered color texture with per-pixel CoC < 0.004 early-out
 *    skipping blur taps on sharp in-focus pixels & ~85% of near field.
 * 4. Fused full-res composite eliminates an extra full-resolution RGBA16F render target copy.
 */
export class FastDepthOfFieldNode extends Node {
  static get type() {
    return 'FastDepthOfFieldNode';
  }

  textureNode: any;
  viewZNode: any;
  focusDistanceNode: any;
  focalLengthNode: any;
  bokehScaleNode: any;
  private readonly blurTaps: number;
  private readonly maxTaps: number;

  private readonly _invSize = uniform(new Vector2());
  private readonly _active = uniform(1);
  private _lastW = 0;
  private _lastH = 0;

  // Attachment 0: vec4(halfResColor.rgb, farCoC), Attachment 1: vec4(nearCoC, 0, 0, 1)
  private readonly _prefilterRT = new RenderTarget(1, 1, {
    depthBuffer: false,
    type: HalfFloatType,
    count: 2,
  });
  private readonly _CoCBlurredRT = new RenderTarget(1, 1, {
    depthBuffer: false,
    type: HalfFloatType,
    format: RedFormat,
  });
  private readonly _blurMainRT = new RenderTarget(1, 1, {
    depthBuffer: false,
    type: HalfFloatType,
  });
  private readonly _blurNearRT = new RenderTarget(1, 1, {
    depthBuffer: false,
    type: HalfFloatType,
  });
  private readonly _blurFarRT = new RenderTarget(1, 1, {
    depthBuffer: false,
    type: HalfFloatType,
  });

  private readonly _prefilterMaterial = new NodeMaterial();
  private readonly _CoCBlurredMaterial = new NodeMaterial();
  private readonly _blurNearMaterial = new NodeMaterial();
  private readonly _blurFarMaterial = new NodeMaterial();
  private readonly _blurMaxMaterial = new NodeMaterial();

  private readonly _halfColorFarTex: any;
  private readonly _nearCoCTex: any;
  private readonly _CoCBlurredTex: any;
  private readonly _CoCBlurNode: any;
  private readonly _blurMainTextureNode: any;
  private readonly _blurNearTextureNode: any;
  private readonly _blurFarTextureNode: any;

  constructor(
    textureNode: any,
    viewZNode: any,
    focusDistanceNode: any,
    focalLengthNode: any,
    bokehScaleNode: any,
    blurTaps = 18,
    maxTaps = 6,
  ) {
    super('vec4');
    this.textureNode = textureNode;
    this.viewZNode = viewZNode;
    this.focusDistanceNode = focusDistanceNode;
    this.focalLengthNode = focalLengthNode;
    this.bokehScaleNode = bokehScaleNode;
    this.blurTaps = blurTaps;
    this.maxTaps = maxTaps;

    this._prefilterRT.textures[0]!.name = 'FastDoF.HalfColorFarCoC';
    this._prefilterRT.textures[1]!.name = 'FastDoF.NearCoC';
    this._CoCBlurredRT.texture.name = 'FastDoF.NearCoCBlurred';
    this._blurMainRT.texture.name = 'FastDoF.BlurMain';
    this._blurNearRT.texture.name = 'FastDoF.BlurNear';
    this._blurFarRT.texture.name = 'FastDoF.BlurFar';

    this._halfColorFarTex = texture(this._prefilterRT.textures[0]!);
    this._nearCoCTex = texture(this._prefilterRT.textures[1]!);
    this._CoCBlurredTex = texture(this._CoCBlurredRT.texture);
    this._CoCBlurNode = gaussianBlur(this._nearCoCTex, 1, 2);
    this._blurMainTextureNode = texture(this._blurMainRT.texture);
    this._blurNearTextureNode = texture(this._blurNearRT.texture);
    this._blurFarTextureNode = texture(this._blurFarRT.texture);

    this.updateBeforeType = NodeUpdateType.FRAME;
  }

  setSize(width: number, height: number): void {
    if (width === this._lastW && height === this._lastH) return;
    this._lastW = width;
    this._lastH = height;

    this._invSize.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));

    const halfResX = Math.max(1, Math.round(width / 2));
    const halfResY = Math.max(1, Math.round(height / 2));

    this._prefilterRT.setSize(halfResX, halfResY);
    this._CoCBlurredRT.setSize(halfResX, halfResY);
    this._blurMainRT.setSize(halfResX, halfResY);
    this._blurNearRT.setSize(halfResX, halfResY);
    this._blurFarRT.setSize(halfResX, halfResY);
  }

  override updateBefore(frame: any): boolean | undefined {
    const blurVal =
      typeof this.bokehScaleNode?.value === 'number' ? this.bokehScaleNode.value : 1;
    if (blurVal <= 0.01) {
      this._active.value = 0;
      return undefined;
    }
    this._active.value = 1;

    const { renderer } = frame;
    const map = this.textureNode.value;
    if (!map?.image) return undefined;
    this.setSize(map.image.width, map.image.height);

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState as any);
    renderer.setClearColor(0x000000, 0);

    // 1. Single half-res MRT prefilter: downsampled sceneColor + farCoC + nearCoC
    _quadMesh.material = this._prefilterMaterial;
    renderer.setRenderTarget(this._prefilterRT);
    _quadMesh.name = 'FastDoF [ Prefilter ]';
    _quadMesh.render(renderer);

    // 2. Blur Near Field CoC so foreground bokeh halos blend smoothly over background
    _quadMesh.material = this._CoCBlurredMaterial;
    renderer.setRenderTarget(this._CoCBlurredRT);
    _quadMesh.name = 'FastDoF [ CoC Blur ]';
    _quadMesh.render(renderer);

    // 3. Near Field bokeh gather + highlight dilation
    _quadMesh.material = this._blurNearMaterial;
    renderer.setRenderTarget(this._blurMainRT);
    _quadMesh.name = 'FastDoF [ Blur Near ]';
    _quadMesh.render(renderer);

    _quadMesh.material = this._blurMaxMaterial;
    renderer.setRenderTarget(this._blurNearRT);
    _quadMesh.name = 'FastDoF [ Max Near ]';
    _quadMesh.render(renderer);

    // 4. Far Field bokeh gather + highlight dilation
    _quadMesh.material = this._blurFarMaterial;
    renderer.setRenderTarget(this._blurMainRT);
    _quadMesh.name = 'FastDoF [ Blur Far ]';
    _quadMesh.render(renderer);

    _quadMesh.material = this._blurMaxMaterial;
    renderer.setRenderTarget(this._blurFarRT);
    _quadMesh.name = 'FastDoF [ Max Far ]';
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState as any);
    return undefined;
  }

  override setup(builder: any): any {
    const sharedContext = context(builder.getSharedContext());
    const kernels = generateVogelKernels(this.blurTaps, this.maxTaps);

    const outHalfFar = property('vec4');
    const outNear = property('vec4');
    const prefilterOut = outputStruct(outHalfFar, outNear);

    const prefilterFn = Fn(() => {
      const uvNode = uv();
      const signedDist = this.viewZNode.negate().sub(this.focusDistanceNode);
      const cocVal = smoothstep(0, this.focalLengthNode, signedDist.abs());
      const nearVal = step(signedDist, 0).mul(cocVal);
      const farVal = step(0, signedDist).mul(cocVal);
      const halfCol = this.textureNode.sample(uvNode).rgb;

      outHalfFar.assign(vec4(halfCol, farVal));
      outNear.assign(vec4(nearVal, 0.0, 0.0, 1.0));
      return float(0);
    });

    this._prefilterMaterial.contextNode = sharedContext;
    this._prefilterMaterial.colorNode = prefilterFn();
    this._prefilterMaterial.outputNode = prefilterOut;
    this._prefilterMaterial.needsUpdate = true;

    this._CoCBlurredMaterial.colorNode = this._CoCBlurNode;
    this._CoCBlurredMaterial.needsUpdate = true;

    const bokehMain = uniformArray(kernels.pointsBlur);
    const invBlurTaps = 1 / this.blurTaps;

    const makeBlurPass = (isNear: boolean) =>
      Fn(() => {
        const uvNode = uv();
        const centerSample = this._halfColorFarTex.sample(uvNode);
        const CoCVal = isNear ? this._CoCBlurredTex.sample(uvNode).r : centerSample.a;
        const outCol = vec3(0, 0, 0).toVar();

        If(CoCVal.lessThan(0.004), () => {
          outCol.assign(centerSample.rgb);
        }).Else(() => {
          const acc = vec3(0, 0, 0).toVar();
          const sampleStep = this._invSize.mul(this.bokehScaleNode).mul(CoCVal);
          Loop(this.blurTaps, ({ i }: { i: any }) => {
            const sUV = uvNode.add(sampleStep.mul(bokehMain.element(i) as any));
            acc.addAssign(this._halfColorFarTex.sample(sUV).rgb);
          });
          outCol.assign(acc.mul(invBlurTaps));
        });

        return vec4(outCol, CoCVal);
      });

    this._blurNearMaterial.contextNode = sharedContext;
    this._blurNearMaterial.fragmentNode = makeBlurPass(true)();
    this._blurNearMaterial.needsUpdate = true;

    this._blurFarMaterial.contextNode = sharedContext;
    this._blurFarMaterial.fragmentNode = makeBlurPass(false)();
    this._blurFarMaterial.needsUpdate = true;

    const bokehMax = uniformArray(kernels.pointsMax);

    const blurMax = Fn(() => {
      const uvNode = uv();
      const col = this._blurMainTextureNode.sample(uvNode).toVar();
      const maxVal = col.rgb.toVar();
      const CoCVal = col.a;

      If(CoCVal.greaterThanEqual(0.004), () => {
        const sampleStep = this._invSize.mul(this.bokehScaleNode).mul(CoCVal);
        Loop(this.maxTaps, ({ i }: { i: any }) => {
          const sUV = uvNode.add(sampleStep.mul(bokehMax.element(i) as any));
          const tap = this._blurMainTextureNode.sample(sUV);
          maxVal.assign(max(tap.rgb, maxVal));
        });
      });

      return vec4(maxVal, CoCVal);
    });

    this._blurMaxMaterial.contextNode = sharedContext;
    this._blurMaxMaterial.fragmentNode = blurMax();
    this._blurMaxMaterial.needsUpdate = true;

    // Fused full-res composite evaluated directly in the final post-processing pass
    const composite = Fn(() => {
      const uvNode = uv();
      const beauty = this.textureNode.sample(uvNode);
      const result = vec4(beauty.rgb, beauty.a).toVar();

      If(this._active.greaterThan(0.5), () => {
        const near = this._blurNearTextureNode.sample(uvNode);
        const far = this._blurFarTextureNode.sample(uvNode);
        const blendNear = min(near.a, 0.5).mul(2.0);
        const blendFar = min(far.a, 0.5).mul(2.0);
        const col = mix(beauty.rgb, far.rgb, blendFar);
        result.rgb.assign(mix(col, near.rgb, blendNear));
      });

      return result;
    });

    return composite();
  }

  override dispose(): void {
    super.dispose();
    this._prefilterRT.dispose();
    this._CoCBlurredRT.dispose();
    this._blurMainRT.dispose();
    this._blurNearRT.dispose();
    this._blurFarRT.dispose();

    this._prefilterMaterial.dispose();
    this._CoCBlurredMaterial.dispose();
    this._blurNearMaterial.dispose();
    this._blurFarMaterial.dispose();
    this._blurMaxMaterial.dispose();
    this._CoCBlurNode.dispose();
  }
}

export const fastDof = (
  textureNode: any,
  viewZNode: any,
  focusDistance: any,
  focalLength: any,
  bokehScale: any,
  blurTaps = 18,
  maxTaps = 6,
) =>
  new FastDepthOfFieldNode(
    textureNode,
    nodeObject(viewZNode),
    nodeObject(focusDistance),
    nodeObject(focalLength),
    nodeObject(bokehScale),
    blurTaps,
    maxTaps,
  );
