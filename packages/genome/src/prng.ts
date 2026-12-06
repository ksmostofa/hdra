/**
 * Deterministic PRNG and procedural noise primitives shared across
 * genome mutations, worker geometry generation, and tests.
 */

export interface SeededRng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Returns true with probability p in [0, 1]. */
  chance(p: number): boolean;
  /** Picks a deterministic item from a non-empty readonly array. */
  pick<T>(items: readonly T[]): T;
  /** Approximate standard normal via Box-Muller transform. */
  gaussian(): number;
  /** Uniform random point on the unit sphere [x, y, z]. */
  unitSphere(): [number, number, number];
}

/**
 * Mulberry32 deterministic 32-bit PRNG.
 * Produces identical sequences across JS engines, browsers, and Web Workers.
 */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * FNV-1a 32-bit string hash for deriving numeric seeds from labels/salts.
 */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Derives an independent sub-stream seed from a base seed and salt.
 */
export function deriveSeed(baseSeed: number, salt: number | string): number {
  const saltNum = typeof salt === 'string' ? hashString(salt) : salt | 0;
  let mixed = (baseSeed | 0) ^ Math.imul(saltNum, 0x9e3779b1);
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85ebca6b);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
  return (mixed ^ (mixed >>> 16)) >>> 0;
}

/**
 * Wraps mulberry32 with ergonomic deterministic sampling methods.
 */
export function createRng(seed: number): SeededRng {
  const next = mulberry32(seed);
  return {
    next,
    range(min: number, max: number): number {
      return min + (max - min) * next();
    },
    int(min: number, max: number): number {
      const lo = Math.ceil(min);
      const hi = Math.floor(max);
      return lo + Math.floor(next() * (hi - lo + 1));
    },
    chance(p: number): boolean {
      return next() < p;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('Cannot pick from an empty array');
      }
      const idx = Math.floor(next() * items.length);
      return items[idx] as T;
    },
    gaussian(): number {
      const u1 = Math.max(next(), 1e-12);
      const u2 = next();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    },
    unitSphere(): [number, number, number] {
      const y = next() * 2 - 1;
      const theta = next() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      return [r * Math.cos(theta), y, r * Math.sin(theta)];
    },
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic 3D lattice value noise returning values in [0, 1].
 */
export function createValueNoise3D(seed: number): (x: number, y: number, z: number) => number {
  const seedInt = seed | 0;
  const hashLattice = (ix: number, iy: number, iz: number): number => {
    let h =
      Math.imul(ix, 374761393) ^
      Math.imul(iy, 668265263) ^
      Math.imul(iz, 0x4bf19f61) ^
      seedInt;
    h = Math.imul(h ^ (h >>> 13), 0x41c64e6d);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  const fade = (t: number) => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  return (x: number, y: number, z: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = fade(x - ix);
    const fy = fade(y - iy);
    const fz = fade(z - iz);

    const mixX = (dy: number, dz: number) =>
      lerp(hashLattice(ix, iy + dy, iz + dz), hashLattice(ix + 1, iy + dy, iz + dz), fx);

    const value = lerp(
      lerp(mixX(0, 0), mixX(1, 0), fy),
      lerp(mixX(0, 1), mixX(1, 1), fy),
      fz,
    );

    return smoothstep(0.25, 0.75, value);
  };
}
