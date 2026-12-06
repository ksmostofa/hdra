import type { HdriEnvironment, LightingMode } from '@hydra/genome';
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import {
  MeshBasicNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  attribute,
  clamp,
  color,
  mix,
  normalLocal,
  pmremTexture,
  screenUV,
  smoothstep,
  vec3,
} from 'three/tsl';
import type { HydraUniforms } from '../uniforms.js';

export const HDRI_ASSET_PATHS: Record<Exclude<HdriEnvironment, 'procedural_studio'>, string> = {
  studio_small_08: '/hdri/studio_small_08_1k.hdr',
  studio_small_03: '/hdri/studio_small_03_1k.hdr',
  kloofendal_overcast: '/hdri/kloofendal_48d_partly_cloudy_1k.hdr',
};

function buildProceduralStudioScene(mode: LightingMode): THREE.Scene {
  const studio = new THREE.Scene();

  const domeMat = new MeshBasicNodeMaterial({ side: THREE.BackSide });
  const y = normalLocal.y;

  if (mode === 'light_studio') {
    // Clinical Florian alabaster / gallery cyclorama bounce dome
    const floor = color('#c8cdd4');
    const horizon = color('#eceff2');
    const zenith = color('#ffffff');
    domeMat.colorNode = mix(
      mix(floor, horizon, smoothstep(-0.35, 0.08, y)),
      zenith,
      smoothstep(0.08, 0.85, y),
    );
  } else {
    // Abyssal dark velvet studio dome
    const floor = color('#020204');
    const horizon = color('#090b10');
    const zenith = color('#161a24');
    domeMat.colorNode = mix(
      mix(floor, horizon, smoothstep(-0.4, 0.05, y)),
      zenith,
      smoothstep(0.05, 0.9, y).pow(1.3),
    );
  }
  studio.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), domeMat));

  const addSoftbox = (
    rgb: [number, number, number],
    w: number,
    h: number,
    pos: [number, number, number],
  ) => {
    const mat = new MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    mat.colorNode = vec3(rgb[0], rgb[1], rgb[2]);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    panel.position.set(pos[0], pos[1], pos[2]);
    panel.lookAt(0, 0, 0);
    studio.add(panel);
  };

  if (mode === 'light_studio') {
    // Overhead diffused studio canopy + cool side bounce + crisp rim card
    addSoftbox([4.2, 4.15, 4.0], 16, 11, [0, 9.5, 2.5]);
    addSoftbox([2.2, 2.45, 2.9], 9, 7, [-8, 3, -5]);
    addSoftbox([1.8, 1.72, 1.65], 8, 5, [8.5, 2, 4.5]);
  } else {
    // Moody studio key softbox + cool abyssal rim
    addSoftbox([3.7, 3.55, 3.3], 13, 8, [0, 8, 2]);
    addSoftbox([3.0, 4.5, 8.0], 5, 2.5, [-7, 2.5, -6]);
  }

  return studio;
}

export class StudioLightingController {
  private readonly scene: THREE.Scene;
  private readonly renderer: WebGPURenderer;
  private readonly uniforms: HydraUniforms;
  private readonly hdriBaseUrl: string;
  private readonly loader = new HDRLoader();

  private readonly backdropMesh: THREE.Mesh;
  private readonly backdropMat: MeshBasicNodeMaterial;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly backLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;

  private envTextureNode: ReturnType<typeof pmremTexture> | null = null;
  private pmrem: PMREMGenerator | null = null;
  private readonly envCache = new Map<string, THREE.RenderTarget>();
  private currentKey: string | null = null;
  private loadSeq = 0;

  constructor(
    scene: THREE.Scene,
    renderer: WebGPURenderer,
    uniforms: HydraUniforms,
    hdriBaseUrl = '',
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.uniforms = uniforms;
    this.hdriBaseUrl = hdriBaseUrl;

    // Full-bleed radial studio backdrop sphere (zero-cost TSL node)
    this.backdropMat = new MeshBasicNodeMaterial({
      side: THREE.BackSide,
      depthWrite: false,
    });
    const radial = screenUV.sub(0.5).length().mul(2.0);
    const blend = smoothstep(0.15, 1.5, radial).mul(
      mix(0.45, 1.0, this.uniforms.backdropGradient),
    );
    this.backdropMat.colorNode = mix(
      this.uniforms.backdropCenter,
      this.uniforms.backdropEdge,
      blend,
    );

    this.backdropMesh = new THREE.Mesh(
      new THREE.SphereGeometry(60, 20, 12),
      this.backdropMat,
    );
    this.backdropMesh.renderOrder = -1;
    this.backdropMesh.frustumCulled = false;
    this.scene.add(this.backdropMesh);

    // Per-material TSL direct lights (light/body vs dark/accent separation — deep studio contrast!)
    const accentMask = clamp(attribute('tint', 'vec3').x, 0.0, 1.0);

    this.keyLight = new THREE.DirectionalLight('#fff4e2', 1.0);
    this.keyLight.position.set(2.0, 9.0, 3.0);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 2.0;
    this.keyLight.shadow.camera.far = 18.0;
    this.keyLight.shadow.camera.left = -1.75;
    this.keyLight.shadow.camera.right = 1.75;
    this.keyLight.shadow.camera.top = 1.75;
    this.keyLight.shadow.camera.bottom = -1.75;
    this.keyLight.shadow.radius = 3.5;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.015;
    (this.keyLight as unknown as { colorNode: unknown }).colorNode = color('#fff4e2').mul(
      mix(this.uniforms.topLight, this.uniforms.accentTopLight, accentMask),
    );
    this.scene.add(this.keyLight);

    this.backLight = new THREE.DirectionalLight('#dfe8ff', 1.0);
    this.backLight.position.set(-6.0, 3.0, -5.0);
    (this.backLight as unknown as { colorNode: unknown }).colorNode = color('#dfe8ff').mul(
      mix(this.uniforms.backLight, this.uniforms.accentBackLight, accentMask),
    );
    this.scene.add(this.backLight);

    this.fillLight = new THREE.DirectionalLight('#f2f5fa', 0.0);
    this.fillLight.position.set(5.5, -2.0, 4.0);
    this.scene.add(this.fillLight);

    this.hemiLight = new THREE.HemisphereLight('#ffffff', '#9aa4b2', 0.0);
    this.scene.add(this.hemiLight);
  }

  syncDirectLights(mode: LightingMode, roomTurnDeg: number, dt?: number): void {
    const u = this.uniforms;
    const isLight = mode === 'light_studio';
    const targetFill = isLight ? u.fillLight.value * 0.72 : 0.0;
    const targetHemi = isLight ? 0.36 : 0.0;
    const targetRot = THREE.MathUtils.degToRad(roomTurnDeg);

    this.keyLight.intensity = 1.0;
    this.backLight.intensity = 1.0;
    this.hemiLight.color.set('#f7f9fc');
    this.hemiLight.groundColor.set('#c4cad2');

    if (dt && dt > 0) {
      const alpha = 1 - Math.exp(-dt * 8.5);
      this.fillLight.intensity += (targetFill - this.fillLight.intensity) * alpha;
      this.hemiLight.intensity += (targetHemi - this.hemiLight.intensity) * alpha;
      this.scene.environmentRotation.y += (targetRot - this.scene.environmentRotation.y) * alpha;
    } else {
      this.fillLight.intensity = targetFill;
      this.hemiLight.intensity = targetHemi;
      this.scene.environmentRotation.y = targetRot;
    }
  }

  setShadowQuality(mapSize: number): void {
    if (this.keyLight.shadow.mapSize.width !== mapSize) {
      this.keyLight.shadow.mapSize.set(mapSize, mapSize);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
  }

  private getPmrem(): PMREMGenerator {
    if (!this.pmrem) {
      this.pmrem = new PMREMGenerator(this.renderer);
    }
    return this.pmrem;
  }

  private buildAndCacheProcedural(mode: LightingMode): THREE.RenderTarget {
    const procKey = `procedural_studio:${mode}`;
    const existing = this.envCache.get(procKey);
    if (existing) return existing;
    const studioScene = buildProceduralStudioScene(mode);
    const target = this.getPmrem().fromScene(studioScene, 0.02);
    studioScene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    this.envCache.set(procKey, target);
    return target;
  }

  private bindEnvTexture(target: THREE.RenderTarget): void {
    if (this.envTextureNode) {
      this.envTextureNode.value = target.texture;
    } else {
      this.envTextureNode = pmremTexture(target.texture);
      const accentMask = clamp(attribute('tint', 'vec3').x, 0.0, 1.0);
      const reflScale = mix(
        this.uniforms.reflections,
        this.uniforms.accentReflections,
        accentMask,
      );
      this.scene.environmentNode = this.envTextureNode.mul(reflScale);
    }
  }

  async setEnvironment(hdri: HdriEnvironment, mode: LightingMode): Promise<void> {
    const key = hdri === 'procedural_studio' ? `procedural_studio:${mode}` : hdri;
    if (this.currentKey === key) return;
    this.currentKey = key;
    const seq = ++this.loadSeq;

    // 0ms cache hit on preset switch
    const cached = this.envCache.get(key);
    if (cached) {
      this.bindEnvTexture(cached);
      return;
    }

    if (hdri === 'procedural_studio') {
      const target = this.buildAndCacheProcedural(mode);
      this.bindEnvTexture(target);
      return;
    }

    // Bind procedural studio synchronously on first frame so scene.environmentNode is
    // already compiled into every material pipeline (zero shader recompilation when HDRI arrives!)
    if (!this.envTextureNode) {
      this.bindEnvTexture(this.buildAndCacheProcedural(mode));
    }

    const relativeUrl = HDRI_ASSET_PATHS[hdri];
    const url = this.hdriBaseUrl ? `${this.hdriBaseUrl.replace(/\/$/, '')}${relativeUrl}` : relativeUrl;
    try {
      const hdrTex = await this.loader.loadAsync(url);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const target = this.getPmrem().fromEquirectangular(hdrTex);
      hdrTex.dispose();
      this.envCache.set(key, target);
      if (seq === this.loadSeq) {
        this.bindEnvTexture(target);
      }
    } catch {
      if (seq === this.loadSeq) {
        this.bindEnvTexture(this.buildAndCacheProcedural(mode));
      }
    }
  }

  dispose(): void {
    this.loadSeq++;
    this.scene.environmentNode = null;
    for (const target of this.envCache.values()) {
      target.dispose();
    }
    this.envCache.clear();
    this.pmrem?.dispose();
    this.pmrem = null;
    this.envTextureNode = null;
    this.backdropMesh.geometry.dispose();
    this.backdropMat.dispose();
    this.scene.remove(this.backdropMesh, this.keyLight, this.backLight, this.fillLight, this.hemiLight);
  }
}
