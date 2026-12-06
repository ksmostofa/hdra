import { createRng, createValueNoise3D, deriveSeed } from '@hydra/genome';
import * as THREE from 'three';
import {
  evalSdfCavityAO,
  evalSdfNormal,
  type OrganBodySpec,
  type SurfaceNetsMesh,
} from './sdf.js';

export interface PackedUnitLayer {
  count: number;
  /** vec4: xyz seated root position, w unit radius */
  posRad: Float32Array;
  /** vec4: xyz surface outward normal, w baked exact neighbor+cavity AO [0.06..1.0] */
  normalAo: Float32Array;
  /** vec4: xyz tangent flow direction, w paletteMix [0..1] (0=recessed dark, 1=proud accent) */
  flowMix: Float32Array;
  /** vec4: xyz bent normal (nudged away from occluders), w deterministic personality seed [0..1] */
  bentSeed: Float32Array;
}

export interface PackLayerOptions {
  seed: number;
  /** Target maximum units across primary + filler passes */
  maxUnits: number;
  /** Radius relative to local body radius: [minFrac, maxFrac] for primary domes */
  primaryRadiusFrac: [number, number];
  /** Radius relative to local body radius: [minFrac, maxFrac] for interstitial dark pebbles */
  fillerRadiusFrac: [number, number];
  /** Tightness factor (< 1 allows tight kissing contact, > 1 leaves spacing). Default 0.95 */
  tightness?: number;
  /** How deeply units seat into the base body (fraction of radius). Default 0.24 */
  embedFraction?: number;
  /** Number of tangent-plane relaxation passes with SDF re-projection. Default 2 */
  relaxPasses?: number;
  /** Optional anatomical gate: return false to skip placing a dome at this point */
  zoneFilter?: (pos: THREE.Vector3, norm: THREE.Vector3, rimDist: number, crestBelly: number) => boolean;
  /** Optional proud-vs-recessed color bias [0..1] (higher = more vibrant proud domes) */
  proudBias?: (pos: THREE.Vector3, norm: THREE.Vector3, rimDist: number, crestBelly: number) => number;
}

interface PlacedUnit {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  flow: THREE.Vector3;
  bent: THREE.Vector3;
  radius: number;
  localRadius: number;
  paletteMix: number;
  seed: number;
  bakedAO: number;
  isPrimary: boolean;
}

class VariableRadiusGrid {
  private readonly invCellSize: number;
  private readonly tableMask = 16383;
  private readonly head = new Int32Array(16384);
  private next: Int32Array;
  private keys: Int32Array;
  private vals: Int32Array;
  private count = 0;

  constructor(cellSize: number, initialCap = 4096) {
    this.invCellSize = 1 / Math.max(cellSize, 1e-3);
    this.head.fill(-1);
    this.next = new Int32Array(initialCap);
    this.keys = new Int32Array(initialCap);
    this.vals = new Int32Array(initialCap);
  }

  clear(): void {
    this.head.fill(-1);
    this.count = 0;
  }

  insert(val: number, p: THREE.Vector3): void {
    const idx = this.count++;
    if (idx >= this.next.length) {
      const cap = this.next.length * 2;
      const nNext = new Int32Array(cap);
      nNext.set(this.next);
      this.next = nNext;
      const nKeys = new Int32Array(cap);
      nKeys.set(this.keys);
      this.keys = nKeys;
      const nVals = new Int32Array(cap);
      nVals.set(this.vals);
      this.vals = nVals;
    }
    const cx = Math.floor(p.x * this.invCellSize) + 512;
    const cy = Math.floor(p.y * this.invCellSize) + 512;
    const cz = Math.floor(p.z * this.invCellSize) + 512;
    const bucket =
      (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) &
      this.tableMask;
    this.keys[idx] = ((cx & 0x3ff) << 20) | ((cy & 0x3ff) << 10) | (cz & 0x3ff);
    this.vals[idx] = val;
    this.next[idx] = this.head[bucket]!;
    this.head[bucket] = idx;
  }

  queryIndices(p: THREE.Vector3, searchRad: number, out: number[]): void {
    out.length = 0;
    const inv = this.invCellSize;
    const span = Math.max(1, Math.ceil(searchRad * inv));
    const cx = Math.floor(p.x * inv) + 512;
    const cy = Math.floor(p.y * inv) + 512;
    const cz = Math.floor(p.z * inv) + 512;
    const head = this.head;
    const next = this.next;
    const keys = this.keys;
    const vals = this.vals;
    const mask = this.tableMask;
    for (let dx = -span; dx <= span; dx++) {
      const gx = cx + dx;
      const hx = Math.imul(gx, 73856093);
      const kx = (gx & 0x3ff) << 20;
      for (let dy = -span; dy <= span; dy++) {
        const gy = cy + dy;
        const hxy = hx ^ Math.imul(gy, 19349663);
        const kxy = kx | ((gy & 0x3ff) << 10);
        for (let dz = -span; dz <= span; dz++) {
          const gz = cz + dz;
          const bucket = (hxy ^ Math.imul(gz, 83492791)) & mask;
          let idx = head[bucket]!;
          if (idx === -1) continue;
          const k = kxy | (gz & 0x3ff);
          while (idx !== -1) {
            if (keys[idx] === k) out.push(vals[idx]!);
            idx = next[idx]!;
          }
        }
      }
    }
  }
}

/**
 * Area-weighted variable-radius triangle-mesh sampler + tangent relaxation + exact baked contact occlusion.
 */
export function packUnitsOnSurface(
  mesh: SurfaceNetsMesh,
  bodySpec: OrganBodySpec,
  options: PackLayerOptions,
): PackedUnitLayer {
  const rng = createRng(deriveSeed(options.seed, 'organ-pack'));
  const patchNoise = createValueNoise3D(deriveSeed(options.seed, 'organ-patch'));
  const sizeNoise = createValueNoise3D(deriveSeed(options.seed, 'organ-size'));

  const tightness = options.tightness ?? 0.94;
  const embedFraction = options.embedFraction ?? 0.24;
  const relaxPasses = options.relaxPasses ?? 2;

  // 1. Build cumulative triangle area CDF for exact uniform surface sampling
  const triCount = mesh.triangleCount;
  const cdf = new Float64Array(triCount);
  const posArr = mesh.position;
  const normArr = mesh.normal;
  const flowArr = mesh.flow;
  const zoneArr = mesh.zones;
  const idxArr = mesh.index;

  let totalArea = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idxArr[t * 3]! * 3;
    const i1 = idxArr[t * 3 + 1]! * 3;
    const i2 = idxArr[t * 3 + 2]! * 3;
    const ax = posArr[i1]! - posArr[i0]!;
    const ay = posArr[i1 + 1]! - posArr[i0 + 1]!;
    const az = posArr[i1 + 2]! - posArr[i0 + 2]!;
    const bx = posArr[i2]! - posArr[i0]!;
    const by = posArr[i2 + 1]! - posArr[i0 + 1]!;
    const bz = posArr[i2 + 2]! - posArr[i0 + 2]!;
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    totalArea += 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
    cdf[t] = totalArea;
  }

  const sampleTrianglePoint = (
    outPos: THREE.Vector3,
    outNorm: THREE.Vector3,
    outFlow: THREE.Vector3,
  ): { localRadius: number; height: number; crestBelly: number; rimDist: number } => {
    const target = rng.next() * totalArea;
    let lo = 0;
    let hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid]! < target) lo = mid + 1;
      else hi = mid;
    }
    const v0 = idxArr[lo * 3]!;
    const v1 = idxArr[lo * 3 + 1]!;
    const v2 = idxArr[lo * 3 + 2]!;

    let u = rng.next();
    let v = rng.next();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;

    const p0 = v0 * 3;
    const p1 = v1 * 3;
    const p2 = v2 * 3;
    outPos.set(
      posArr[p0]! * w + posArr[p1]! * u + posArr[p2]! * v,
      posArr[p0 + 1]! * w + posArr[p1 + 1]! * u + posArr[p2 + 1]! * v,
      posArr[p0 + 2]! * w + posArr[p1 + 2]! * u + posArr[p2 + 2]! * v,
    );
    outNorm
      .set(
        normArr[p0]! * w + normArr[p1]! * u + normArr[p2]! * v,
        normArr[p0 + 1]! * w + normArr[p1 + 1]! * u + normArr[p2 + 1]! * v,
        normArr[p0 + 2]! * w + normArr[p1 + 2]! * u + normArr[p2 + 2]! * v,
      )
      .normalize();
    outFlow
      .set(
        flowArr[p0]! * w + flowArr[p1]! * u + flowArr[p2]! * v,
        flowArr[p0 + 1]! * w + flowArr[p1 + 1]! * u + flowArr[p2 + 1]! * v,
        flowArr[p0 + 2]! * w + flowArr[p1 + 2]! * u + flowArr[p2 + 2]! * v,
      )
      .normalize();

    const z0 = v0 * 4;
    const z1 = v1 * 4;
    const z2 = v2 * 4;
    const rimDist = zoneArr[z0]! * w + zoneArr[z1]! * u + zoneArr[z2]! * v;
    const crestBelly = zoneArr[z0 + 1]! * w + zoneArr[z1 + 1]! * u + zoneArr[z2 + 1]! * v;
    const height = zoneArr[z0 + 2]! * w + zoneArr[z1 + 2]! * u + zoneArr[z2 + 2]! * v;
    const localRadius = zoneArr[z0 + 3]! * w + zoneArr[z1 + 3]! * u + zoneArr[z2 + 3]! * v;
    return { localRadius, height, crestBelly, rimDist };
  };

  const units: PlacedUnit[] = [];
  const maxRadEst = options.primaryRadiusFrac[1] * 1.15;
  const grid = new VariableRadiusGrid(Math.max(0.04, maxRadEst * 1.6));
  const neighbors: number[] = [];

  const candPos = new THREE.Vector3();
  const candNorm = new THREE.Vector3();
  const candFlow = new THREE.Vector3();

  const tryPlace = (
    rMinFrac: number,
    rMaxFrac: number,
    isPrimary: boolean,
    maxAttempts: number,
    budgetCap: number,
  ) => {
    for (let attempt = 0; attempt < maxAttempts && units.length < budgetCap; attempt++) {
      const { localRadius, height, crestBelly, rimDist } = sampleTrianglePoint(candPos, candNorm, candFlow);
      if (options.zoneFilter && !options.zoneFilter(candPos, candNorm, rimDist, crestBelly)) {
        continue;
      }

      // Organic spatial size gradient: slightly larger sculpted domes toward upper/outer swell
      const nSize = sizeNoise(candPos.x * 2.4, candPos.y * 2.4, candPos.z * 2.4);
      const gradT = Math.max(0, Math.min(1, nSize * 0.55 + height * 0.3 + rng.next() * 0.35));
      const radius = (rMinFrac + (rMaxFrac - rMinFrac) * gradT) * localRadius;

      // Variable-radius collision test against all nearby placed units
      grid.queryIndices(candPos, radius + maxRadEst, neighbors);
      let blocked = false;
      for (let k = 0; k < neighbors.length; k++) {
        const other = units[neighbors[k]!]!;
        const minSep = (radius + other.radius) * tightness;
        const dx = candPos.x - other.pos.x;
        const dy = candPos.y - other.pos.y;
        const dz = candPos.z - other.pos.z;
        if (dx * dx + dy * dy + dz * dz < minSep * minSep) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      // Organic patch + anatomical-zone palette mix
      const nPatch = patchNoise(candPos.x * 3.1, candPos.y * 3.1, candPos.z * 3.1);
      const zoneBias = options.proudBias
        ? options.proudBias(candPos, candNorm, rimDist, crestBelly)
        : 0.56;
      let paletteMix: number;
      if (isPrimary) {
        const probProud = Math.max(0.05, Math.min(0.96, zoneBias + (nPatch - 0.5) * 0.42));
        paletteMix = rng.next() < probProud ? 0.65 + rng.next() * 0.35 : 0.04 + rng.next() * 0.2;
      } else {
        paletteMix = rng.next() < zoneBias * 0.28 ? 0.55 + rng.next() * 0.25 : rng.next() * 0.16;
      }

      const idx = units.length;
      units.push({
        pos: candPos.clone(),
        normal: candNorm.clone(),
        flow: candFlow.clone(),
        bent: candNorm.clone(),
        radius,
        localRadius,
        paletteMix,
        seed: rng.next(),
        bakedAO: 1,
        isPrimary,
      });
      grid.insert(idx, candPos);
    }
  };

  // Pass A: Pack primary variable-radius sculpted domes tightly across the entire manifold
  const primaryCap = Math.floor(options.maxUnits * 0.66);
  tryPlace(
    options.primaryRadiusFrac[0],
    options.primaryRadiusFrac[1],
    true,
    primaryCap * 22,
    primaryCap,
  );

  // Pass B: Pack smaller interstitial dark pebbles into every gap between primary domes
  tryPlace(
    options.fillerRadiusFrac[0],
    options.fillerRadiusFrac[1],
    false,
    (options.maxUnits - units.length) * 24,
    options.maxUnits,
  );

  // 2. Surface-Projected Tangent Relaxation (eliminates clumps & closes unnatural gaps!)
  const disp = new THREE.Vector3();
  const delta = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (let pass = 0; pass < relaxPasses; pass++) {
    grid.clear();
    for (let i = 0; i < units.length; i++) grid.insert(i, units[i]!.pos);

    const stepStrength = 0.36 * (1 - pass / (relaxPasses + 1));
    for (let i = 0; i < units.length; i++) {
      const u = units[i]!;
      disp.set(0, 0, 0);
      grid.queryIndices(u.pos, u.radius + maxRadEst * 1.35, neighbors);

      for (let k = 0; k < neighbors.length; k++) {
        const j = neighbors[k]!;
        if (j === i) continue;
        const o = units[j]!;
        delta.subVectors(u.pos, o.pos);
        const dist = delta.length();
        if (dist < 1e-5) continue;
        const targetSep = (u.radius + o.radius) * tightness;
        if (dist < targetSep) {
          // Strong repulsion if overlapping
          const push = (targetSep - dist) / targetSep;
          disp.addScaledVector(delta, (push / dist) * u.radius * 0.9);
        } else if (dist < targetSep * 1.32) {
          // Gentle cohesion to close loose gaps into organic honeycomb contact
          const pull = (dist - targetSep) / (targetSep * 0.32);
          disp.addScaledVector(delta, -(pull * 0.045 * u.radius) / dist);
        }
      }

      // Project displacement strictly onto local surface tangent plane
      disp.addScaledVector(u.normal, -disp.dot(u.normal));
      u.pos.addScaledVector(disp, stepStrength);

      // Re-project cleanly back onto exact SDF=0 isosurface and refresh analytical normal
      const d = bodySpec.sdf(u.pos.x, u.pos.y, u.pos.z);
      evalSdfNormal(bodySpec.sdf, u.pos.x, u.pos.y, u.pos.z, tmpN, 0.0025);
      u.pos.addScaledVector(tmpN, -d);
      u.normal.copy(tmpN);
      // Keep flow tangent orthogonal to refreshed normal
      u.flow.addScaledVector(u.normal, -u.flow.dot(u.normal)).normalize();
    }
  }

  // 3. Exact Baked Neighbor + Body Contact Occlusion & Bent Normals (0ms runtime GPU cost!)
  grid.clear();
  for (let i = 0; i < units.length; i++) grid.insert(i, units[i]!.pos);

  const dir = new THREE.Vector3();
  const bentAcc = new THREE.Vector3();
  const domeCenter = new THREE.Vector3();
  const oCenter = new THREE.Vector3();

  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    // Evaluate occlusion from center of seated dome (zero GC allocation)
    domeCenter.copy(u.pos).addScaledVector(u.normal, u.radius * (0.65 - embedFraction));
    grid.queryIndices(u.pos, u.radius * 3.4 + maxRadEst, neighbors);

    let occSum = 0;
    bentAcc.copy(u.normal).multiplyScalar(1.35);

    for (let k = 0; k < neighbors.length; k++) {
      const j = neighbors[k]!;
      if (j === i) continue;
      const o = units[j]!;
      oCenter.copy(o.pos).addScaledVector(o.normal, o.radius * (0.65 - embedFraction));
      dir.subVectors(oCenter, domeCenter);
      const dist = dir.length();
      if (dist < 1e-4) continue;
      dir.divideScalar(dist);

      // Exact spherical cap solid angle fraction blocked by neighbor o
      const sinA = Math.min(0.995, o.radius / Math.max(dist, o.radius + 1e-4));
      const solidFrac = 1.0 - Math.sqrt(1.0 - sinA * sinA);

      // Neighbors standing higher or right beside unit u cast strong crevice occlusion
      const elev = dir.dot(u.normal);
      const hemiWeight = Math.max(0, Math.min(1, (elev + 0.55) / 1.15));
      // Larger neighbors towering over smaller interstitial pebbles occlude much harder!
      const heightRatio = Math.min(2.2, o.radius / Math.max(u.radius, 1e-4));
      const contribution = solidFrac * hemiWeight * (0.65 + 0.55 * heightRatio);
      occSum += contribution;

      // Nudge bent normal away from nearby occluders
      bentAcc.addScaledVector(dir, -contribution * 0.55);
    }

    const neighborAO = Math.exp(-occSum * 1.45);
    const bodyCavityAO = evalSdfCavityAO(bodySpec.sdf, u.pos, u.normal, u.radius * 4.5);
    // Smaller interstitial pebbles sit deeper in the dark bed between proud domes
    const depthBoost = u.isPrimary ? 1.0 : 0.72;
    u.bakedAO = Math.max(0.06, Math.min(1.0, neighborAO * bodyCavityAO * depthBoost));
    u.bent.copy(bentAcc).normalize();
  }

  // 4. Pack into flat transferable Float32Arrays (with slight body embedding so zero units float!)
  const count = units.length;
  const posRad = new Float32Array(count * 4);
  const normalAo = new Float32Array(count * 4);
  const flowMix = new Float32Array(count * 4);
  const bentSeed = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const u = units[i]!;
    const i4 = i * 4;
    // Embed root slightly inside smooth SDF body so every unit merges organically into dark bed
    const embed = u.radius * embedFraction;
    posRad[i4] = u.pos.x - u.normal.x * embed;
    posRad[i4 + 1] = u.pos.y - u.normal.y * embed;
    posRad[i4 + 2] = u.pos.z - u.normal.z * embed;
    posRad[i4 + 3] = u.radius;

    normalAo[i4] = u.normal.x;
    normalAo[i4 + 1] = u.normal.y;
    normalAo[i4 + 2] = u.normal.z;
    normalAo[i4 + 3] = u.bakedAO;

    flowMix[i4] = u.flow.x;
    flowMix[i4 + 1] = u.flow.y;
    flowMix[i4 + 2] = u.flow.z;
    flowMix[i4 + 3] = u.paletteMix;

    bentSeed[i4] = u.bent.x;
    bentSeed[i4 + 1] = u.bent.y;
    bentSeed[i4 + 2] = u.bent.z;
    bentSeed[i4 + 3] = u.seed;
  }

  return { count, posRad, normalAo, flowMix, bentSeed };
}
