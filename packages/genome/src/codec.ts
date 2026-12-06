import { diffGenomes, mergeGenome } from './patch.js';
import { getDefaultPreset, getPresetById } from './presets.js';
import {
  CreatureGenomePatchSchema,
  GENOME_SCHEMA_VERSION,
  createDefaultGenome,
  type CreatureGenome,
  type CreatureGenomePatch,
} from './schema.js';

const HASH_PREFIX = 'g=v1.';

interface CompactHashEnvelope {
  v: typeof GENOME_SCHEMA_VERSION;
  p?: string;
  d?: CreatureGenomePatch;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(encoded: string): Uint8Array {
  const padded =
    encoded.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((encoded.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Encodes a CreatureGenome into a compact shareable URL hash string (`#g=v1.<base64url>`).
 * Stores only the minimal diff against the matching preset (or default genome) so links stay short.
 */
export function encodeGenomeToHash(genome: CreatureGenome): string {
  const matchedPreset = genome.presetId ? getPresetById(genome.presetId) : undefined;
  const base = matchedPreset ? matchedPreset.genome : createDefaultGenome();
  const { patch, changedPaths } = diffGenomes(base, genome);

  const envelope: CompactHashEnvelope = {
    v: GENOME_SCHEMA_VERSION,
    ...(matchedPreset ? { p: matchedPreset.id } : {}),
    ...(changedPaths.length > 0 ? { d: patch } : {}),
  };

  const json = JSON.stringify(envelope);
  const bytes = new TextEncoder().encode(json);
  return `#${HASH_PREFIX}${bytesToBase64Url(bytes)}`;
}

/**
 * Decodes a `#g=v1.<base64url>` URL hash back into a validated CreatureGenome.
 * Returns null if the hash is absent, malformed, or fails schema validation.
 */
export function decodeGenomeFromHash(hash: string): CreatureGenome | null {
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!trimmed.startsWith(HASH_PREFIX)) {
    return null;
  }

  const payload = trimmed.slice(HASH_PREFIX.length);
  if (!payload) return null;

  try {
    const bytes = base64UrlToBytes(payload);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Partial<CompactHashEnvelope>;

    if (parsed.v !== GENOME_SCHEMA_VERSION) {
      return null;
    }

    const base = parsed.p
      ? (getPresetById(parsed.p)?.genome ?? getDefaultPreset().genome)
      : createDefaultGenome();

    if (!parsed.d) {
      return base;
    }

    const validatedPatch = CreatureGenomePatchSchema.parse(parsed.d);
    return mergeGenome(base, validatedPatch).genome;
  } catch {
    return null;
  }
}
