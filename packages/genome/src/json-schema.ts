import { z } from 'zod';
import {
  CreatureGenomePatchSchema,
  CreatureGenomeSchema,
  GENOME_SCHEMA_VERSION,
  type CreatureArchetype,
  type ParameterUpdateKind,
} from './schema.js';

export interface MacroDialSpec {
  path: string;
  label: string;
  description: string;
  min: number;
  max: number;
  step: number;
  updateKind: ParameterUpdateKind;
}

export interface ArchetypeSpec {
  id: CreatureArchetype;
  label: string;
  summary: string;
  primaryAnatomyKeys: readonly string[];
}

export const ARCHETYPE_SPECS: readonly ArchetypeSpec[] = [
  {
    id: 'budding_colony',
    label: 'Budding Colony',
    summary: 'Organic sphere-tree cushions with domain-warped lumps, micro-beads, and forking cerata.',
    primaryAnatomyKeys: ['branches', 'depth', 'shrink', 'crown', 'oddness', 'lumps'],
  },
  {
    id: 'nudibranch_ribbon',
    label: 'Ruffled Nudibranch',
    summary: 'Undulating Catmull-Rom spine framed by multi-octave hyperbolic ruffled mantle skirts.',
    primaryAnatomyKeys: [
      'spineLength',
      'spineUndulation',
      'spineFrequency',
      'ribbonWidth',
      'mantleRuffleDepth',
      'mantleRuffleOctaves',
      'mantleRuffleFrequency',
    ],
  },
  {
    id: 'branching_coral',
    label: 'Branching Coral',
    summary: 'Recursive bifurcating calcareous or fleshy tubes terminating in swollen polyp crowns.',
    primaryAnatomyKeys: ['branchAngle', 'branchTaper', 'branchLevels', 'polypTipSwell'],
  },
  {
    id: 'segmented_colony',
    label: 'Segmented Colony',
    summary: 'Repeating axial metameric segments with bristling spicules, pleated collars, and parapodia.',
    primaryAnatomyKeys: ['segmentCount', 'segmentTaper', 'collarFrill', 'parapodiaCount'],
  },
  {
    id: 'velvet_saddle_disc',
    label: 'Velvet Saddle Disc',
    summary: 'Smooth SDF bent saddle manifold packed with relaxed velvet felt domes and curved amber rim fingers.',
    primaryAnatomyKeys: ['scale', 'oddness'],
  },
  {
    id: 'coral_velvet_cup',
    label: 'Coral Velvet Cup',
    summary: 'Smooth SDF hollow undulating cup lined with coral fingers and a packed velvet-violet knobbed rim.',
    primaryAnatomyKeys: ['scale', 'oddness'],
  },
] as const;

export const MACRO_DIAL_SPECS: readonly MacroDialSpec[] = [
  {
    path: 'macro.complexity',
    label: 'Complexity',
    description: 'Macro structural richness across branches, ruffles, or segments.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'geometry',
  },
  {
    path: 'macro.appendageDensity',
    label: 'Appendages',
    description: 'Overall coverage of tentacles, micro-beads, scales, frills, or ocelli.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'geometry',
  },
  {
    path: 'macro.translucency',
    label: 'Translucency',
    description: 'Subsurface scattering depth and gelatinous light transmission.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'uniform',
  },
  {
    path: 'macro.wetness',
    label: 'Wetness',
    description: 'Clearcoat marine film glossiness vs chalky velvety matte finish.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'uniform',
  },
  {
    path: 'macro.iridescence',
    label: 'Iridescence',
    description: 'Thin-film oil-slick interference and opalescent spectral shift.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'uniform',
  },
  {
    path: 'macro.motionEnergy',
    label: 'Motion',
    description: 'Fluid drift, travelling wave vigor, and wriggle intensity.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'uniform',
  },
  {
    path: 'macro.macroDepthOfField',
    label: 'Macro DoF',
    description: 'Shallow studio macro lens bokeh blur around the focal plane.',
    min: 0,
    max: 1,
    step: 0.01,
    updateKind: 'post',
  },
] as const;

export interface GenomeSchemaBundle {
  schemaVersion: typeof GENOME_SCHEMA_VERSION;
  genomeSchema: Record<string, unknown>;
  patchSchema: Record<string, unknown>;
  archetypes: readonly ArchetypeSpec[];
  macroDials: readonly MacroDialSpec[];
  guidance: {
    rebuildNote: string;
    lightingCalibrationNote: string;
  };
}

/**
 * Exports standard JSON Schema representations of CreatureGenome and CreatureGenomePatch
 * using Zod v4 native JSON Schema generation, enriched with semantic guidance for MCP agents.
 */
export function exportGenomeJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(CreatureGenomeSchema, {
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
}

export function exportGenomePatchJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(CreatureGenomePatchSchema, {
    target: 'draft-2020-12',
  }) as Record<string, unknown>;
}

export function getGenomeSchemaBundle(): GenomeSchemaBundle {
  return {
    schemaVersion: GENOME_SCHEMA_VERSION,
    genomeSchema: exportGenomeJsonSchema(),
    patchSchema: exportGenomePatchJsonSchema(),
    archetypes: ARCHETYPE_SPECS,
    macroDials: MACRO_DIAL_SPECS,
    guidance: {
      rebuildNote:
        'Changes to surface, optics, tone, motion, lens, grade, and tentacle shape update live via GPU uniforms (0ms). Changes to seed, archetype, anatomy, surfaceModules, or appendage counts trigger a debounced Web Worker geometry rebuild.',
      lightingCalibrationNote:
        'In light_studio mode, prefer Beer-Lambert absorption (optics.absorptionDepth, optics.tuftShade) with low edgeGlow (0.05–0.35). In abyssal_dark mode, higher edgeGlow (0.4–1.2) and sssScale (2.5–6.0) emphasize gelatinous silhouettes.',
    },
  };
}
