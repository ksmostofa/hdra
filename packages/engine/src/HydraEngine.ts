import {
  classifyPathUpdate,
  type CreatureGenome,
} from '@hydra/genome';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WebGPURenderer } from 'three/webgpu';
import {
  detectWebGpuSupport,
  getLodProfile,
  predictInitialLod,
  probeCapabilities,
  resolveRequestedBackend,
  type GpuTier,
  type LodProfile,
  type RendererBackendKind,
  type RendererCapabilities,
} from './capabilities.js';
import { StudioLightingController } from './environment/studioLighting.js';
import type {
  BodyMeshBuffers,
  CreatureGeometryBuffers,
  InstanceLayerBuffers,
} from './geometry/procedural.js';
import { GeometryWorkerClient } from './geometry/workerClient.js';
import {
  createBeadMaterial,
  createBodyMaterial,
  createFrillMaterial,
  createHairMaterial,
  createOcelliMaterial,
  createScaleMaterial,
  createTentacleMaterial,
} from './materials/bioOptics.js';
import type { PackedUnitLayer } from './organ/packer.js';
import type { SurfaceNetsMesh } from './organ/sdf.js';
import {
  createOrganBodyMaterial,
  createOrganDomeMaterial,
  createOrganFingerMaterial,
  createOrganFuzzMaterial,
} from './organ/sculptedMaterial.js';
import { createPostPipeline, type HydraPostPipeline } from './post/pipeline.js';
import {
  createHydraUniforms,
  stepUniformsToward,
  syncUniformsFromGenome,
  type HydraUniforms,
} from './uniforms.js';

export type CameraAnglePreset = 'front' | 'three_quarter' | 'macro' | 'top' | 'profile';

export interface HydraEngineOptions {
  canvas: HTMLCanvasElement;
  initialGenome: CreatureGenome;
  preferredBackend?: RendererBackendKind | 'auto';
  hdriBaseUrl?: string;
  onStats?: (stats: HydraEngineStats) => void;
  onError?: (error: Error) => void;
}

export interface HydraEngineStats {
  backend: RendererBackendKind;
  gpuTier: RendererCapabilities['gpuTier'];
  fps: number;
  bodyVertices: number;
  beadCount: number;
  tentacleCount: number;
  scaleCount: number;
  ocelliCount: number;
  frillCount: number;
  buildMs: number;
  rebuilding: boolean;
}

const DEG2RAD = Math.PI / 180;

/**
 * Keeps landscape/desktop framing 100% identical while smoothly adapting vertical FOV on
 * narrow portrait screens (phones) without wide-angle fish-eye distortion.
 */
function computeEffectiveFov(baseFov: number, aspect: number): number {
  if (aspect >= 1.0) return baseFov;
  const clampedAspect = Math.max(aspect, 0.35);
  const halfRad = baseFov * 0.5 * DEG2RAD;
  const adapted = (2 * Math.atan(Math.tan(halfRad) / Math.pow(clampedAspect, 0.38))) / DEG2RAD;
  return Math.min(48, Math.max(baseFov, adapted));
}

/**
 * Computes a gentle distance multiplier for portrait viewports (1.0 on landscape/desktop)
 * so wide horizontal specimens sit centered with generous breathing room on tall phone screens.
 */
function computePortraitDistanceScale(aspect: number): number {
  if (aspect >= 1.0) return 1.0;
  const clampedAspect = Math.max(aspect, 0.35);
  return Math.min(1.9, Math.pow(1.0 / clampedAspect, 0.66));
}

function adaptCameraPosition(
  basePos: readonly [number, number, number],
  baseTarget: readonly [number, number, number],
  aspect: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const scale = computePortraitDistanceScale(aspect);
  const dx = basePos[0] - baseTarget[0];
  const dy = basePos[1] - baseTarget[1];
  const dz = basePos[2] - baseTarget[2];
  return out.set(
    baseTarget[0] + dx * scale,
    baseTarget[1] + dy * scale,
    baseTarget[2] + dz * scale,
  );
}

function handheldNoise(t: number, salt: number): number {
  return (
    Math.sin(t + salt * 1.7) * 0.5 +
    Math.sin(t * 2.3 + salt * 2.9) * 0.3 +
    Math.sin(t * 5.1 + salt * 4.3) * 0.14 +
    Math.sin(t * 11.7 + salt * 6.1) * 0.06
  );
}

function buildInstancedGeometry(
  baseGeo: THREE.BufferGeometry,
  layer: InstanceLayerBuffers,
): THREE.InstancedBufferGeometry {
  const inst = new THREE.InstancedBufferGeometry();
  if (baseGeo.index) inst.setIndex(baseGeo.index.clone());
  inst.setAttribute('position', baseGeo.attributes.position!.clone());
  if (baseGeo.attributes.normal) inst.setAttribute('normal', baseGeo.attributes.normal.clone());
  inst.setAttribute('root', new THREE.InstancedBufferAttribute(layer.root, 4));
  inst.setAttribute('reach', new THREE.InstancedBufferAttribute(layer.reach, 4));
  inst.setAttribute('tint', new THREE.InstancedBufferAttribute(layer.tint, 3));
  inst.setAttribute('fork', new THREE.InstancedBufferAttribute(layer.fork, 4));
  inst.setAttribute('budCentre', new THREE.InstancedBufferAttribute(layer.budCentre, 3));
  inst.setAttribute('budAxis', new THREE.InstancedBufferAttribute(layer.budAxis, 3));
  inst.instanceCount = layer.count;
  baseGeo.dispose();
  return inst;
}

function buildBodyGeometry(body: BodyMeshBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(body.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(body.normal, 3));
  geo.setAttribute('tint', new THREE.BufferAttribute(body.tint, 3));
  geo.setAttribute('budCentre', new THREE.BufferAttribute(body.budCentre, 3));
  geo.setAttribute('budAxis', new THREE.BufferAttribute(body.budAxis, 3));
  if (body.index) {
    geo.setIndex(new THREE.BufferAttribute(body.index, 1));
  }
  return geo;
}

function buildOrganBodyGeometry(body: SurfaceNetsMesh): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(body.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(body.normal, 3));
  geo.setAttribute('zones', new THREE.BufferAttribute(body.zones, 4));
  geo.setAttribute('flow', new THREE.BufferAttribute(body.flow, 3));
  geo.setAttribute('cavityAO', new THREE.BufferAttribute(body.cavityAO, 1));
  geo.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(body.vertexCount * 3), 3));
  geo.setIndex(new THREE.BufferAttribute(body.index, 1));
  return geo;
}

function buildOrganInstancedGeometry(
  baseGeo: THREE.BufferGeometry,
  layer: PackedUnitLayer,
  accentChannel: number,
): THREE.InstancedBufferGeometry {
  const inst = new THREE.InstancedBufferGeometry();
  if (baseGeo.index) inst.setIndex(baseGeo.index.clone());
  inst.setAttribute('position', baseGeo.attributes.position!.clone());
  if (baseGeo.attributes.normal) inst.setAttribute('normal', baseGeo.attributes.normal.clone());
  inst.setAttribute('posRad', new THREE.InstancedBufferAttribute(layer.posRad, 4));
  inst.setAttribute('normalAo', new THREE.InstancedBufferAttribute(layer.normalAo, 4));
  inst.setAttribute('flowMix', new THREE.InstancedBufferAttribute(layer.flowMix, 4));
  inst.setAttribute('bentSeed', new THREE.InstancedBufferAttribute(layer.bentSeed, 4));
  const tintArr = new Float32Array(layer.count * 3);
  if (accentChannel > 0) {
    for (let i = 0; i < layer.count; i++) tintArr[i * 3] = accentChannel;
  }
  inst.setAttribute('tint', new THREE.InstancedBufferAttribute(tintArr, 3));
  inst.instanceCount = layer.count;
  baseGeo.dispose();
  return inst;
}

function createCylTemplate(radialSegs: number, heightSegs: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(1, 1, 1, radialSegs, heightSegs, true);
  geo.translate(0, 0.5, 0);
  return geo;
}

function createSheetTemplate(wSegs: number, hSegs: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1, 1, wSegs, hSegs);
  geo.translate(0, 0.5, 0);
  return geo;
}

/** 2-triangle (4-vertex) unit quad [-1, 1] for analytical ray-sphere micro-bead impostors. */
function createBillboardQuadTemplate(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/** Camera-facing curved ribbon strip (position.x in [-1, 1], position.y in [0, 1]) for cilia/hairs. */
function createRibbonTemplate(heightSegs = 2): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= heightSegs; i++) {
    const t = i / heightSegs;
    positions.push(-1, t, 0, 1, t, 0);
  }
  for (let i = 0; i < heightSegs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Multi-strand fanned bumblebee hair tuft template (N curved ribbon strands per packed velvet dome).
 * Encodes side offset in position.x [-1, +1], strand parameter t in position.y [0..1],
 * and per-strand unit splay aim direction in normal (x, y=outward, z).
 */
function createFuzzTuftTemplate(strandCount = 5): THREE.BufferGeometry {
  const segs = 3;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const goldenAngle = 2.39996323;

  for (let s = 0; s < strandCount; s++) {
    const baseVert = positions.length / 3;
    const az = s * goldenAngle;
    const tilt = s === 0 ? 0.14 : 0.34 + (s / strandCount) * 0.42;
    const dx = Math.cos(az) * Math.sin(tilt);
    const dy = Math.cos(tilt);
    const dz = Math.sin(az) * Math.sin(tilt);

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      for (const side of [-1, 1]) {
        positions.push(side, t, 0);
        normals.push(dx, dy, dz);
      }
    }
    for (let i = 0; i < segs; i++) {
      const a = baseVert + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

export class HydraEngine {
  readonly capabilities: RendererCapabilities;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGPURenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly uniforms: HydraUniforms;
  private readonly lighting: StudioLightingController;
  private post: HydraPostPipeline;
  private readonly workerClient: GeometryWorkerClient;
  private readonly creatureGroup: THREE.Group;
  private readonly onStats?: (stats: HydraEngineStats) => void;
  private readonly onError?: (error: Error) => void;

  // Shared materials (compiled once, mutated at 0ms via GPU uniforms!)
  private readonly bodyMat: THREE.Material;
  private readonly beadMat: THREE.Material;
  private readonly hairMat: THREE.Material;
  private readonly tentacleMat: THREE.Material;
  private readonly tentacleOpaqueMat: THREE.Material;
  private readonly scaleMat: THREE.Material;
  private readonly ocelliMat: THREE.Material;
  private readonly frillMat: THREE.Material;
  private readonly organBodyMat: THREE.Material;
  private readonly organDomeMat: THREE.Material;
  private readonly organFingerMat: THREE.Material;
  private readonly organFuzzMat: THREE.Material;
  private readonly allowBackdrop: boolean;
  private baseFov: number;
  private userOrbited = false;

  // Active meshes
  private bodyMesh: THREE.Mesh | null = null;
  private beadMesh: THREE.Mesh | null = null;
  private hairMesh: THREE.Mesh | null = null;
  private tentacleMesh: THREE.Mesh | null = null;
  private scaleMesh: THREE.Mesh | null = null;
  private ocelliMesh: THREE.Mesh | null = null;
  private frillMesh: THREE.Mesh | null = null;
  private organBodyMesh: THREE.Mesh | null = null;
  private organDomeMesh: THREE.Mesh | null = null;
  private organFingerMesh: THREE.Mesh | null = null;
  private organFuzzMesh: THREE.Mesh | null = null;

  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;
  private isFirstMount = true;

  private genome: CreatureGenome;
  private rafId: number | null = null;
  private disposed = false;
  private lastFrameTs = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private isRebuilding = false;
  private activeBuildPromise: Promise<void> = Promise.resolve();
  private lastBuiltSignature = '';
  private lastStats: CreatureGeometryBuffers['stats'] = {
    bodyVertices: 0,
    beadCount: 0,
    tentacleCount: 0,
    scaleCount: 0,
    ocelliCount: 0,
    frillCount: 0,
    buildMs: 0,
  };

  // Koi-inspired 3D autonomous living-motion & hydrodynamic wake state
  private simTime = 0;
  private wallClock = 0;
  private headingYaw = 0;
  private headingPitch = 0;
  private yawVel = 0;
  private pitchVel = 0;
  private bankRoll = 0;
  private swimSpeed = 0.08;
  private swimDrive = 0.45;
  private burstPhase = 0;
  private goalPos = new THREE.Vector3(0.22, 0.06, -0.14);
  private goalUntil = 4.2;
  private motionSeed = 0.37;
  private creaturePos = new THREE.Vector3();
  private wakePos = new THREE.Vector3();
  private wakeQuat = new THREE.Quaternion();
  private bodyQuat = new THREE.Quaternion();
  private bodyEuler = new THREE.Euler();
  private unitScale = new THREE.Vector3(1, 1, 1);

  // Handheld micro-drift state
  private handheldTime = 0;
  private savedCamPos = new THREE.Vector3();
  private savedCamQuat = new THREE.Quaternion();
  private handheldOffset = new THREE.Vector3();

  private resizeObserver: ResizeObserver | null = null;

  private constructor(
    canvas: HTMLCanvasElement,
    renderer: WebGPURenderer,
    capabilities: RendererCapabilities,
    initialGenome: CreatureGenome,
    hdriBaseUrl: string,
    workerClient: GeometryWorkerClient,
    onStats?: (stats: HydraEngineStats) => void,
    onError?: (error: Error) => void,
  ) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.capabilities = capabilities;
    this.genome = initialGenome;
    this.onStats = onStats;
    this.onError = onError;

    this.scene = new THREE.Scene();
    const width = Math.max(1, canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight);
    const aspect = width / height;
    this.baseFov = initialGenome.camera.fov;

    this.camera = new THREE.PerspectiveCamera(
      computeEffectiveFov(this.baseFov, aspect),
      aspect,
      0.08,
      120,
    );
    adaptCameraPosition(
      initialGenome.camera.position,
      initialGenome.camera.target,
      aspect,
      this.camera.position,
    );

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 1.35;
    this.controls.maxDistance = 16;
    this.controls.target.set(...initialGenome.camera.target);
    this.controls.update();

    this.uniforms = createHydraUniforms(initialGenome, capabilities.lod.radiusCompensation);
    this.lighting = new StudioLightingController(this.scene, renderer, this.uniforms, hdriBaseUrl);
    this.lighting.setShadowQuality(1024);
    this.lighting.syncDirectLights(initialGenome.lightingMode, initialGenome.lighting.roomTurn);
    void this.lighting.setEnvironment(initialGenome.lighting.hdri, initialGenome.lightingMode);

    this.creatureGroup = new THREE.Group();
    this.scene.add(this.creatureGroup);

    this.controls.addEventListener('start', () => {
      this.userOrbited = true;
      this.camGoalPos = null;
      this.camGoalTarget = null;
    });

    // Enable frosted gelatinous backdrop refraction whenever supported (full cinema quality on hardware GPUs & ultra mode)
    this.allowBackdrop =
      capabilities.lod.tier === 'high' ||
      capabilities.lod.tier === 'medium' ||
      (!capabilities.isSoftwareRenderer &&
        (capabilities.backend === 'webgpu' || capabilities.halfFloatColorBuffer));
    this.bodyMat = createBodyMaterial(this.uniforms);
    this.beadMat = createBeadMaterial(this.uniforms);
    this.hairMat = createHairMaterial(this.uniforms);
    this.tentacleMat = createTentacleMaterial(this.uniforms, this.allowBackdrop);
    this.tentacleOpaqueMat = this.allowBackdrop
      ? createTentacleMaterial(this.uniforms, false)
      : this.tentacleMat;
    this.scaleMat = createScaleMaterial(this.uniforms);
    this.ocelliMat = createOcelliMaterial(this.uniforms);
    this.frillMat = createFrillMaterial(this.uniforms);
    this.organBodyMat = createOrganBodyMaterial(this.uniforms);
    this.organDomeMat = createOrganDomeMaterial(this.uniforms);
    this.organFingerMat = createOrganFingerMaterial(this.uniforms);
    this.organFuzzMat = createOrganFuzzMaterial(this.uniforms);

    this.post = createPostPipeline(
      renderer,
      this.scene,
      this.camera,
      this.uniforms,
      capabilities.lod,
    );

    this.workerClient = workerClient;
    this.bindEvents();
    this.resize(width, height);
  }

  static async create(options: HydraEngineOptions): Promise<HydraEngine> {
    // Overlap procedural geometry generation in Web Worker with WebGPU/WebGL2 initialization
    const workerClient = new GeometryWorkerClient();
    const predictedLod: LodProfile = predictInitialLod();
    const prefetchedBuild = workerClient.build(options.initialGenome, predictedLod);

    const requested = resolveRequestedBackend(options.preferredBackend);
    const hasWebGpu = requested === 'webgl2' ? false : await detectWebGpuSupport();
    const forceWebGL = requested === 'webgl2' || !hasWebGpu;

    let renderer = new WebGPURenderer({
      canvas: options.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      forceWebGL,
    });

    let activeBackend: RendererBackendKind = forceWebGL ? 'webgl2' : 'webgpu';
    try {
      await renderer.init();
    } catch {
      // Seamless automatic fallback to WebGL2 if WebGPU adapter/device init fails
      renderer.dispose();
      renderer = new WebGPURenderer({
        canvas: options.canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
        forceWebGL: true,
      });
      await renderer.init();
      activeBackend = 'webgl2';
    }

    const capabilities = probeCapabilities(activeBackend);
    renderer.setPixelRatio(capabilities.devicePixelRatio);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    const engine = new HydraEngine(
      options.canvas,
      renderer,
      capabilities,
      options.initialGenome,
      options.hdriBaseUrl ?? '',
      workerClient,
      options.onStats,
      options.onError,
    );

    if (predictedLod.tier === capabilities.lod.tier) {
      const buffers = await prefetchedBuild;
      if (buffers && !engine.disposed) {
        engine.lastBuiltSignature = engine.geometrySignature(options.initialGenome);
        engine.mountGeometryBuffers(buffers);
        engine.lastStats = buffers.stats;
        engine.emitStats();
      } else {
        await engine.rebuildGeometryImmediate(options.initialGenome);
      }
    } else {
      await engine.rebuildGeometryImmediate(options.initialGenome);
    }
    engine.start();
    return engine;
  }

  applyGenome(
    nextGenome: CreatureGenome,
    changedPaths?: readonly string[],
    options?: { immediate?: boolean },
  ): void {
    const prev = this.genome;
    this.genome = nextGenome;

    // Live interactive edits glide smoothly via 60fps GPU spring; immediate sync used for still captures
    if (options?.immediate) {
      syncUniformsFromGenome(this.uniforms, nextGenome);
      this.uniforms.morphProgress.value = 1.0;
      this.lighting.syncDirectLights(nextGenome.lightingMode, nextGenome.lighting.roomTurn);
    }

    // Environment map swap only when HDRI or lightingMode changed
    if (
      prev.lighting.hdri !== nextGenome.lighting.hdri ||
      prev.lightingMode !== nextGenome.lightingMode
    ) {
      void this.lighting.setEnvironment(nextGenome.lighting.hdri, nextGenome.lightingMode);
    }

    // Smoothly glide camera framing when switching to a preset with a different macro distance
    if (prev.presetId !== nextGenome.presetId && nextGenome.presetId !== null) {
      this.userOrbited = false;
      const adaptedPos = adaptCameraPosition(
        nextGenome.camera.position,
        nextGenome.camera.target,
        this.camera.aspect,
      );
      if (options?.immediate) {
        this.camera.position.copy(adaptedPos);
        this.controls.target.set(...nextGenome.camera.target);
        this.controls.update();
        this.camGoalPos = null;
        this.camGoalTarget = null;
      } else {
        this.camGoalPos = adaptedPos;
        this.camGoalTarget = new THREE.Vector3(...nextGenome.camera.target);
      }
    }

    if (prev.camera.fov !== nextGenome.camera.fov) {
      this.baseFov = nextGenome.camera.fov;
      this.camera.fov = computeEffectiveFov(this.baseFov, this.camera.aspect);
      this.camera.updateProjectionMatrix();
    }

    this.syncTentacleBackdropMaterial();

    const needsRebuild =
      !changedPaths ||
      changedPaths.some((p) => classifyPathUpdate(p) === 'geometry');

    if (needsRebuild) {
      this.scheduleGeometryRebuild(nextGenome);
    }
  }

  setCameraPreset(preset: CameraAnglePreset): void {
    const presets: Record<CameraAnglePreset, [number, number, number]> = {
      front: [0, 0.25, 4.35],
      three_quarter: [2.45, 1.15, 3.75],
      macro: [1.35, 0.55, 2.05],
      top: [0.1, 4.4, 0.9],
      profile: [4.35, 0.25, 0.15],
    };
    const [x, y, z] = presets[preset];
    this.setCameraPose([x, y, z], [0, 0, 0]);
  }

  setCameraPose(
    pos: [number, number, number],
    target: [number, number, number] = [0, 0, 0],
    fov?: number,
  ): void {
    this.userOrbited = true;
    this.camGoalPos = null;
    this.camGoalTarget = null;
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.controls.target.set(target[0], target[1], target[2]);
    if (fov !== undefined && fov !== this.baseFov) {
      this.baseFov = fov;
      this.camera.fov = computeEffectiveFov(this.baseFov, this.camera.aspect);
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
  }

  /** Pause or resume the live rAF loop for deterministic fixed-timestep frame capture. */
  setManualRenderMode(enabled: boolean): void {
    if (enabled) {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    } else if (this.rafId === null && !this.disposed) {
      this.start();
    }
  }

  /** Step simulation and render a single deterministic frame at exact `dt` seconds. */
  stepAndRenderFrame(dt: number): void {
    this.renderSingleFrame(dt);
  }

  getGenome(): CreatureGenome {
    return this.genome;
  }

  /** Live-switch render quality tier ('high' = Ultra, 'medium' = Balanced, 'mobile' = Fast) without reload. */
  setQualityTier(tier: GpuTier): void {
    if (this.disposed || this.capabilities.gpuTier === tier) return;
    const nextLod = getLodProfile(tier);
    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const nextDpr = Math.min(rawDpr, nextLod.maxDpr);

    this.capabilities.gpuTier = tier;
    this.capabilities.lod = nextLod;
    this.capabilities.devicePixelRatio = nextDpr;
    this.uniforms.radiusCompensation.value = nextLod.radiusCompensation;

    this.renderer.setPixelRatio(nextDpr);
    const width = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const height = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(width, height, false);

    this.post.dispose();
    this.post = createPostPipeline(
      this.renderer,
      this.scene,
      this.camera,
      this.uniforms,
      nextLod,
    );

    this.emitStats();
    void this.rebuildGeometryImmediate(this.genome);
  }

  async captureFrame(options?: {
    format?: 'png' | 'webp';
    angle?: CameraAnglePreset;
  }): Promise<{ mimeType: 'image/png' | 'image/webp'; dataUrl: string; width: number; height: number }> {
    const prevPos = this.camera.position.clone();
    const prevTarget = this.controls.target.clone();
    if (options?.angle) {
      this.setCameraPreset(options.angle);
    }
    // Snap any in-flight spring morph cleanly before still frame export
    syncUniformsFromGenome(this.uniforms, this.genome);
    this.uniforms.morphProgress.value = 1.0;
    this.lighting.syncDirectLights(this.genome.lightingMode, this.genome.lighting.roomTurn);
    if (this.camGoalPos && this.camGoalTarget) {
      this.camera.position.copy(this.camGoalPos);
      this.controls.target.copy(this.camGoalTarget);
      this.controls.update();
      this.camGoalPos = null;
      this.camGoalTarget = null;
    }
    this.controls.update();
    this.post.updateFocus(this.camera.position.distanceTo(this.controls.target));
    // Render twice synchronously so shadow maps, GTAO, and DoF reflect exact snapped uniforms
    this.post.render();
    this.post.render();
    const mimeType = options?.format === 'webp' ? 'image/webp' : 'image/png';
    const dataUrl = this.canvas.toDataURL(mimeType, 0.94);

    if (options?.angle) {
      this.camera.position.copy(prevPos);
      this.controls.target.copy(prevTarget);
      this.controls.update();
    }
    return {
      mimeType,
      dataUrl,
      width: this.canvas.width,
      height: this.canvas.height,
    };
  }

  /** Restart the staggered organic grow-in (used when the site intro hands off to the specimen). */
  playIntroUnfurl(): void {
    this.uniforms.morphProgress.value = 0.0;
  }

  async waitForIdle(): Promise<void> {
    // Loop until both any debounced timer and the newest in-flight worker build have completed
    while (this.rebuildTimer || this.isRebuilding) {
      if (this.rebuildTimer) {
        clearTimeout(this.rebuildTimer);
        this.rebuildTimer = null;
        await this.rebuildGeometryImmediate(this.genome);
      } else {
        await this.activeBuildPromise;
      }
    }
  }

  private geometrySignature(genome: CreatureGenome): string {
    return JSON.stringify({
      seed: genome.seed,
      archetype: genome.archetype,
      surfaceModules: genome.surfaceModules,
      complexity: genome.macro.complexity,
      appendageDensity: genome.macro.appendageDensity,
      anatomy: genome.anatomy,
      appendages: {
        tentacleCount: genome.appendages.tentacleCount,
        forked: genome.appendages.forked,
        forkedAgain: genome.appendages.forkedAgain,
        lengthMin: genome.appendages.lengthMin,
        lengthMax: genome.appendages.lengthMax,
        lengthFrequency: genome.appendages.lengthFrequency,
        bald: genome.appendages.bald,
        baldPatches: genome.appendages.baldPatches,
        seamFringe: genome.appendages.seamFringe,
        thickness: genome.appendages.thickness,
        beadSpacing: genome.appendages.beadSpacing,
        beadScatter: genome.appendages.beadScatter,
        scaleCount: genome.appendages.scaleCount,
        scaleOverlap: genome.appendages.scaleOverlap,
        ocelliCount: genome.appendages.ocelliCount,
      },
    });
  }

  private scheduleGeometryRebuild(genome: CreatureGenome): void {
    const sig = this.geometrySignature(genome);
    if (sig === this.lastBuiltSignature && !this.isRebuilding) return;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.isRebuilding = true;
    this.emitStats();
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      void this.rebuildGeometryImmediate(genome);
    }, 40);
  }

  private rebuildGeometryImmediate(genome: CreatureGenome): Promise<void> {
    const sig = this.geometrySignature(genome);
    this.lastBuiltSignature = sig;
    this.isRebuilding = true;
    this.emitStats();
    let run!: Promise<void>;
    run = (async () => {
      try {
        const buffers = await this.workerClient.build(genome, this.capabilities.lod);
        if (!buffers || this.disposed) return;
        this.mountGeometryBuffers(buffers);
        this.lastStats = buffers.stats;
      } finally {
        if (this.activeBuildPromise === run) {
          this.isRebuilding = false;
          this.emitStats();
        }
      }
    })();
    this.activeBuildPromise = run;
    return run;
  }

  private syncTentacleBackdropMaterial(): void {
    if (!this.tentacleMesh || !this.allowBackdrop) return;
    const needsBackdrop = this.genome.optics.seeThrough > 0.02;
    const desiredMat = needsBackdrop ? this.tentacleMat : this.tentacleOpaqueMat;
    if (this.tentacleMesh.material !== desiredMat) {
      this.tentacleMesh.material = desiredMat;
    }
  }

  private mountGeometryBuffers(buffers: CreatureGeometryBuffers): void {
    const swapMesh = (
      current: THREE.Mesh | null,
      geo: THREE.BufferGeometry | null,
      mat: THREE.Material,
      castShadow = false,
      receiveShadow = castShadow,
    ): THREE.Mesh | null => {
      if (current) {
        this.creatureGroup.remove(current);
        current.geometry.dispose();
      }
      if (!geo) return null;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      this.creatureGroup.add(mesh);
      return mesh;
    };

    const { lod } = this.capabilities;

    if (!this.isFirstMount) {
      this.uniforms.morphProgress.value = 0.08;
    }
    this.isFirstMount = false;

    if (buffers.organ) {
      this.bodyMesh = swapMesh(this.bodyMesh, null, this.bodyMat);
      this.beadMesh = swapMesh(this.beadMesh, null, this.beadMat);
      this.hairMesh = swapMesh(this.hairMesh, null, this.hairMat);
      this.tentacleMesh = swapMesh(this.tentacleMesh, null, this.tentacleMat);
      this.scaleMesh = swapMesh(this.scaleMesh, null, this.scaleMat);
      this.ocelliMesh = swapMesh(this.ocelliMesh, null, this.ocelliMat);
      this.frillMesh = swapMesh(this.frillMesh, null, this.frillMat);

      this.organBodyMesh = swapMesh(
        this.organBodyMesh,
        buildOrganBodyGeometry(buffers.organ.body),
        this.organBodyMat,
        true,
        true,
      );
      // Packed velvet domes sit tightly embedded on organBodyMesh (which casts the full silhouette shadow)
      // and carry exact baked contact AO + GTAO — skipping dome shadow casting cuts 300k shadow tris/frame
      // while keeping full macroscopic shadow receiving!
      this.organDomeMesh = swapMesh(
        this.organDomeMesh,
        buffers.organ.domes.count > 0
          ? buildOrganInstancedGeometry(createCylTemplate(10, 6), buffers.organ.domes, 0.0)
          : null,
        this.organDomeMat,
        false,
        true,
      );
      this.organFingerMesh = swapMesh(
        this.organFingerMesh,
        buffers.organ.fingers.count > 0
          ? buildOrganInstancedGeometry(createCylTemplate(12, 14), buffers.organ.fingers, 1.0)
          : null,
        this.organFingerMat,
        true,
        true,
      );
      this.organFuzzMesh = swapMesh(
        this.organFuzzMesh,
        buffers.organ.domes.count > 0
          ? buildOrganInstancedGeometry(createFuzzTuftTemplate(5), buffers.organ.domes, 0.0)
          : null,
        this.organFuzzMat,
        false,
        false,
      );
      return;
    }

    this.organBodyMesh = swapMesh(this.organBodyMesh, null, this.organBodyMat);
    this.organDomeMesh = swapMesh(this.organDomeMesh, null, this.organDomeMat);
    this.organFingerMesh = swapMesh(this.organFingerMesh, null, this.organFingerMat);
    this.organFuzzMesh = swapMesh(this.organFuzzMesh, null, this.organFuzzMat);

    const enableShadows = this.genome.presetId !== 'abyssal-organism';

    this.bodyMesh = swapMesh(
      this.bodyMesh,
      buildBodyGeometry(buffers.body),
      this.bodyMat,
      enableShadows,
      enableShadows,
    );

    // Analytical ray-sphere impostor quads (2 tris/bead vs 48 tris/bead): mathematically smooth spheres.
    // Beads sit flush on bodyMesh (which casts the full silhouette shadow) and carry exact analytical
    // bedAO + tuftAO — skipping bead shadow casting saves up to 2.8M shadow tris/frame while keeping full shadow receiving!
    this.beadMesh = swapMesh(
      this.beadMesh,
      buffers.beads.count > 0
        ? buildInstancedGeometry(createBillboardQuadTemplate(), buffers.beads)
        : null,
      this.beadMat,
      false,
      enableShadows,
    );

    // Camera-facing curved ribbons (4 tris/hair vs 24 tris/hair)
    this.hairMesh = swapMesh(
      this.hairMesh,
      buffers.beads.count > 0 && this.genome.appendages.hairLength > 0.01
        ? buildInstancedGeometry(createRibbonTemplate(2), buffers.beads)
        : null,
      this.hairMat,
      false,
      false,
    );

    const activeTentacleMat =
      this.allowBackdrop && this.genome.optics.seeThrough > 0.02
        ? this.tentacleMat
        : this.tentacleOpaqueMat;
    this.tentacleMesh = swapMesh(
      this.tentacleMesh,
      buffers.tentacles.count > 0
        ? buildInstancedGeometry(
            createCylTemplate(lod.tentacleSegments[0], lod.tentacleSegments[1]),
            buffers.tentacles,
          )
        : null,
      activeTentacleMat,
      false,
      false,
    );

    this.scaleMesh = swapMesh(
      this.scaleMesh,
      buffers.scales.count > 0
        ? buildInstancedGeometry(createSheetTemplate(10, 12), buffers.scales)
        : null,
      this.scaleMat,
      enableShadows,
      enableShadows,
    );

    this.ocelliMesh = swapMesh(
      this.ocelliMesh,
      buffers.ocelli.count > 0
        ? buildInstancedGeometry(createCylTemplate(32, 20), buffers.ocelli)
        : null,
      this.ocelliMat,
      enableShadows,
      enableShadows,
    );

    this.frillMesh = swapMesh(
      this.frillMesh,
      buffers.frills.count > 0
        ? buildInstancedGeometry(createSheetTemplate(10, 5), buffers.frills)
        : null,
      this.frillMat,
      enableShadows,
      enableShadows,
    );
  }

  private bindEvents(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          if (width > 0 && height > 0) this.resize(width, height);
        }
      });
      this.resizeObserver.observe(this.canvas);
    }

    this.cleanupListeners = () => {
      this.resizeObserver?.disconnect();
    };
  }

  private cleanupListeners: () => void = () => {};

  resize(width: number, height: number): void {
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    this.camera.fov = computeEffectiveFov(this.baseFov, aspect);
    if (!this.userOrbited) {
      adaptCameraPosition(
        this.genome.camera.position,
        this.genome.camera.target,
        aspect,
        this.camera.position,
      );
      this.controls.update();
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private start(): void {
    this.lastFrameTs = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      const dt = Math.min((now - this.lastFrameTs) / 1000, 1 / 20);
      this.lastFrameTs = now;

      this.fpsAccum += dt;
      this.fpsFrames++;
      if (this.fpsAccum >= 0.5) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsAccum = 0;
        this.fpsFrames = 0;
        this.emitStats();
      }

      try {
        this.renderSingleFrame(dt);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        console.error('[HydraEngine] render error:', error);
        this.onError?.(error);
        this.disposed = true;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /**
   * Advance the living-motion simulation by `dt` seconds with species-specific marine biomechanics:
   * - `nudibranch_ribbon`: Rajiform Spanish-dancer gliding S-arcs with turn banking & burst-glide strokes
   * - `segmented_colony`: Octopus/siphonophore pulsed jet-propulsion surge + weightless skirt-flare hover
   * - `velvet_saddle_disc`: Buoyant vertical cloth-bell pumping lift + gentle tilting drift
   * - `coral_velvet_cup`: Grounded benthic kinetic anemone poise (stately breathing tilt, zero darting)
   * - `branching_coral`: Serene deep-ocean tidal current sway & weightless suspended drift
   * - `budding_colony`: Alien zero-gravity abyssal buoyancy with unhurried curiosity attitude pauses
   */
  private stepMotion(dt: number): void {
    this.wallClock += dt;
    const w = this.wallClock;
    const m = this.genome.motion;
    const arch = this.genome.archetype;
    const e = 0.32 + this.genome.macro.motionEnergy * 1.15;
    const tumble = Math.max(0.2, (m.tumble ?? 0.5) * 1.45);
    const seedOff = (this.genome.seed % 29) * 0.37;

    const nextRand = (salt: number) => {
      this.motionSeed = (this.motionSeed * 1664525 + 1013904223 + Math.floor(salt * 97)) >>> 0;
      return (this.motionSeed & 0xffffff) / 0x1000000;
    };
    const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

    if (arch === 'nudibranch_ribbon') {
      // 1. Spanish-dancer nudibranch: graceful curved underwater S-arcs, rajiform burst-glide & banking
      const dxG = this.goalPos.x - this.creaturePos.x;
      const dyG = this.goalPos.y - this.creaturePos.y;
      const dzG = this.goalPos.z - this.creaturePos.z;
      const distG = Math.hypot(dxG, dyG, dzG);
      if (w > this.goalUntil || distG < 0.14) {
        const az = nextRand(w + seedOff) * Math.PI * 2;
        const rXZ = 0.16 + nextRand(w + 1) * 0.2;
        this.goalPos.set(Math.cos(az) * rXZ, (nextRand(w + 2) - 0.5) * 0.22, Math.sin(az) * rXZ);
        this.goalUntil = w + 5.0 + nextRand(w + 3) * 4.0;
      }
      const invD = 1 / Math.max(distG, 0.001);
      let sx = dxG * invD;
      let sy = dyG * invD;
      let sz = dzG * invD;
      const wander = 0.2 * Math.sin(0.45 * w + seedOff) + 0.06 * Math.sin(1.15 * w);
      const cw = Math.cos(wander);
      const sw = Math.sin(wander);
      const rx = sx * cw - sz * sw;
      sz = sx * sw + sz * cw;
      sx = rx;
      const rC = Math.hypot(this.creaturePos.x, this.creaturePos.z);
      if (rC > 0.26) {
        const push = ((rC - 0.26) / 0.16) * 2.4;
        sx -= (this.creaturePos.x / rC) * push;
        sz -= (this.creaturePos.z / rC) * push;
      }
      const targetYaw = Math.atan2(sx, sz);
      const targetPitch = Math.max(-0.3, Math.min(0.3, Math.atan2(-sy, Math.max(0.001, Math.hypot(sx, sz))) * 0.5));
      const yawErr = wrapAngle(targetYaw - this.headingYaw);
      const pitchErr = wrapAngle(targetPitch - this.headingPitch);
      const maxYaw = (0.44 + Math.abs(m.turn) * 0.55) * e;
      const steerK = 1 - Math.exp(-dt * 3.4);
      this.yawVel += (Math.max(-maxYaw, Math.min(maxYaw, yawErr * 1.1)) - this.yawVel) * steerK;
      this.headingYaw = wrapAngle(this.headingYaw + this.yawVel * dt);
      this.pitchVel += (Math.max(-0.3 * e, Math.min(0.3 * e, pitchErr)) - this.pitchVel) * steerK;
      this.headingPitch += this.pitchVel * dt;

      this.burstPhase += dt * (0.78 + Math.abs(this.yawVel) * 0.7) * e;
      const stroke = Math.pow(Math.max(0, Math.sin(this.burstPhase * 2.0)), 2.0);
      const targetDrive = 0.34 + stroke * 0.52 + Math.min(0.3, Math.abs(this.yawVel));
      this.swimDrive += (targetDrive - this.swimDrive) * (1 - Math.exp(-dt * 3.8));
      const spdGoal = 0.072 * e * (0.55 + this.swimDrive * 1.25);
      this.swimSpeed += (spdGoal - this.swimSpeed) * (1 - Math.exp(-dt * (stroke > 0.3 ? 3.5 : 1.3)));

      const cp = Math.cos(this.headingPitch);
      this.creaturePos.x = Math.max(-0.38, Math.min(0.38, this.creaturePos.x + Math.sin(this.headingYaw) * cp * this.swimSpeed * dt));
      this.creaturePos.y = Math.max(-0.22, Math.min(0.22, this.creaturePos.y + (-Math.sin(this.headingPitch) * this.swimSpeed + 0.014 * Math.sin(w * 0.9)) * dt));
      this.creaturePos.z = Math.max(-0.38, Math.min(0.38, this.creaturePos.z + Math.cos(this.headingYaw) * cp * this.swimSpeed * dt));

      const targetBank = Math.max(-0.38, Math.min(0.38, -this.yawVel * 0.65 * tumble));
      this.bankRoll += (targetBank - this.bankRoll) * (1 - Math.exp(-dt * 3.0));
      this.simTime += dt * (0.72 + 0.58 * this.swimDrive);
      this.bodyEuler.set(this.headingPitch, this.headingYaw, this.bankRoll, 'YXZ');
    } else if (arch === 'segmented_colony') {
      // 2. Metameric Octopus / Siphonophore: rhythmic jet-pulse thrust followed by weightless skirt-flare glide
      this.burstPhase += dt * 0.68 * e;
      const pulse = Math.pow(Math.max(0, Math.sin(this.burstPhase * Math.PI)), 3.2); // crisp thrust, long calm coast
      this.swimDrive += (0.24 + pulse * 0.76 - this.swimDrive) * (1 - Math.exp(-dt * 4.5));
      const yawDrift = -0.14 * e * (0.55 + 0.65 * Math.sin(w * 0.28 + seedOff));
      this.yawVel += (yawDrift - this.yawVel) * (1 - Math.exp(-dt * 2.2));
      this.headingYaw = wrapAngle(this.headingYaw + this.yawVel * dt);

      // Gentle upward-forward buoyant surge on every skirt contraction, slow weightless sink during recovery
      const targetY = 0.095 * Math.sin(this.burstPhase * Math.PI - 0.55) * e;
      const targetX = 0.14 * Math.sin(w * 0.24 + seedOff) * e;
      const targetZ = 0.1 * Math.cos(w * 0.19 + seedOff) * e;
      const posK = 1 - Math.exp(-dt * 2.4);
      this.creaturePos.x += (targetX - this.creaturePos.x) * posK;
      this.creaturePos.y += (targetY - this.creaturePos.y) * posK;
      this.creaturePos.z += (targetZ - this.creaturePos.z) * posK;

      this.headingPitch = (0.12 * pulse + 0.06 * Math.sin(w * 0.42)) * e;
      this.bankRoll = (0.09 * Math.sin(w * 0.34 + 1.1) - this.yawVel * 0.35) * e;
      this.simTime += dt * (0.7 + 0.65 * this.swimDrive);
      this.bodyEuler.set(this.headingPitch, this.headingYaw, this.bankRoll, 'YXZ');
    } else if (arch === 'velvet_saddle_disc') {
      // 3. Velvet Saddle Disc: vertical cloth-bell pumping lift synchronized with center-driven cloth wave
      this.simTime += dt;
      const bellPhase = this.simTime * 1.65;
      // Rises buoyantly right after the center pulls down / rim sweeps water downward
      const liftY = 0.12 * Math.sin(bellPhase - 0.85) * e;
      const driftX = 0.12 * Math.sin(w * 0.27 + seedOff) * e;
      const driftZ = 0.1 * Math.cos(w * 0.22 + seedOff) * e;
      const posK = 1 - Math.exp(-dt * 2.8);
      this.creaturePos.x += (driftX - this.creaturePos.x) * posK;
      this.creaturePos.y += (liftY - this.creaturePos.y) * posK;
      this.creaturePos.z += (driftZ - this.creaturePos.z) * posK;

      this.headingYaw = wrapAngle(this.headingYaw - (0.08 + Math.abs(m.turn) * 0.35) * e * dt);
      this.headingPitch = (0.14 * Math.sin(w * 0.38) + 0.05 * Math.cos(bellPhase)) * e * tumble;
      this.bankRoll = 0.16 * Math.sin(w * 0.31 + 1.6) * e * tumble;
      this.bodyEuler.set(this.headingPitch, this.headingYaw, this.bankRoll, 'YXZ');
    } else if (arch === 'coral_velvet_cup') {
      // 4. Coral Velvet Cup: grounded benthic kinetic anemone poise (stately breathing tilt, zero darting)
      this.simTime += dt;
      const breatheY = 0.028 * Math.sin(w * 0.58 + seedOff) * e;
      const posK = 1 - Math.exp(-dt * 3.0);
      this.creaturePos.x += (0 - this.creaturePos.x) * posK;
      this.creaturePos.y += (breatheY - this.creaturePos.y) * posK;
      this.creaturePos.z += (0 - this.creaturePos.z) * posK;

      this.headingYaw = wrapAngle(this.headingYaw - 0.075 * e * dt);
      this.headingPitch = 0.075 * Math.sin(w * 0.34 + seedOff) * e;
      this.bankRoll = 0.065 * Math.cos(w * 0.29 + 0.9) * e;
      this.bodyEuler.set(this.headingPitch, this.headingYaw, this.bankRoll, 'YXZ');
    } else if (arch === 'branching_coral') {
      // 5. Branching Coral Hydra: serene pelagic tidal current sway & suspended abyssal rotation
      this.simTime += dt;
      const currentX = 0.075 * Math.sin(w * 0.31 + seedOff) * e;
      const currentY = (0.042 * Math.sin(w * 0.52 + 0.6) + 0.014 * Math.sin(w * 1.18)) * e;
      const currentZ = 0.055 * Math.cos(w * 0.26 + seedOff) * e;
      const posK = 1 - Math.exp(-dt * 2.5);
      this.creaturePos.x += (currentX - this.creaturePos.x) * posK;
      this.creaturePos.y += (currentY - this.creaturePos.y) * posK;
      this.creaturePos.z += (currentZ - this.creaturePos.z) * posK;

      const dir = m.turn < 0 ? -1 : 1;
      const tidalYaw = dir * (0.08 + Math.abs(m.turn) * 0.48) * e * (0.75 + 0.35 * Math.sin(w * 0.32));
      this.headingYaw = wrapAngle(this.headingYaw + tidalYaw * dt);
      this.headingPitch = 0.11 * Math.sin(w * 0.37 + seedOff) * e;
      this.bankRoll = 0.095 * Math.sin(w * 0.29 + 1.8) * e;
      this.bodyEuler.set(this.headingPitch, this.headingYaw, this.bankRoll, 'YXZ');
    } else {
      // 6. Budding Colony (Abyssal, Cobalt, Obsidian, Pangolin): unhurried abyssal zero-gravity attitude pauses
      this.simTime += dt;
      // Periodic calm "pause & observe" cadence (pauses gently, then drifts smoothly to a new angle!)
      const driftEnvelope = 0.32 + 0.68 * Math.pow(0.5 + 0.5 * Math.sin(w * 0.42 + seedOff), 1.6);
      const dir = m.turn < 0 ? -1 : 1;
      const yawRate = dir * (0.075 + Math.abs(m.turn) * 0.42) * e * driftEnvelope;
      this.yawVel += (yawRate - this.yawVel) * (1 - Math.exp(-dt * 2.2));
      this.headingYaw = wrapAngle(this.headingYaw + this.yawVel * dt);

      const floatX = 0.065 * Math.sin(w * 0.23 + seedOff) * e;
      const floatY = (0.048 * Math.sin(w * 0.46 + 0.4) + 0.012 * Math.sin(w * 1.12)) * e;
      const floatZ = 0.055 * Math.cos(w * 0.21 + seedOff) * e;
      const posK = 1 - Math.exp(-dt * 2.2);
      this.creaturePos.x += (floatX - this.creaturePos.x) * posK;
      this.creaturePos.y += (floatY - this.creaturePos.y) * posK;
      this.creaturePos.z += (floatZ - this.creaturePos.z) * posK;

      this.headingPitch = (0.12 * Math.sin(w * 0.31 + seedOff) + 0.03 * Math.sin(w * 0.87)) * e * tumble;
      this.bankRoll = (0.1 * Math.sin(w * 0.25 + 1.9) - this.yawVel * 0.28) * e * tumble;
      this.bodyEuler.set(this.headingPitch, this.headingYaw, this.bankRoll, 'YXZ');
    }

    this.uniforms.time.value = this.simTime;
    this.bodyQuat.setFromEuler(this.bodyEuler);
    this.uniforms.bodyMatrix.value.compose(this.creaturePos, this.bodyQuat, this.unitScale);

    // Full 3D inertial wake lag so tentacles, hairs & skirts trail smoothly behind real motion!
    const lag = 1 - Math.exp(-dt / 0.38);
    this.wakeQuat.slerp(this.bodyQuat, lag);
    this.wakePos.lerp(this.creaturePos, lag);
    this.uniforms.wakeMatrix.value.compose(this.wakePos, this.wakeQuat, this.unitScale);
  }

  /** Deterministically advance living motion by `seconds` (fixed 60Hz substeps). For harnesses. */
  advanceSimulation(seconds: number): void {
    const steps = Math.max(1, Math.round(seconds * 60));
    for (let i = 0; i < steps; i++) this.stepMotion(seconds / steps);
  }

  private renderSingleFrame(dt: number): void {
    const paused = this.genome.motion.paused;

    // Snappy 60fps GPU spring smoothing for Mutate, Sculpt knobs, Light↔Dark studio swaps, and organic unfurl!
    if (dt > 0) {
      stepUniformsToward(this.uniforms, this.genome, dt, 8.5);
      this.lighting.syncDirectLights(this.genome.lightingMode, this.genome.lighting.roomTurn, dt);

      if (this.uniforms.morphProgress.value < 0.999) {
        const mAlpha = 1 - Math.exp(-dt * 6.8);
        this.uniforms.morphProgress.value += (1.0 - this.uniforms.morphProgress.value) * mAlpha;
        if (this.uniforms.morphProgress.value > 0.998) this.uniforms.morphProgress.value = 1.0;
      }

      if (this.camGoalPos && this.camGoalTarget) {
        const cAlpha = 1 - Math.exp(-dt * 6.0);
        this.camera.position.lerp(this.camGoalPos, cAlpha);
        this.controls.target.lerp(this.camGoalTarget, cAlpha);
        if (this.camera.position.distanceTo(this.camGoalPos) < 0.015) {
          this.camera.position.copy(this.camGoalPos);
          this.controls.target.copy(this.camGoalTarget);
          this.camGoalPos = null;
          this.camGoalTarget = null;
        }
      }
    }

    if (!paused && dt > 0) {
      this.stepMotion(Math.min(dt, 1 / 8));
    }

    this.controls.update();

    // Subtle organic handheld camera drift (restored immediately after render so OrbitControls stays clean)
    const hh = this.genome.camera.handheld;
    let appliedHandheld = false;
    if (hh > 0.001) {
      if (!paused) {
        this.handheldTime += dt * this.genome.camera.handheldSpeed;
      }
      const t = this.handheldTime * 1.4;
      this.savedCamPos.copy(this.camera.position);
      this.savedCamQuat.copy(this.camera.quaternion);
      appliedHandheld = true;

      this.camera.rotateX(handheldNoise(t, 1) * 0.003 * hh);
      this.camera.rotateY(handheldNoise(t * 1.13, 2) * 0.003 * hh);
      this.camera.rotateZ(handheldNoise(t * 0.87, 3) * 0.0015 * hh);
      this.handheldOffset
        .set(
          handheldNoise(t * 0.71, 4),
          handheldNoise(t * 0.93, 5),
          handheldNoise(t * 0.59, 6) * 0.5,
        )
        .multiplyScalar(0.007 * hh)
        .applyQuaternion(this.camera.quaternion);
      this.camera.position.add(this.handheldOffset);

      // Slow cinematic push-in breath (macro dolly), restored after render like the handheld shake
      this.handheldOffset.copy(this.controls.target).sub(this.camera.position);
      this.camera.position.addScaledVector(this.handheldOffset, 0.045 * hh * Math.sin(this.handheldTime * 0.22));
    }

    this.post.updateFocus(this.camera.position.distanceTo(this.controls.target));
    this.post.render();

    if (appliedHandheld) {
      this.camera.position.copy(this.savedCamPos);
      this.camera.quaternion.copy(this.savedCamQuat);
    }
  }

  private emitStats(): void {
    this.onStats?.({
      backend: this.capabilities.backend,
      gpuTier: this.capabilities.gpuTier,
      fps: this.currentFps,
      ...this.lastStats,
      rebuilding: this.isRebuilding,
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.cleanupListeners();
    this.workerClient.dispose();
    this.controls.dispose();
    this.lighting.dispose();
    this.post.dispose();

    for (const mesh of [
      this.bodyMesh,
      this.beadMesh,
      this.hairMesh,
      this.tentacleMesh,
      this.scaleMesh,
      this.ocelliMesh,
      this.frillMesh,
      this.organBodyMesh,
      this.organDomeMesh,
      this.organFingerMesh,
      this.organFuzzMesh,
    ]) {
      if (mesh) {
        this.creatureGroup.remove(mesh);
        mesh.geometry.dispose();
      }
    }

    for (const mat of new Set([
      this.bodyMat,
      this.beadMat,
      this.hairMat,
      this.tentacleMat,
      this.tentacleOpaqueMat,
      this.scaleMat,
      this.ocelliMat,
      this.frillMat,
      this.organBodyMat,
      this.organDomeMat,
      this.organFingerMat,
      this.organFuzzMat,
    ])) {
      mat.dispose();
    }

    this.renderer.dispose();
  }
}
