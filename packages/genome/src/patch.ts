import { createRng, deriveSeed } from './prng.js';
import {
  classifyPathUpdate,
  CreatureGenomePatchSchema,
  CreatureGenomeSchema,
  type CreatureGenome,
  type CreatureGenomePatch,
  type ParameterUpdateKind,
} from './schema.js';

export type MutationSource = 'human' | 'agent' | 'preset' | 'url' | 'system';

export interface MergeResult {
  genome: CreatureGenome;
  changedPaths: string[];
  updateKinds: ParameterUpdateKind[];
  requiresGeometryRebuild: boolean;
}

export interface RevisionEntry {
  revision: number;
  genome: CreatureGenome;
  patch: CreatureGenomePatch;
  changedPaths: string[];
  source: MutationSource;
  note?: string;
  timestamp: number;
}

export interface GenomeSession {
  revision: number;
  genome: CreatureGenome;
  past: RevisionEntry[];
  future: RevisionEntry[];
  maxHistory: number;
}

export interface RevisionPatchOptions {
  expectedRevision?: number;
  source?: MutationSource;
  note?: string;
  timestamp?: number;
}

export interface RevisionConflictError {
  ok: false;
  error: 'revision_conflict';
  expectedRevision: number;
  actualRevision: number;
}

export interface RevisionPatchSuccess {
  ok: true;
  session: GenomeSession;
  merge: MergeResult;
}

export type RevisionPatchResult = RevisionPatchSuccess | RevisionConflictError;

const NESTED_GROUPS = [
  'surfaceModules',
  'macro',
  'anatomy',
  'appendages',
  'surface',
  'optics',
  'tone',
  'lighting',
  'motion',
  'camera',
  'lens',
  'grade',
] as const;

type NestedGroupKey = (typeof NESTED_GROUPS)[number];

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  return false;
}

function normalizeHexValue(value: unknown): unknown {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) {
    return value.toLowerCase();
  }
  return value;
}

function normalizeGroupColors<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = normalizeHexValue(v);
  }
  return out as T;
}

/**
 * Computes a minimal deep-partial diff patch from `prev` to `next`,
 * plus flat dot-paths and pipeline update classifications.
 */
export function diffGenomes(
  prev: CreatureGenome,
  next: CreatureGenome,
): {
  patch: CreatureGenomePatch;
  changedPaths: string[];
  updateKinds: ParameterUpdateKind[];
  requiresGeometryRebuild: boolean;
} {
  const patch: Record<string, unknown> = {};
  const changedPaths: string[] = [];

  const topKeys = ['version', 'seed', 'name', 'presetId', 'archetype', 'lightingMode'] as const;
  for (const key of topKeys) {
    if (!valuesEqual(prev[key], next[key])) {
      patch[key] = next[key];
      changedPaths.push(key);
    }
  }

  for (const group of NESTED_GROUPS) {
    const prevGroup = prev[group] as Record<string, unknown>;
    const nextGroup = next[group] as Record<string, unknown>;
    const groupDiff: Record<string, unknown> = {};
    let hasGroupChange = false;

    for (const key of Object.keys(nextGroup)) {
      if (!valuesEqual(prevGroup[key], nextGroup[key])) {
        groupDiff[key] = nextGroup[key];
        changedPaths.push(`${group}.${key}`);
        hasGroupChange = true;
      }
    }

    if (hasGroupChange) {
      patch[group] = groupDiff;
    }
  }

  const kindsSet = new Set<ParameterUpdateKind>();
  for (const path of changedPaths) {
    kindsSet.add(classifyPathUpdate(path));
  }
  const updateKinds = Array.from(kindsSet);

  return {
    patch: patch as CreatureGenomePatch,
    changedPaths,
    updateKinds,
    requiresGeometryRebuild: kindsSet.has('geometry'),
  };
}

/**
 * Validates and merges a partial patch into a base CreatureGenome.
 * Guarantees the resulting genome conforms strictly to CreatureGenomeSchema.
 */
export function mergeGenome(base: CreatureGenome, rawPatch: CreatureGenomePatch): MergeResult {
  const validatedPatch = CreatureGenomePatchSchema.parse(rawPatch);

  const merged: Record<string, unknown> = {
    ...base,
    ...validatedPatch,
  };

  for (const group of NESTED_GROUPS) {
    const patchGroup = validatedPatch[group as NestedGroupKey];
    if (patchGroup) {
      merged[group] = normalizeGroupColors({
        ...(base[group] as Record<string, unknown>),
        ...(patchGroup as Record<string, unknown>),
      });
    }
  }

  const genome = CreatureGenomeSchema.parse(merged);
  const diff = diffGenomes(base, genome);

  return {
    genome,
    changedPaths: diff.changedPaths,
    updateKinds: diff.updateKinds,
    requiresGeometryRebuild: diff.requiresGeometryRebuild,
  };
}

/**
 * Creates a revisioned genome session supporting optimistic concurrency
 * (for live human + MCP co-creation) and bounded undo/redo history.
 */
export function createGenomeSession(
  initialGenome: CreatureGenome,
  maxHistory = 64,
): GenomeSession {
  return {
    revision: 1,
    genome: CreatureGenomeSchema.parse(initialGenome),
    past: [],
    future: [],
    maxHistory: Math.max(1, maxHistory),
  };
}

export function applyRevisionPatch(
  session: GenomeSession,
  patch: CreatureGenomePatch,
  options: RevisionPatchOptions = {},
): RevisionPatchResult {
  if (
    options.expectedRevision !== undefined &&
    options.expectedRevision !== session.revision
  ) {
    return {
      ok: false,
      error: 'revision_conflict',
      expectedRevision: options.expectedRevision,
      actualRevision: session.revision,
    };
  }

  const merge = mergeGenome(session.genome, patch);
  if (merge.changedPaths.length === 0) {
    return {
      ok: true,
      session,
      merge,
    };
  }

  const nextRevision = session.revision + 1;
  const entry: RevisionEntry = {
    revision: session.revision,
    genome: session.genome,
    patch: merge.changedPaths.length > 0 ? diffGenomes(session.genome, merge.genome).patch : {},
    changedPaths: merge.changedPaths,
    source: options.source ?? 'human',
    note: options.note,
    timestamp: options.timestamp ?? Date.now(),
  };

  const past = [...session.past, entry];
  if (past.length > session.maxHistory) {
    past.splice(0, past.length - session.maxHistory);
  }

  return {
    ok: true,
    session: {
      ...session,
      revision: nextRevision,
      genome: merge.genome,
      past,
      future: [],
    },
    merge,
  };
}

export function undoGenomeSession(session: GenomeSession): {
  session: GenomeSession;
  undone: RevisionEntry | null;
} {
  if (session.past.length === 0) {
    return { session, undone: null };
  }
  const previous = session.past[session.past.length - 1]!;
  const redoEntry: RevisionEntry = {
    revision: session.revision,
    genome: session.genome,
    patch: diffGenomes(previous.genome, session.genome).patch,
    changedPaths: previous.changedPaths,
    source: previous.source,
    note: previous.note,
    timestamp: Date.now(),
  };

  return {
    undone: previous,
    session: {
      ...session,
      revision: session.revision + 1,
      genome: previous.genome,
      past: session.past.slice(0, -1),
      future: [redoEntry, ...session.future].slice(0, session.maxHistory),
    },
  };
}

export function redoGenomeSession(session: GenomeSession): {
  session: GenomeSession;
  redone: RevisionEntry | null;
} {
  if (session.future.length === 0) {
    return { session, redone: null };
  }
  const next = session.future[0]!;
  const pastEntry: RevisionEntry = {
    revision: session.revision,
    genome: session.genome,
    patch: diffGenomes(session.genome, next.genome).patch,
    changedPaths: next.changedPaths,
    source: next.source,
    note: next.note,
    timestamp: Date.now(),
  };

  return {
    redone: next,
    session: {
      ...session,
      revision: session.revision + 1,
      genome: next.genome,
      past: [...session.past, pastEntry].slice(-session.maxHistory),
      future: session.future.slice(1),
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function parseHexRgb(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return [r, g, b];
}

function formatHexRgb(r: number, g: number, b: number): string {
  const toByte = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const [ar, ag, ab] = parseHexRgb(hexA);
  const [br, bg, bb] = parseHexRgb(hexB);
  return formatHexRgb(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

function shiftHexLightnessAndHue(hex: string, rng: ReturnType<typeof createRng>, strength: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const delta = 70 * strength;
  return formatHexRgb(
    r + rng.range(-delta, delta),
    g + rng.range(-delta, delta),
    b + rng.range(-delta, delta),
  );
}

export interface MutateOptions {
  /** Mutation intensity in [0, 1]. Default 0.25. */
  amount?: number;
  /** Deterministic mutation seed. Defaults to derived from genome.seed. */
  mutationSeed?: number;
  /** Whether to also advance the structural seed. Default true. */
  randomizeSeed?: boolean;
  /** Whether to subtly drift colors. Default true. */
  mutateColors?: boolean;
}

/**
 * Produces a deterministic biological mutation of a CreatureGenome
 * while preserving archetype identity and strict schema invariants.
 */
export function mutateGenome(
  genome: CreatureGenome,
  options: MutateOptions = {},
): CreatureGenome {
  const amount = clamp(options.amount ?? 0.25, 0, 1);
  const mSeed = options.mutationSeed ?? deriveSeed(genome.seed, 'mutate');
  const rng = createRng(mSeed);

  const jitter = (val: number, min: number, max: number, decimals = 3): number => {
    const span = max - min;
    const next = clamp(val + rng.gaussian() * span * amount * 0.22, min, max);
    return roundTo(next, decimals);
  };

  const nextSeed =
    options.randomizeSeed === false ? genome.seed : rng.int(1, 999_999);

  const lengthMin = jitter(genome.appendages.lengthMin, 0.05, 1.35, 3);
  const lengthMax = clamp(
    Math.max(lengthMin + 0.05, jitter(genome.appendages.lengthMax, 0.1, 1.5, 3)),
    0.05,
    1.5,
  );

  const patch: CreatureGenomePatch = {
    seed: nextSeed,
    presetId: null,
    macro: {
      complexity: jitter(genome.macro.complexity, 0, 1, 2),
      appendageDensity: jitter(genome.macro.appendageDensity, 0, 1, 2),
      translucency: jitter(genome.macro.translucency, 0, 1, 2),
      wetness: jitter(genome.macro.wetness, 0, 1, 2),
      iridescence: jitter(genome.macro.iridescence, 0, 1, 2),
      motionEnergy: jitter(genome.macro.motionEnergy, 0, 1, 2),
    },
    anatomy: {
      oddness: jitter(genome.anatomy.oddness, 0, 1.8, 3),
      lumps: jitter(genome.anatomy.lumps, 0.5, 8, 2),
      shrink: jitter(genome.anatomy.shrink, 0.45, 0.95, 3),
      crown: jitter(genome.anatomy.crown, 0.3, 3.15, 2),
      spineUndulation: jitter(genome.anatomy.spineUndulation, 0, 2, 3),
      mantleRuffleDepth: jitter(genome.anatomy.mantleRuffleDepth, 0, 1.5, 3),
      branchAngle: jitter(genome.anatomy.branchAngle, 0.15, 1.4, 3),
      polypTipSwell: jitter(genome.anatomy.polypTipSwell, 0, 2, 3),
      collarFrill: jitter(genome.anatomy.collarFrill, 0, 1.5, 3),
    },
    appendages: {
      tentacleCount: Math.round(jitter(genome.appendages.tentacleCount, 0, 1500, 0)),
      forked: jitter(genome.appendages.forked, 0, 1, 3),
      forkedAgain: jitter(genome.appendages.forkedAgain, 0, 1, 3),
      lengthMin,
      lengthMax,
      thickness: jitter(genome.appendages.thickness, 0.01, 0.09, 4),
      forkSpread: jitter(genome.appendages.forkSpread, 0, 1.5, 3),
      beadSize: jitter(genome.appendages.beadSize, 0.3, 3, 2),
      hairLength: jitter(genome.appendages.hairLength, 0, 3, 2),
      frillHeight: jitter(genome.appendages.frillHeight, 0, 0.6, 3),
      scaleCurl: jitter(genome.appendages.scaleCurl, -1, 1, 3),
    },
    optics: {
      seeThrough: jitter(genome.optics.seeThrough, 0, 1, 3),
      opal: jitter(genome.optics.opal, 0, 1, 3),
      iridescence: jitter(genome.optics.iridescence, 0, 1, 3),
      sssScale: jitter(genome.optics.sssScale, 0, 8, 2),
    },
    motion: {
      sway: jitter(genome.motion.sway, 0, 2, 2),
      wave: jitter(genome.motion.wave, 0, 3, 2),
      waveSpeed: jitter(genome.motion.waveSpeed, 0.05, 2.5, 2),
    },
  };

  if (options.mutateColors !== false) {
    patch.tone = {
      bodyColor: shiftHexLightnessAndHue(genome.tone.bodyColor, rng, amount * 0.65),
      accentColor: shiftHexLightnessAndHue(genome.tone.accentColor, rng, amount * 0.75),
      secondaryAccentColor: shiftHexLightnessAndHue(
        genome.tone.secondaryAccentColor,
        rng,
        amount * 0.85,
      ),
    };
  }

  return mergeGenome(genome, patch).genome;
}

export interface BreedOptions {
  /** Blend ratio toward parentB in [0, 1]. Default 0.5. */
  ratio?: number;
  /** Deterministic crossover seed. */
  breedSeed?: number;
}

/**
 * Breeds two CreatureGenomes via deterministic genetic crossover for discrete
 * traits and smooth interpolation for continuous parameters & colors.
 */
export function breedGenomes(
  parentA: CreatureGenome,
  parentB: CreatureGenome,
  options: BreedOptions = {},
): CreatureGenome {
  const ratio = clamp(options.ratio ?? 0.5, 0, 1);
  const seed = options.breedSeed ?? deriveSeed(parentA.seed ^ parentB.seed, 'breed');
  const rng = createRng(seed);

  const pick = <T>(a: T, b: T): T => (rng.next() < ratio ? b : a);
  const lerpNum = (a: number, b: number, decimals = 3): number =>
    roundTo(a + (b - a) * ratio, decimals);
  const lerpInt = (a: number, b: number): number => Math.round(a + (b - a) * ratio);

  return CreatureGenomeSchema.parse({
    version: 1,
    seed: rng.int(1, 999_999),
    name: `${parentA.name.split(' ')[0]} × ${parentB.name.split(' ')[0]}`,
    presetId: null,
    archetype: pick(parentA.archetype, parentB.archetype),
    lightingMode: pick(parentA.lightingMode, parentB.lightingMode),
    surfaceModules: {
      tentacles: pick(parentA.surfaceModules.tentacles, parentB.surfaceModules.tentacles),
      beads: pick(parentA.surfaceModules.beads, parentB.surfaceModules.beads),
      frills: pick(parentA.surfaceModules.frills, parentB.surfaceModules.frills),
      scales: pick(parentA.surfaceModules.scales, parentB.surfaceModules.scales),
      ocelli: pick(parentA.surfaceModules.ocelli, parentB.surfaceModules.ocelli),
    },
    macro: {
      complexity: lerpNum(parentA.macro.complexity, parentB.macro.complexity, 2),
      appendageDensity: lerpNum(parentA.macro.appendageDensity, parentB.macro.appendageDensity, 2),
      translucency: lerpNum(parentA.macro.translucency, parentB.macro.translucency, 2),
      wetness: lerpNum(parentA.macro.wetness, parentB.macro.wetness, 2),
      iridescence: lerpNum(parentA.macro.iridescence, parentB.macro.iridescence, 2),
      motionEnergy: lerpNum(parentA.macro.motionEnergy, parentB.macro.motionEnergy, 2),
      macroDepthOfField: lerpNum(
        parentA.macro.macroDepthOfField,
        parentB.macro.macroDepthOfField,
        2,
      ),
    },
    anatomy: {
      scale: lerpNum(parentA.anatomy.scale, parentB.anatomy.scale, 3),
      oddness: lerpNum(parentA.anatomy.oddness, parentB.anatomy.oddness, 3),
      lumps: lerpNum(parentA.anatomy.lumps, parentB.anatomy.lumps, 2),
      symmetry: pick(parentA.anatomy.symmetry, parentB.anatomy.symmetry),
      twist: lerpNum(parentA.anatomy.twist, parentB.anatomy.twist, 2),
      branches: lerpInt(parentA.anatomy.branches, parentB.anatomy.branches),
      depth: lerpInt(parentA.anatomy.depth, parentB.anatomy.depth),
      shrink: lerpNum(parentA.anatomy.shrink, parentB.anatomy.shrink, 3),
      crown: lerpNum(parentA.anatomy.crown, parentB.anatomy.crown, 2),
      spineLength: lerpNum(parentA.anatomy.spineLength, parentB.anatomy.spineLength, 2),
      spineUndulation: lerpNum(parentA.anatomy.spineUndulation, parentB.anatomy.spineUndulation, 2),
      spineFrequency: lerpNum(parentA.anatomy.spineFrequency, parentB.anatomy.spineFrequency, 2),
      ribbonWidth: lerpNum(parentA.anatomy.ribbonWidth, parentB.anatomy.ribbonWidth, 2),
      mantleRuffleDepth: lerpNum(
        parentA.anatomy.mantleRuffleDepth,
        parentB.anatomy.mantleRuffleDepth,
        2,
      ),
      mantleRuffleOctaves: lerpInt(
        parentA.anatomy.mantleRuffleOctaves,
        parentB.anatomy.mantleRuffleOctaves,
      ),
      mantleRuffleFrequency: lerpNum(
        parentA.anatomy.mantleRuffleFrequency,
        parentB.anatomy.mantleRuffleFrequency,
        2,
      ),
      branchAngle: lerpNum(parentA.anatomy.branchAngle, parentB.anatomy.branchAngle, 2),
      branchTaper: lerpNum(parentA.anatomy.branchTaper, parentB.anatomy.branchTaper, 2),
      branchLevels: lerpInt(parentA.anatomy.branchLevels, parentB.anatomy.branchLevels),
      polypTipSwell: lerpNum(parentA.anatomy.polypTipSwell, parentB.anatomy.polypTipSwell, 2),
      segmentCount: lerpInt(parentA.anatomy.segmentCount, parentB.anatomy.segmentCount),
      segmentTaper: lerpNum(parentA.anatomy.segmentTaper, parentB.anatomy.segmentTaper, 2),
      collarFrill: lerpNum(parentA.anatomy.collarFrill, parentB.anatomy.collarFrill, 2),
      parapodiaCount: lerpInt(parentA.anatomy.parapodiaCount, parentB.anatomy.parapodiaCount),
    },
    appendages: {
      tentacleCount: lerpInt(parentA.appendages.tentacleCount, parentB.appendages.tentacleCount),
      forked: lerpNum(parentA.appendages.forked, parentB.appendages.forked, 3),
      forkedAgain: lerpNum(parentA.appendages.forkedAgain, parentB.appendages.forkedAgain, 3),
      lengthMin: lerpNum(parentA.appendages.lengthMin, parentB.appendages.lengthMin, 3),
      lengthMax: lerpNum(parentA.appendages.lengthMax, parentB.appendages.lengthMax, 3),
      lengthFrequency: lerpNum(
        parentA.appendages.lengthFrequency,
        parentB.appendages.lengthFrequency,
        2,
      ),
      bald: lerpNum(parentA.appendages.bald, parentB.appendages.bald, 3),
      baldPatches: lerpNum(parentA.appendages.baldPatches, parentB.appendages.baldPatches, 2),
      seamFringe: lerpNum(parentA.appendages.seamFringe, parentB.appendages.seamFringe, 3),
      thickness: lerpNum(parentA.appendages.thickness, parentB.appendages.thickness, 4),
      shaft: lerpNum(parentA.appendages.shaft, parentB.appendages.shaft, 3),
      stiff: lerpNum(parentA.appendages.stiff, parentB.appendages.stiff, 3),
      knobLength: lerpNum(parentA.appendages.knobLength, parentB.appendages.knobLength, 3),
      accentGirth: lerpNum(parentA.appendages.accentGirth, parentB.appendages.accentGirth, 3),
      forkSpread: lerpNum(parentA.appendages.forkSpread, parentB.appendages.forkSpread, 3),
      forkWeb: lerpNum(parentA.appendages.forkWeb, parentB.appendages.forkWeb, 3),
      cuts: lerpNum(parentA.appendages.cuts, parentB.appendages.cuts, 3),
      cutDepth: lerpNum(parentA.appendages.cutDepth, parentB.appendages.cutDepth, 2),
      beadSpacing: lerpNum(parentA.appendages.beadSpacing, parentB.appendages.beadSpacing, 4),
      beadScatter: lerpNum(parentA.appendages.beadScatter, parentB.appendages.beadScatter, 4),
      beadSize: lerpNum(parentA.appendages.beadSize, parentB.appendages.beadSize, 2),
      hairLength: lerpNum(parentA.appendages.hairLength, parentB.appendages.hairLength, 2),
      hairGirth: lerpNum(parentA.appendages.hairGirth, parentB.appendages.hairGirth, 3),
      frillDensity: lerpNum(parentA.appendages.frillDensity, parentB.appendages.frillDensity, 2),
      frillHeight: lerpNum(parentA.appendages.frillHeight, parentB.appendages.frillHeight, 3),
      frillWave: lerpNum(parentA.appendages.frillWave, parentB.appendages.frillWave, 2),
      scaleCount: lerpInt(parentA.appendages.scaleCount, parentB.appendages.scaleCount),
      scaleSize: lerpNum(parentA.appendages.scaleSize, parentB.appendages.scaleSize, 3),
      scaleOverlap: lerpNum(parentA.appendages.scaleOverlap, parentB.appendages.scaleOverlap, 2),
      scaleCurl: lerpNum(parentA.appendages.scaleCurl, parentB.appendages.scaleCurl, 2),
      ocelliCount: lerpInt(parentA.appendages.ocelliCount, parentB.appendages.ocelliCount),
      ocelliSize: lerpNum(parentA.appendages.ocelliSize, parentB.appendages.ocelliSize, 3),
      ocelliRimGlow: lerpNum(parentA.appendages.ocelliRimGlow, parentB.appendages.ocelliRimGlow, 2),
    },
    surface: {
      roughness: lerpNum(parentA.surface.roughness, parentB.surface.roughness, 3),
      clearcoat: lerpNum(parentA.surface.clearcoat, parentB.surface.clearcoat, 3),
      clearcoatRoughness: lerpNum(
        parentA.surface.clearcoatRoughness,
        parentB.surface.clearcoatRoughness,
        3,
      ),
      knobGloss: lerpNum(parentA.surface.knobGloss, parentB.surface.knobGloss, 3),
      accentRoughness: lerpNum(parentA.surface.accentRoughness, parentB.surface.accentRoughness, 3),
      accentClearcoat: lerpNum(parentA.surface.accentClearcoat, parentB.surface.accentClearcoat, 3),
      accentClearcoatRoughness: lerpNum(
        parentA.surface.accentClearcoatRoughness,
        parentB.surface.accentClearcoatRoughness,
        3,
      ),
      accentKnobGloss: lerpNum(parentA.surface.accentKnobGloss, parentB.surface.accentKnobGloss, 3),
      beadRoughness: lerpNum(parentA.surface.beadRoughness, parentB.surface.beadRoughness, 3),
      beadClearcoat: lerpNum(parentA.surface.beadClearcoat, parentB.surface.beadClearcoat, 3),
      beadClearcoatRoughness: lerpNum(
        parentA.surface.beadClearcoatRoughness,
        parentB.surface.beadClearcoatRoughness,
        3,
      ),
      dirt: lerpNum(parentA.surface.dirt, parentB.surface.dirt, 3),
      dirtSize: lerpNum(parentA.surface.dirtSize, parentB.surface.dirtSize, 3),
      porcelainSheen: lerpNum(parentA.surface.porcelainSheen, parentB.surface.porcelainSheen, 3),
    },
    optics: {
      sssAmbient: lerpNum(parentA.optics.sssAmbient, parentB.optics.sssAmbient, 3),
      sssAttenuation: lerpNum(parentA.optics.sssAttenuation, parentB.optics.sssAttenuation, 3),
      sssScale: lerpNum(parentA.optics.sssScale, parentB.optics.sssScale, 2),
      sssPower: lerpNum(parentA.optics.sssPower, parentB.optics.sssPower, 2),
      sssDistortion: lerpNum(parentA.optics.sssDistortion, parentB.optics.sssDistortion, 3),
      seeThrough: lerpNum(parentA.optics.seeThrough, parentB.optics.seeThrough, 3),
      cloudiness: lerpNum(parentA.optics.cloudiness, parentB.optics.cloudiness, 2),
      knobMilk: lerpNum(parentA.optics.knobMilk, parentB.optics.knobMilk, 3),
      absorptionDepth: lerpNum(parentA.optics.absorptionDepth, parentB.optics.absorptionDepth, 2),
      opal: lerpNum(parentA.optics.opal, parentB.optics.opal, 3),
      iridescence: lerpNum(parentA.optics.iridescence, parentB.optics.iridescence, 3),
      iridescenceIOR: lerpNum(parentA.optics.iridescenceIOR, parentB.optics.iridescenceIOR, 3),
      iridescenceThickness: lerpNum(
        parentA.optics.iridescenceThickness,
        parentB.optics.iridescenceThickness,
        1,
      ),
      edgeGlow: lerpNum(parentA.optics.edgeGlow, parentB.optics.edgeGlow, 3),
      edgePower: lerpNum(parentA.optics.edgePower, parentB.optics.edgePower, 2),
      innerGlow: lerpNum(parentA.optics.innerGlow, parentB.optics.innerGlow, 3),
      jellyWhite: lerpNum(parentA.optics.jellyWhite, parentB.optics.jellyWhite, 3),
      accentEdgeGlow: lerpNum(parentA.optics.accentEdgeGlow, parentB.optics.accentEdgeGlow, 3),
      accentEdgePower: lerpNum(parentA.optics.accentEdgePower, parentB.optics.accentEdgePower, 2),
      accentInnerGlow: lerpNum(parentA.optics.accentInnerGlow, parentB.optics.accentInnerGlow, 3),
      accentJellyWhite: lerpNum(
        parentA.optics.accentJellyWhite,
        parentB.optics.accentJellyWhite,
        3,
      ),
      shadeFloor: lerpNum(parentA.optics.shadeFloor, parentB.optics.shadeFloor, 3),
      bedShade: lerpNum(parentA.optics.bedShade, parentB.optics.bedShade, 3),
      tuftShade: lerpNum(parentA.optics.tuftShade, parentB.optics.tuftShade, 2),
    },
    tone: {
      bodyColor: lerpHex(parentA.tone.bodyColor, parentB.tone.bodyColor, ratio),
      accentColor: lerpHex(parentA.tone.accentColor, parentB.tone.accentColor, ratio),
      secondaryAccentColor: lerpHex(
        parentA.tone.secondaryAccentColor,
        parentB.tone.secondaryAccentColor,
        ratio,
      ),
      rootTone: lerpHex(parentA.tone.rootTone, parentB.tone.rootTone, ratio),
      warmTone: lerpHex(parentA.tone.warmTone, parentB.tone.warmTone, ratio),
      coolTone: lerpHex(parentA.tone.coolTone, parentB.tone.coolTone, ratio),
      dirtTone: lerpHex(parentA.tone.dirtTone, parentB.tone.dirtTone, ratio),
      backdropCenter: lerpHex(parentA.tone.backdropCenter, parentB.tone.backdropCenter, ratio),
      backdropEdge: lerpHex(parentA.tone.backdropEdge, parentB.tone.backdropEdge, ratio),
      toneRoot: lerpNum(parentA.tone.toneRoot, parentB.tone.toneRoot, 3),
      tonePatches: lerpNum(parentA.tone.tonePatches, parentB.tone.tonePatches, 3),
      tonePatchSize: lerpNum(parentA.tone.tonePatchSize, parentB.tone.tonePatchSize, 2),
      toneBuds: lerpNum(parentA.tone.toneBuds, parentB.tone.toneBuds, 3),
      toneOwn: lerpNum(parentA.tone.toneOwn, parentB.tone.toneOwn, 3),
    },
    lighting: {
      hdri: pick(parentA.lighting.hdri, parentB.lighting.hdri),
      roomTurn: lerpNum(parentA.lighting.roomTurn, parentB.lighting.roomTurn, 1),
      topLight: lerpNum(parentA.lighting.topLight, parentB.lighting.topLight, 2),
      backLight: lerpNum(parentA.lighting.backLight, parentB.lighting.backLight, 2),
      fillLight: lerpNum(parentA.lighting.fillLight, parentB.lighting.fillLight, 2),
      reflections: lerpNum(parentA.lighting.reflections, parentB.lighting.reflections, 2),
      accentTopLight: lerpNum(parentA.lighting.accentTopLight, parentB.lighting.accentTopLight, 2),
      accentBackLight: lerpNum(
        parentA.lighting.accentBackLight,
        parentB.lighting.accentBackLight,
        2,
      ),
      accentReflections: lerpNum(
        parentA.lighting.accentReflections,
        parentB.lighting.accentReflections,
        2,
      ),
      backdropGradient: lerpNum(
        parentA.lighting.backdropGradient,
        parentB.lighting.backdropGradient,
        2,
      ),
    },
    motion: {
      paused: parentA.motion.paused && parentB.motion.paused,
      turn: lerpNum(parentA.motion.turn, parentB.motion.turn, 3),
      sway: lerpNum(parentA.motion.sway, parentB.motion.sway, 3),
      wriggle: lerpNum(parentA.motion.wriggle, parentB.motion.wriggle, 3),
      wave: lerpNum(parentA.motion.wave, parentB.motion.wave, 3),
      waveSpeed: lerpNum(parentA.motion.waveSpeed, parentB.motion.waveSpeed, 3),
      wavePunch: lerpNum(parentA.motion.wavePunch, parentB.motion.wavePunch, 3),
      waveTips: lerpNum(parentA.motion.waveTips, parentB.motion.waveTips, 3),
      waveAccent: lerpNum(parentA.motion.waveAccent, parentB.motion.waveAccent, 3),
      waveFronts: lerpNum(parentA.motion.waveFronts, parentB.motion.waveFronts, 2),
      waveFade: lerpNum(parentA.motion.waveFade, parentB.motion.waveFade, 3),
      waveFrom: lerpNum(parentA.motion.waveFrom, parentB.motion.waveFrom, 1),
      waveTilt: lerpNum(parentA.motion.waveTilt, parentB.motion.waveTilt, 1),
      budWave: lerpNum(parentA.motion.budWave, parentB.motion.budWave, 3),
      budAxis: pick(parentA.motion.budAxis, parentB.motion.budAxis),
      beadWave: lerpNum(parentA.motion.beadWave, parentB.motion.beadWave, 2),
      ribbonSwim: lerpNum(parentA.motion.ribbonSwim, parentB.motion.ribbonSwim, 2),
      tumble: lerpNum(parentA.motion.tumble ?? 0.5, parentB.motion.tumble ?? 0.5, 2),
      flap: lerpNum(parentA.motion.flap ?? 0.5, parentB.motion.flap ?? 0.5, 2),
    },
    camera: {
      position: [
        lerpNum(parentA.camera.position[0], parentB.camera.position[0], 2),
        lerpNum(parentA.camera.position[1], parentB.camera.position[1], 2),
        lerpNum(parentA.camera.position[2], parentB.camera.position[2], 2),
      ],
      target: [
        lerpNum(parentA.camera.target[0], parentB.camera.target[0], 2),
        lerpNum(parentA.camera.target[1], parentB.camera.target[1], 2),
        lerpNum(parentA.camera.target[2], parentB.camera.target[2], 2),
      ],
      fov: lerpNum(parentA.camera.fov, parentB.camera.fov, 1),
      handheld: lerpNum(parentA.camera.handheld, parentB.camera.handheld, 2),
      handheldSpeed: lerpNum(parentA.camera.handheldSpeed, parentB.camera.handheldSpeed, 2),
    },
    lens: {
      focus: lerpNum(parentA.lens.focus, parentB.lens.focus, 2),
      focusDepth: lerpNum(parentA.lens.focusDepth, parentB.lens.focusDepth, 2),
      blur: lerpNum(parentA.lens.blur, parentB.lens.blur, 2),
      bloomStrength: lerpNum(parentA.lens.bloomStrength, parentB.lens.bloomStrength, 2),
      bloomSpread: lerpNum(parentA.lens.bloomSpread, parentB.lens.bloomSpread, 2),
      bloomThreshold: lerpNum(parentA.lens.bloomThreshold, parentB.lens.bloomThreshold, 2),
    },
    grade: {
      exposure: lerpNum(parentA.grade.exposure, parentB.grade.exposure, 2),
      contrast: lerpNum(parentA.grade.contrast, parentB.grade.contrast, 2),
      saturation: lerpNum(parentA.grade.saturation, parentB.grade.saturation, 2),
      warmth: lerpNum(parentA.grade.warmth, parentB.grade.warmth, 2),
      tint: lerpNum(parentA.grade.tint, parentB.grade.tint, 2),
      shadowsColor: lerpHex(parentA.grade.shadowsColor, parentB.grade.shadowsColor, ratio),
      highlightsColor: lerpHex(parentA.grade.highlightsColor, parentB.grade.highlightsColor, ratio),
      grain: lerpNum(parentA.grade.grain, parentB.grade.grain, 3),
      vignette: lerpNum(parentA.grade.vignette, parentB.grade.vignette, 2),
    },
  });
}
