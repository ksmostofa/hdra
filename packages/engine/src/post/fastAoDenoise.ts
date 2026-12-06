import type * as THREE from 'three';
import {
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
  abs,
  context,
  exp,
  float,
  nodeObject,
  perspectiveDepthToViewZ,
  texture,
  uniform,
  uv,
  vec2,
  vec4,
} from 'three/tsl';

const _quadMesh = new QuadMesh(new NodeMaterial());
let _rendererState: unknown;

/**
 * Lightweight half-resolution 3x3 depth-aware cross-bilateral AO filter.
 * Replaces Three.js DenoiseNode's full-res 85-tap depth-normal reconstruction pass
 * while preserving crisp silhouette edges and smooth crevice AO.
 * Skips execution completely (0 passes) when `gtaoStrength <= 0.001`.
 */
export class FastAoDenoiseNode extends Node {
  static get type() {
    return 'FastAoDenoiseNode';
  }

  private readonly aoTextureNode: any;
  private readonly depthTextureNode: any;
  private readonly gtaoStrengthNode: any;
  private readonly cameraNear: any;
  private readonly cameraFar: any;
  private readonly _invSize = uniform(new Vector2());
  private readonly _rt = new RenderTarget(1, 1, { depthBuffer: false, format: RedFormat });
  private readonly _mat = new NodeMaterial();
  private readonly _outTex: any;
  private _lastW = 0;
  private _lastH = 0;

  constructor(
    aoTextureNode: any,
    depthTextureNode: any,
    camera: THREE.PerspectiveCamera,
    gtaoStrengthNode: any,
  ) {
    super('vec4');
    this.aoTextureNode = aoTextureNode;
    this.depthTextureNode = depthTextureNode;
    this.gtaoStrengthNode = gtaoStrengthNode;
    this.cameraNear = float(camera.near);
    this.cameraFar = float(camera.far);
    this._rt.texture.name = 'FastAoDenoise.Output';
    this._outTex = texture(this._rt.texture);
    this.updateBeforeType = NodeUpdateType.FRAME;
  }

  getTextureNode(): any {
    return this._outTex;
  }

  override updateBefore(frame: any): boolean | undefined {
    const strength =
      typeof this.gtaoStrengthNode?.value === 'number' ? this.gtaoStrengthNode.value : 1;
    if (strength <= 0.001) return undefined;

    const { renderer } = frame;
    const map = this.aoTextureNode.value;
    if (!map?.image) return undefined;
    const w = Math.max(1, map.image.width);
    const h = Math.max(1, map.image.height);
    if (w !== this._lastW || h !== this._lastH) {
      this._lastW = w;
      this._lastH = h;
      this._invSize.value.set(1 / w, 1 / h);
      this._rt.setSize(w, h);
    }

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState as any);
    _quadMesh.material = this._mat;
    renderer.setRenderTarget(this._rt);
    _quadMesh.name = 'FastAoDenoise';
    _quadMesh.render(renderer);
    RendererUtils.restoreRendererState(renderer, _rendererState as any);
    return undefined;
  }

  override setup(builder: any): any {
    const sharedContext = context(builder.getSharedContext());

    // 3x3 cross-bilateral filter at half-res using linear viewZ depth edge-stopping
    const offsets: readonly [number, number, number][] = [
      [-1, -1, 0.0625],
      [0, -1, 0.125],
      [1, -1, 0.0625],
      [-1, 0, 0.125],
      [1, 0, 0.125],
      [-1, 1, 0.0625],
      [0, 1, 0.125],
      [1, 1, 0.0625],
    ];

    const sampleViewZ = (sUv: any) =>
      perspectiveDepthToViewZ(
        this.depthTextureNode.sample(sUv).x,
        this.cameraNear,
        this.cameraFar,
      );

    const filterFn = Fn(() => {
      const uvNode = uv();
      const centerZ = sampleViewZ(uvNode);
      const outAo = float(1.0).toVar();

      // Backdrop sphere sits at r = 60 (viewZ < -20): strictly unoccluded, skips ~75% of screen pixels!
      If(centerZ.greaterThan(-20.0), () => {
        const centerAo = this.aoTextureNode.sample(uvNode).r;
        let sum: any = centerAo.mul(0.25);
        let wSum: any = float(0.25);

        for (const [ox, oy, spatialW] of offsets) {
          const sUv = uvNode.add(vec2(ox, oy).mul(this._invSize));
          const sAo = this.aoTextureNode.sample(sUv).r;
          const sZ = sampleViewZ(sUv);
          const depthW = exp(abs(sZ.sub(centerZ)).mul(-8.0));
          const w = depthW.mul(spatialW);
          sum = sum.add(sAo.mul(w));
          wSum = wSum.add(w);
        }

        outAo.assign(sum.div(wSum));
      });

      return vec4(outAo, outAo, outAo, 1.0);
    });

    this._mat.contextNode = sharedContext;
    this._mat.fragmentNode = filterFn();
    this._mat.needsUpdate = true;

    return this._outTex;
  }

  override dispose(): void {
    super.dispose();
    this._rt.dispose();
    this._mat.dispose();
  }
}

export const fastAoDenoise = (
  aoTextureNode: any,
  depthTextureNode: any,
  camera: THREE.PerspectiveCamera,
  gtaoStrengthNode: any,
) =>
  new FastAoDenoiseNode(
    nodeObject(aoTextureNode),
    nodeObject(depthTextureNode),
    camera,
    nodeObject(gtaoStrengthNode),
  );
