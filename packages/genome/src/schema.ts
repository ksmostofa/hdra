import { z } from 'zod';

export const GENOME_SCHEMA_VERSION = 1 as const;

export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Expected 6-digit hex color like #e8432a');

export const ArchetypeSchema = z.enum([
  'budding_colony',
  'nudibranch_ribbon',
  'branching_coral',
  'segmented_colony',
  'velvet_saddle_disc',
  'coral_velvet_cup',
]);
export type CreatureArchetype = z.infer<typeof ArchetypeSchema>;

export const LightingModeSchema = z.enum(['light_studio', 'abyssal_dark']);
export type LightingMode = z.infer<typeof LightingModeSchema>;

export const SymmetryModeSchema = z.enum(['asymmetric', 'bilateral', 'radial']);
export type SymmetryMode = z.infer<typeof SymmetryModeSchema>;

export const HdriEnvironmentSchema = z.enum([
  'procedural_studio',
  'studio_small_08',
  'studio_small_03',
  'kloofendal_overcast',
]);
export type HdriEnvironment = z.infer<typeof HdriEnvironmentSchema>;

export const SurfaceModulesSchema = z.object({
  tentacles: z.boolean(),
  beads: z.boolean(),
  frills: z.boolean(),
  scales: z.boolean(),
  ocelli: z.boolean(),
});
export type SurfaceModules = z.infer<typeof SurfaceModulesSchema>;

/**
 * Semantic macro dials exposed in Sculpt mode and high-level agent editing.
 */
export const MacroControlsSchema = z.object({
  complexity: z.number().min(0).max(1),
  appendageDensity: z.number().min(0).max(1),
  translucency: z.number().min(0).max(1),
  wetness: z.number().min(0).max(1),
  iridescence: z.number().min(0).max(1),
  motionEnergy: z.number().min(0).max(1),
  macroDepthOfField: z.number().min(0).max(1),
});
export type MacroControls = z.infer<typeof MacroControlsSchema>;

export const AnatomySchema = z.object({
  // Shared organic form & domain warping
  scale: z.number().min(0.5).max(2.0),
  oddness: z.number().min(0).max(2),
  lumps: z.number().min(0.5).max(8),
  symmetry: SymmetryModeSchema,
  twist: z.number().min(-3).max(3),

  // Budding colony body plan
  branches: z.number().int().min(0).max(4),
  depth: z.number().int().min(0).max(3),
  shrink: z.number().min(0.45).max(0.95),
  crown: z.number().min(0).max(3.15),

  // Nudibranch ribbon body plan
  spineLength: z.number().min(1).max(5),
  spineUndulation: z.number().min(0).max(2),
  spineFrequency: z.number().min(0.5).max(4),
  ribbonWidth: z.number().min(0.1).max(1.2),
  mantleRuffleDepth: z.number().min(0).max(1.5),
  mantleRuffleOctaves: z.number().int().min(1).max(5),
  mantleRuffleFrequency: z.number().min(1).max(12),

  // Branching coral / hydra body plan
  branchAngle: z.number().min(0.15).max(1.4),
  branchTaper: z.number().min(0.35).max(0.95),
  branchLevels: z.number().int().min(1).max(5),
  polypTipSwell: z.number().min(0).max(2),

  // Segmented metameric colony body plan
  segmentCount: z.number().int().min(3).max(20),
  segmentTaper: z.number().min(0).max(1),
  collarFrill: z.number().min(0).max(1.5),
  parapodiaCount: z.number().int().min(0).max(6),
});
export type AnatomyParams = z.infer<typeof AnatomySchema>;

export const AppendagesSchema = z.object({
  // Tentacles / cerata placement (worker rebuild)
  tentacleCount: z.number().int().min(0).max(1500),
  forked: z.number().min(0).max(1),
  forkedAgain: z.number().min(0).max(1),
  lengthMin: z.number().min(0.05).max(1.5),
  lengthMax: z.number().min(0.05).max(1.5),
  lengthFrequency: z.number().min(0).max(20),
  bald: z.number().min(0).max(1),
  baldPatches: z.number().min(0.5).max(12),
  seamFringe: z.number().min(0).max(0.3),

  // Tentacle shape uniforms (zero rebuild)
  thickness: z.number().min(0.01).max(0.1),
  shaft: z.number().min(0.4).max(1.3),
  stiff: z.number().min(0).max(1),
  knobLength: z.number().min(0.02).max(0.3),
  accentGirth: z.number().min(0.2).max(1.5),
  forkSpread: z.number().min(0).max(1.5),
  forkWeb: z.number().min(0).max(2.5),
  cuts: z.number().min(0).max(1),
  cutDepth: z.number().min(0).max(3),

  // Micro-beads & cilia
  beadSpacing: z.number().min(0.008).max(0.06),
  beadScatter: z.number().min(0).max(0.06),
  beadSize: z.number().min(0.3).max(3),
  hairLength: z.number().min(0).max(3),
  hairGirth: z.number().min(0.01).max(0.3),

  // Hyperbolic frills / pleated collars
  frillDensity: z.number().min(0).max(1),
  frillHeight: z.number().min(0).max(0.6),
  frillWave: z.number().min(0).max(2),

  // Phyllotactic scales / porcelain petals
  scaleCount: z.number().int().min(0).max(1200),
  scaleSize: z.number().min(0.02).max(0.3),
  scaleOverlap: z.number().min(0).max(1),
  scaleCurl: z.number().min(-1).max(1),

  // Iridescent ocelli / oil-slick bulbs
  ocelliCount: z.number().int().min(0).max(400),
  ocelliSize: z.number().min(0.01).max(0.25),
  ocelliRimGlow: z.number().min(0).max(2),
});
export type AppendagesParams = z.infer<typeof AppendagesSchema>;

export const SurfaceSchema = z.object({
  // Primary (light / body) finish
  roughness: z.number().min(0).max(1),
  clearcoat: z.number().min(0).max(1),
  clearcoatRoughness: z.number().min(0).max(1),
  knobGloss: z.number().min(0).max(1),

  // Secondary (accent / dark) finish
  accentRoughness: z.number().min(0).max(1),
  accentClearcoat: z.number().min(0).max(1),
  accentClearcoatRoughness: z.number().min(0).max(1),
  accentKnobGloss: z.number().min(0).max(1),

  // Core / bead finish
  beadRoughness: z.number().min(0).max(1),
  beadClearcoat: z.number().min(0).max(1),
  beadClearcoatRoughness: z.number().min(0).max(1),

  // Tactile micro-detail
  dirt: z.number().min(0).max(1),
  dirtSize: z.number().min(0.02).max(0.4),
  porcelainSheen: z.number().min(0).max(1),
});
export type SurfaceParams = z.infer<typeof SurfaceSchema>;

export const OpticsSchema = z.object({
  // Subsurface scattering
  sssAmbient: z.number().min(0).max(1.5),
  sssAttenuation: z.number().min(0).max(2),
  sssScale: z.number().min(0).max(8),
  sssPower: z.number().min(0.5).max(8),
  sssDistortion: z.number().min(0).max(1),

  // Translucency & Beer-Lambert absorption
  seeThrough: z.number().min(0).max(1),
  cloudiness: z.number().min(0).max(12),
  knobMilk: z.number().min(0).max(1),
  absorptionDepth: z.number().min(0).max(3),

  // Thin-film iridescence & opalescence
  opal: z.number().min(0).max(1),
  iridescence: z.number().min(0).max(1),
  iridescenceIOR: z.number().min(1.0).max(2.33),
  iridescenceThickness: z.number().min(100).max(800),

  // Rim / core glow (dual-calibrated by lightingMode in shader)
  edgeGlow: z.number().min(0).max(3),
  edgePower: z.number().min(0.01).max(6),
  innerGlow: z.number().min(0).max(1),
  jellyWhite: z.number().min(0).max(1),

  accentEdgeGlow: z.number().min(0).max(3),
  accentEdgePower: z.number().min(0.01).max(6),
  accentInnerGlow: z.number().min(0).max(1),
  accentJellyWhite: z.number().min(0).max(1),

  // Cavity & tuft bed ambient occlusion
  shadeFloor: z.number().min(0).max(1),
  bedShade: z.number().min(0.01).max(1),
  tuftShade: z.number().min(0).max(5),
});
export type OpticsParams = z.infer<typeof OpticsSchema>;

export const ToneSchema = z.object({
  bodyColor: HexColorSchema,
  accentColor: HexColorSchema,
  secondaryAccentColor: HexColorSchema,
  rootTone: HexColorSchema,
  warmTone: HexColorSchema,
  coolTone: HexColorSchema,
  dirtTone: HexColorSchema,
  backdropCenter: HexColorSchema,
  backdropEdge: HexColorSchema,

  toneRoot: z.number().min(0).max(1),
  tonePatches: z.number().min(0).max(1.5),
  tonePatchSize: z.number().min(0.2).max(8),
  toneBuds: z.number().min(0).max(1),
  toneOwn: z.number().min(0).max(1),
});
export type ToneParams = z.infer<typeof ToneSchema>;

export const LightingSchema = z.object({
  hdri: HdriEnvironmentSchema,
  roomTurn: z.number().min(-180).max(180),
  topLight: z.number().min(0).max(4),
  backLight: z.number().min(0).max(4),
  fillLight: z.number().min(0).max(3),
  reflections: z.number().min(0).max(2),
  accentTopLight: z.number().min(0).max(4),
  accentBackLight: z.number().min(0).max(4),
  accentReflections: z.number().min(0).max(2),
  backdropGradient: z.number().min(0).max(1),
});
export type LightingParams = z.infer<typeof LightingSchema>;

export const MotionSchema = z.object({
  paused: z.boolean(),
  turn: z.number().min(-1.5).max(1.5),
  sway: z.number().min(0).max(2),
  wriggle: z.number().min(0).max(0.6),
  wave: z.number().min(0).max(3),
  waveSpeed: z.number().min(0).max(2.5),
  wavePunch: z.number().min(0).max(1),
  waveTips: z.number().min(0).max(1),
  waveAccent: z.number().min(0).max(1),
  waveFronts: z.number().min(0.25).max(4),
  waveFade: z.number().min(0).max(1),
  waveFrom: z.number().min(-180).max(180),
  waveTilt: z.number().min(-90).max(90),
  budWave: z.number().min(0).max(1.5),
  budAxis: z.number().int().min(0).max(3),
  beadWave: z.number().min(0).max(4),
  ribbonSwim: z.number().min(0).max(2),
  /** Whole-body pitch/roll tumble amount (0 = steady float, 1 = slow rolling swim). */
  tumble: z.number().min(0).max(1).optional(),
  /** Body fold / twist / mantle ripple amount (0 = rigid, 1 = strongly flapping wings). */
  flap: z.number().min(0).max(1).optional(),
});
export type MotionParams = z.infer<typeof MotionSchema>;

export const CameraSchema = z.object({
  position: z.tuple([z.number(), z.number(), z.number()]),
  target: z.tuple([z.number(), z.number(), z.number()]),
  fov: z.number().min(18).max(75),
  handheld: z.number().min(0).max(3),
  handheldSpeed: z.number().min(0.1).max(3),
});
export type CameraParams = z.infer<typeof CameraSchema>;

export const LensSchema = z.object({
  focus: z.number().min(-3).max(3),
  focusDepth: z.number().min(0.05).max(6),
  blur: z.number().min(0).max(12),
  bloomStrength: z.number().min(0).max(2),
  bloomSpread: z.number().min(0).max(1),
  bloomThreshold: z.number().min(0).max(2),
});
export type LensParams = z.infer<typeof LensSchema>;

export const GradeSchema = z.object({
  exposure: z.number().min(-3).max(3),
  contrast: z.number().min(0.5).max(2),
  saturation: z.number().min(0).max(2),
  warmth: z.number().min(-1).max(1),
  tint: z.number().min(-1).max(1),
  shadowsColor: HexColorSchema,
  highlightsColor: HexColorSchema,
  grain: z.number().min(0).max(0.25),
  vignette: z.number().min(0).max(1),
});
export type GradeParams = z.infer<typeof GradeSchema>;

export const CreatureGenomeSchema = z.object({
  version: z.literal(GENOME_SCHEMA_VERSION),
  seed: z.number().int().min(1).max(999_999),
  name: z.string().min(1).max(80),
  presetId: z.string().min(1).max(64).nullable(),
  archetype: ArchetypeSchema,
  lightingMode: LightingModeSchema,
  surfaceModules: SurfaceModulesSchema,
  macro: MacroControlsSchema,
  anatomy: AnatomySchema,
  appendages: AppendagesSchema,
  surface: SurfaceSchema,
  optics: OpticsSchema,
  tone: ToneSchema,
  lighting: LightingSchema,
  motion: MotionSchema,
  camera: CameraSchema,
  lens: LensSchema,
  grade: GradeSchema,
});

export type CreatureGenome = z.infer<typeof CreatureGenomeSchema>;

/**
 * Pure partial patch schema (zero implicit defaults on omitted fields)
 * so partial patches never clobber sibling parameters.
 */
export const CreatureGenomePatchSchema = z
  .object({
    version: z.literal(GENOME_SCHEMA_VERSION).optional(),
    seed: z.number().int().min(1).max(999_999).optional(),
    name: z.string().min(1).max(80).optional(),
    presetId: z.string().min(1).max(64).nullable().optional(),
    archetype: ArchetypeSchema.optional(),
    lightingMode: LightingModeSchema.optional(),
    surfaceModules: SurfaceModulesSchema.partial().strict().optional(),
    macro: MacroControlsSchema.partial().strict().optional(),
    anatomy: AnatomySchema.partial().strict().optional(),
    appendages: AppendagesSchema.partial().strict().optional(),
    surface: SurfaceSchema.partial().strict().optional(),
    optics: OpticsSchema.partial().strict().optional(),
    tone: ToneSchema.partial().strict().optional(),
    lighting: LightingSchema.partial().strict().optional(),
    motion: MotionSchema.partial().strict().optional(),
    camera: CameraSchema.partial().strict().optional(),
    lens: LensSchema.partial().strict().optional(),
    grade: GradeSchema.partial().strict().optional(),
  })
  .strict();

export type CreatureGenomePatch = z.infer<typeof CreatureGenomePatchSchema>;

export const DEFAULT_CREATURE_GENOME: CreatureGenome = CreatureGenomeSchema.parse({
  version: GENOME_SCHEMA_VERSION,
  seed: 421,
  name: 'Untitled Specimen',
  presetId: null,
  archetype: 'budding_colony',
  lightingMode: 'light_studio',
  surfaceModules: {
    tentacles: true,
    beads: true,
    frills: false,
    scales: false,
    ocelli: false,
  },
  macro: {
    complexity: 0.55,
    appendageDensity: 0.6,
    translucency: 0.65,
    wetness: 0.55,
    iridescence: 0.35,
    motionEnergy: 0.45,
    macroDepthOfField: 0.5,
  },
  anatomy: {
    scale: 1.1,
    oddness: 0.26,
    lumps: 6.9,
    symmetry: 'asymmetric',
    twist: 0,
    branches: 2,
    depth: 1,
    shrink: 0.77,
    crown: 3.15,
    spineLength: 2.8,
    spineUndulation: 0.75,
    spineFrequency: 1.4,
    ribbonWidth: 0.42,
    mantleRuffleDepth: 0.65,
    mantleRuffleOctaves: 3,
    mantleRuffleFrequency: 5.5,
    branchAngle: 0.58,
    branchTaper: 0.72,
    branchLevels: 3,
    polypTipSwell: 0.85,
    segmentCount: 7,
    segmentTaper: 0.28,
    collarFrill: 0.7,
    parapodiaCount: 2,
  },
  appendages: {
    tentacleCount: 880,
    forked: 0.36,
    forkedAgain: 0.38,
    lengthMin: 0.15,
    lengthMax: 0.55,
    lengthFrequency: 12.2,
    bald: 0.24,
    baldPatches: 1.9,
    seamFringe: 0.17,
    thickness: 0.02,
    shaft: 0.77,
    stiff: 0.35,
    knobLength: 0.055,
    accentGirth: 1.2,
    forkSpread: 0.99,
    forkWeb: 1.25,
    cuts: 1,
    cutDepth: 3,
    beadSpacing: 0.0253,
    beadScatter: 0.0235,
    beadSize: 3,
    hairLength: 1,
    hairGirth: 0.1,
    frillDensity: 0.5,
    frillHeight: 0.22,
    frillWave: 0.85,
    scaleCount: 0,
    scaleSize: 0.11,
    scaleOverlap: 0.65,
    scaleCurl: 0.2,
    ocelliCount: 0,
    ocelliSize: 0.08,
    ocelliRimGlow: 0.75,
  },
  surface: {
    roughness: 0.19,
    clearcoat: 0.53,
    clearcoatRoughness: 0.88,
    knobGloss: 0.76,
    accentRoughness: 0.05,
    accentClearcoat: 0.42,
    accentClearcoatRoughness: 0.64,
    accentKnobGloss: 1,
    beadRoughness: 0.95,
    beadClearcoat: 0.05,
    beadClearcoatRoughness: 0.3,
    dirt: 0.65,
    dirtSize: 0.28,
    porcelainSheen: 0.15,
  },
  optics: {
    sssAmbient: 0.33,
    sssAttenuation: 1.43,
    sssScale: 2.8,
    sssPower: 3.6,
    sssDistortion: 0.72,
    seeThrough: 0.72,
    cloudiness: 5.2,
    knobMilk: 0.67,
    absorptionDepth: 0.85,
    opal: 0.73,
    iridescence: 0.25,
    iridescenceIOR: 1.38,
    iridescenceThickness: 380,
    edgeGlow: 0.37,
    edgePower: 6,
    innerGlow: 0.06,
    jellyWhite: 1,
    accentEdgeGlow: 0.6,
    accentEdgePower: 3.43,
    accentInnerGlow: 0.17,
    accentJellyWhite: 0.21,
    shadeFloor: 0.2,
    bedShade: 0.79,
    tuftShade: 1.2,
  },
  tone: {
    bodyColor: '#c2ceff',
    accentColor: '#86657b',
    secondaryAccentColor: '#e8432a',
    rootTone: '#60345a',
    warmTone: '#6f5867',
    coolTone: '#433838',
    dirtTone: '#121012',
    backdropCenter: '#f4f5f7',
    backdropEdge: '#dfe3e8',
    toneRoot: 0.85,
    tonePatches: 1.1,
    tonePatchSize: 3.8,
    toneBuds: 0.14,
    toneOwn: 0.22,
  },
  lighting: {
    hdri: 'studio_small_08',
    roomTurn: 180,
    topLight: 1.15,
    backLight: 0.85,
    fillLight: 0.45,
    reflections: 0.65,
    accentTopLight: 0.9,
    accentBackLight: 1.1,
    accentReflections: 0.55,
    backdropGradient: 0.5,
  },
  motion: {
    paused: false,
    turn: -0.08,
    sway: 0.52,
    wriggle: 0.06,
    wave: 0.45,
    waveSpeed: 0.34,
    wavePunch: 0,
    waveTips: 0.5,
    waveAccent: 0.18,
    waveFronts: 1.25,
    waveFade: 0,
    waveFrom: -31,
    waveTilt: -90,
    budWave: 0.18,
    budAxis: 2,
    beadWave: 2.4,
    ribbonSwim: 0.65,
  },
  camera: {
    position: [2.4, 1.1, 3.8],
    target: [0, 0, 0],
    fov: 34,
    handheld: 1.2,
    handheldSpeed: 0.55,
  },
  lens: {
    focus: 0.1,
    focusDepth: 4.2,
    blur: 5.5,
    bloomStrength: 0.08,
    bloomSpread: 0.27,
    bloomThreshold: 0.75,
  },
  grade: {
    exposure: 0.15,
    contrast: 1.04,
    saturation: 1.05,
    warmth: 0.06,
    tint: 0,
    shadowsColor: '#0b0c10',
    highlightsColor: '#ffffff',
    grain: 0.025,
    vignette: 0.18,
  },
});

export type ParameterUpdateKind =
  | 'geometry'
  | 'uniform'
  | 'lighting'
  | 'camera'
  | 'post'
  | 'metadata';

export const GEOMETRY_REBUILD_PATHS: ReadonlySet<string> = new Set([
  'seed',
  'archetype',
  'surfaceModules.tentacles',
  'surfaceModules.beads',
  'surfaceModules.frills',
  'surfaceModules.scales',
  'surfaceModules.ocelli',
  'macro.complexity',
  'macro.appendageDensity',
  'anatomy.scale',
  'anatomy.oddness',
  'anatomy.lumps',
  'anatomy.symmetry',
  'anatomy.twist',
  'anatomy.branches',
  'anatomy.depth',
  'anatomy.shrink',
  'anatomy.crown',
  'anatomy.spineLength',
  'anatomy.spineUndulation',
  'anatomy.spineFrequency',
  'anatomy.ribbonWidth',
  'anatomy.mantleRuffleDepth',
  'anatomy.mantleRuffleOctaves',
  'anatomy.mantleRuffleFrequency',
  'anatomy.branchAngle',
  'anatomy.branchTaper',
  'anatomy.branchLevels',
  'anatomy.polypTipSwell',
  'anatomy.segmentCount',
  'anatomy.segmentTaper',
  'anatomy.collarFrill',
  'anatomy.parapodiaCount',
  'appendages.tentacleCount',
  'appendages.forked',
  'appendages.forkedAgain',
  'appendages.lengthMin',
  'appendages.lengthMax',
  'appendages.lengthFrequency',
  'appendages.bald',
  'appendages.baldPatches',
  'appendages.seamFringe',
  'appendages.beadSpacing',
  'appendages.beadScatter',
  'appendages.frillDensity',
  'appendages.scaleCount',
  'appendages.scaleOverlap',
  'appendages.ocelliCount',
]);

export function classifyPathUpdate(path: string): ParameterUpdateKind {
  if (GEOMETRY_REBUILD_PATHS.has(path)) return 'geometry';
  if (path === 'lightingMode' || path.startsWith('lighting.')) return 'lighting';
  if (path.startsWith('camera.')) return 'camera';
  if (path.startsWith('lens.') || path.startsWith('grade.') || path === 'macro.macroDepthOfField') {
    return 'post';
  }
  if (path === 'name' || path === 'presetId' || path === 'version') return 'metadata';
  return 'uniform';
}

export function createDefaultGenome(overrides?: CreatureGenomePatch): CreatureGenome {
  const base = DEFAULT_CREATURE_GENOME;
  if (!overrides) {
    return CreatureGenomeSchema.parse(structuredClone(base));
  }
  const validated = CreatureGenomePatchSchema.parse(overrides);
  return CreatureGenomeSchema.parse({
    ...base,
    ...validated,
    surfaceModules: { ...base.surfaceModules, ...validated.surfaceModules },
    macro: { ...base.macro, ...validated.macro },
    anatomy: { ...base.anatomy, ...validated.anatomy },
    appendages: { ...base.appendages, ...validated.appendages },
    surface: { ...base.surface, ...validated.surface },
    optics: { ...base.optics, ...validated.optics },
    tone: { ...base.tone, ...validated.tone },
    lighting: { ...base.lighting, ...validated.lighting },
    motion: { ...base.motion, ...validated.motion },
    camera: { ...base.camera, ...validated.camera },
    lens: { ...base.lens, ...validated.lens },
    grade: { ...base.grade, ...validated.grade },
  });
}
