import { describe, expect, it } from 'vitest';
import {
  ArchetypeSchema,
  CreatureGenomeSchema,
  DEFAULT_PRESET_ID,
  GENOME_SCHEMA_VERSION,
  SPECIES_PRESETS,
  applyRevisionPatch,
  breedGenomes,
  classifyPathUpdate,
  createDefaultGenome,
  createGenomeSession,
  createRng,
  createValueNoise3D,
  decodeGenomeFromHash,
  deriveSeed,
  diffGenomes,
  encodeGenomeToHash,
  exportGenomeJsonSchema,
  getDefaultPreset,
  getGenomeSchemaBundle,
  getPresetById,
  mergeGenome,
  mulberry32,
  mutateGenome,
  redoGenomeSession,
  undoGenomeSession,
} from './index.js';

describe('@hydra/genome PRNG & noise', () => {
  it('produces identical deterministic sequences from mulberry32', () => {
    const a = mulberry32(421);
    const b = mulberry32(421);
    const seqA = Array.from({ length: 16 }, () => a());
    const seqB = Array.from({ length: 16 }, () => b());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it('derives independent deterministic sub-stream seeds', () => {
    expect(deriveSeed(421, 'beads')).toBe(deriveSeed(421, 'beads'));
    expect(deriveSeed(421, 'beads')).not.toBe(deriveSeed(421, 'tentacles'));

    const rng = createRng(deriveSeed(421, 'sphere'));
    const [x, y, z] = rng.unitSphere();
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
  });

  it('evaluates deterministic 3D lattice value noise in [0, 1]', () => {
    const n1 = createValueNoise3D(1337);
    const n2 = createValueNoise3D(1337);
    const sample = n1(1.25, -2.5, 0.75);
    expect(sample).toBe(n2(1.25, -2.5, 0.75));
    expect(sample).toBeGreaterThanOrEqual(0);
    expect(sample).toBeLessThanOrEqual(1);
  });
});

describe('@hydra/genome schema, presets, and JSON Schema export', () => {
  it('validates default genome and all curated species presets', () => {
    const defaults = createDefaultGenome();
    expect(defaults.version).toBe(GENOME_SCHEMA_VERSION);
    expect(SPECIES_PRESETS.length).toBeGreaterThanOrEqual(7);
    expect(getDefaultPreset().id).toBe(DEFAULT_PRESET_ID);

    for (const preset of SPECIES_PRESETS) {
      const parsed = CreatureGenomeSchema.parse(preset.genome);
      expect(parsed.presetId).toBe(preset.id);
      expect(getPresetById(preset.id)?.name).toBe(preset.name);
    }
  });

  it('exports valid JSON Schema with all granular groups and macro guidance', () => {
    const jsonSchema = exportGenomeJsonSchema();
    expect(jsonSchema).toHaveProperty('properties');
    const props = jsonSchema['properties'] as Record<string, unknown>;
    for (const group of [
      'archetype',
      'lightingMode',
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
    ]) {
      expect(props).toHaveProperty(group);
    }

    const bundle = getGenomeSchemaBundle();
    expect(bundle.archetypes).toHaveLength(ArchetypeSchema.options.length);
    expect(bundle.macroDials.length).toBeGreaterThanOrEqual(6);
  });
});

describe('@hydra/genome patch, diff, revisions, mutation & breeding', () => {
  it('classifies uniform vs geometry rebuild updates accurately', () => {
    const base = getDefaultPreset().genome;

    const uniformMerge = mergeGenome(base, {
      optics: { iridescence: 0.9 },
      tone: { bodyColor: '#E8432A' },
    });
    expect(uniformMerge.requiresGeometryRebuild).toBe(false);
    expect(uniformMerge.genome.tone.bodyColor).toBe('#e8432a');
    expect(classifyPathUpdate('optics.iridescence')).toBe('uniform');

    const geoMerge = mergeGenome(base, {
      anatomy: { mantleRuffleDepth: 1.4 },
    });
    expect(geoMerge.requiresGeometryRebuild).toBe(true);
    expect(geoMerge.changedPaths).toContain('anatomy.mantleRuffleDepth');

    const diff = diffGenomes(base, geoMerge.genome);
    expect(diff.requiresGeometryRebuild).toBe(true);
    expect(diff.patch.anatomy?.mantleRuffleDepth).toBe(1.4);
  });

  it('enforces optimistic revision concurrency and supports undo/redo', () => {
    const base = getDefaultPreset().genome;
    let session = createGenomeSession(base);
    expect(session.revision).toBe(1);

    const r1 = applyRevisionPatch(
      session,
      { optics: { opal: 0.95 } },
      { expectedRevision: 1, source: 'agent', note: 'Boost opalescence' },
    );
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    session = r1.session;
    expect(session.revision).toBe(2);
    expect(session.genome.optics.opal).toBe(0.95);

    const conflict = applyRevisionPatch(
      session,
      { optics: { opal: 0.1 } },
      { expectedRevision: 1, source: 'agent' },
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.error).toBe('revision_conflict');
      expect(conflict.actualRevision).toBe(2);
    }

    const undone = undoGenomeSession(session);
    expect(undone.undone).not.toBeNull();
    expect(undone.session.genome.optics.opal).toBe(base.optics.opal);

    const redone = redoGenomeSession(undone.session);
    expect(redone.redone).not.toBeNull();
    expect(redone.session.genome.optics.opal).toBe(0.95);
  });

  it('mutates and breeds deterministically within strict schema bounds', () => {
    const a = getPresetById('alabaster-nudibranch')!.genome;
    const b = getPresetById('obsidian-polyp')!.genome;

    const m1 = mutateGenome(a, { amount: 0.35, mutationSeed: 9001 });
    const m2 = mutateGenome(a, { amount: 0.35, mutationSeed: 9001 });
    expect(m1).toEqual(m2);
    expect(m1.seed).not.toBe(a.seed);

    const child1 = breedGenomes(a, b, { ratio: 0.5, breedSeed: 777 });
    const child2 = breedGenomes(a, b, { ratio: 0.5, breedSeed: 777 });
    expect(child1).toEqual(child2);
    expect(() => CreatureGenomeSchema.parse(child1)).not.toThrow();
  });
});

describe('@hydra/genome URL hash codec', () => {
  it('round-trips a preset with compact diff hash and handles malformed input safely', () => {
    const preset = getPresetById('cobalt-cushion')!.genome;
    const tweaked = mergeGenome(preset, {
      seed: 7777,
      optics: { iridescence: 0.82 },
    }).genome;

    const hash = encodeGenomeToHash(tweaked);
    expect(hash.startsWith('#g=v1.')).toBe(true);
    expect(hash.length).toBeLessThan(180);

    const decoded = decodeGenomeFromHash(hash);
    expect(decoded).toEqual(tweaked);

    expect(decodeGenomeFromHash('')).toBeNull();
    expect(decodeGenomeFromHash('#invalid')).toBeNull();
    expect(decodeGenomeFromHash('#g=v1.not-valid-base64!!!')).toBeNull();
  });
});
