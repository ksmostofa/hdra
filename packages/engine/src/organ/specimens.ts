import { createRng, createValueNoise3D, deriveSeed } from '@hydra/genome';
import * as THREE from 'three';
import {
  evalSdfNormal,
  extractSurfaceNets,
  organicUndulation,
  sdEllipsoid,
  smax,
  type OrganBodySpec,
  type SdfEvaluator,
  type SurfaceNetsMesh,
} from './sdf.js';
import { packUnitsOnSurface, type PackedUnitLayer } from './packer.js';

export type OrganSpecimenKind = 'velvet_saddle_disc' | 'coral_velvet_cup';

export interface OrganGeometryBuffers {
  kind: OrganSpecimenKind;
  body: SurfaceNetsMesh;
  /** Primary packed tactile felt/silicone domes with baked neighbor/body contact occlusion */
  domes: PackedUnitLayer;
  /** Secondary sculpted curved fingers along anatomical zone (saddle rim palisade or coral inner curtain) */
  fingers: PackedUnitLayer;
  stats: {
    bodyVertices: number;
    domeCount: number;
    fingerCount: number;
    buildMs: number;
  };
}

// ---------------------------------------------------------------------------
// Target 2 / Target 1: Bent Velvet-Blue Saddle Disc with Curved Amber Palisade
// ---------------------------------------------------------------------------
function createVelvetSaddleDiscSpec(seed: number): OrganBodySpec {
  const R = 1.06;

  const sdf: SdfEvaluator = (x, y, z) => {
    // Graceful Target-2 saddle sweep along X with deep hemispherical dark-velvet belly underneath
    const bendY = 0.34 * (x * x - 0.25 * z * z) - 0.04;
    const localY = y - bendY;

    const ang = Math.atan2(z, x);
    const rimWave =
      Math.sin(ang * 3 + seed * 0.7) * 0.048 +
      Math.cos(ang * 5 - seed * 1.1) * 0.022;
    const hx = x * 0.9;
    const hz = z * 1.1;
    const rHoriz = Math.sqrt(hx * hx + hz * hz);
    const effectiveR = R + rimWave;

    const normR = Math.min(1.0, rHoriz / Math.max(effectiveR, 0.2));
    const bellyDepth = 0.62 * Math.sqrt(Math.max(0.02, 1.0 - normR * normR * 0.88));
    const topThickness = 0.13;
    const midY = -0.5 * (bellyDepth - topThickness);
    const halfThick = 0.5 * (bellyDepth + topThickness);

    const rimRadius = 0.13;
    const qx = Math.max(0, rHoriz - (effectiveR - rimRadius));
    const qy = Math.max(0, Math.abs(localY - midY) - Math.max(0.02, halfThick - rimRadius));
    const dDisc = Math.sqrt(qx * qx + qy * qy) - rimRadius;

    const undul = organicUndulation(x * 1.15, y * 1.15, z * 1.15, seed) * 0.028;
    return dDisc + undul;
  };

  return {
    id: 'velvet_saddle_disc',
    bounds: 1.42,
    resolution: 40,
    sdf,
    evalZones(p, n, out) {
      const px92 = p.x * 0.92;
      const pz108 = p.z * 1.08;
      const rHoriz = Math.sqrt(px92 * px92 + pz108 * pz108);
      // rimDist = 1 strictly along the outer saddle lip, 0 at center belly/scoop
      out.rimDist = Math.max(0, Math.min(1, (rHoriz - 0.58) / 0.48));
      out.crestBelly = Math.max(-1, Math.min(1, n.y));
      out.height = Math.max(0, Math.min(1, (p.y + 0.65) / 1.25));
      out.localRadius = 0.92;
      // Clean outward radial tangent so amber rim fingers arch outward & over in parallel rows!
      const radLen = Math.sqrt(p.x * p.x + p.z * p.z) || 1;
      out.flow.set(p.x / radLen, 0.15, p.z / radLen);
    },
  };
}

// ---------------------------------------------------------------------------
// Target 6 (Left): Tilted Hollow Velvet Cup — Dark Throat, Coral Inner Curtain, Violet Outer Crown
// ---------------------------------------------------------------------------
function createCoralVelvetCupSpec(seed: number): OrganBodySpec {
  // Oblique 3/4 forward tilt (~46 deg) so camera sees the sculptural kidney-oval open throat (Target 6-Left!)
  const tilt = 0.8;
  const cT = Math.cos(tilt);
  const sT = Math.sin(tilt);

  const toLocal = (x: number, y: number, z: number): [number, number, number] => [
    x,
    y * cT + z * sT,
    -y * sT + z * cT,
  ];

  const rimHeightAt = (lx: number, lz: number): number => {
    const ang = Math.atan2(lz, lx);
    return (
      0.18 +
      Math.sin(ang * 2 + seed * 0.5) * 0.14 +
      Math.cos(ang * 3 - seed * 1.1) * 0.08 -
      Math.max(0, lz) * 0.16
    );
  };

  const sdf: SdfEvaluator = (x, y, z) => {
    const [lx, ly, lz] = toLocal(x, y, z);
    const rimH = rimHeightAt(lx, lz);

    // Subtle organic elliptical/kidney cross-section (wider horizontally, tucked slightly in front)
    const dOuter = sdEllipsoid(lx * 0.9, ly + 0.12, lz * 1.08, 0.96, 0.88, 0.92);
    const dInner = sdEllipsoid(lx * 0.92, ly - 0.16, lz * 1.08, 0.68, 0.78, 0.66);
    const dCutMouth = ly - rimH;

    const cupWall = smax(dOuter, -dInner, 0.16);
    const openCup = smax(cupWall, dCutMouth, 0.14);
    const undul = organicUndulation(x * 1.25, y * 1.25, z * 1.25, seed) * 0.028;
    return openCup + undul;
  };

  return {
    id: 'coral_velvet_cup',
    bounds: 1.32,
    resolution: 40,
    sdf,
    evalZones(p, n, out) {
      const [lx, ly, lz] = toLocal(p.x, p.y, p.z);
      const [nlx, nly, nlz] = toLocal(n.x, n.y, n.z);
      const rimH = rimHeightAt(lx, lz);
      const rRad = Math.sqrt(lx * lx + lz * lz) || 1;
      // Positive on exterior shell, negative on interior bowl wall!
      const radialSign = (lx * nlx + lz * nlz) / rRad;

      const distToRim = Math.abs(ly - rimH);
      out.rimDist = Math.max(0, Math.min(1, 1.0 - distToRim / 0.42));
      // crestBelly: +1 on outer violet crown & exterior, -1 inside hollow coral throat!
      out.crestBelly = Math.max(-1, Math.min(1, radialSign * 1.35));
      out.height = Math.max(0, Math.min(1, (ly + 0.85) / 1.2));
      out.localRadius = 0.86;

      // In cup local coords, coral inner fingers sweep cleanly UP toward open mouth (+ly) and slightly outward!
      const flx = (lx / rRad) * 0.35;
      const fly = 0.94;
      const flz = (lz / rRad) * 0.35;
      // Transform local flow back to world space (transpose of tilt rotation)
      out.flow.set(
        flx,
        fly * cT - flz * sT,
        fly * sT + flz * cT,
      );
      // Avoid unused warning on nly
      void nly;
    },
  };
}

/**
 * Packs a dense, orderly curved finger palisade strictly along the target anatomical zone:
 * - velvet_saddle_disc: tight shoulder-to-shoulder curved smoky-amber comb along the outer saddle rim
 * - coral_velvet_cup: dense velvety coral-vermilion inner curtain lining the cup throat & mouth lip
 */
function packZoneFingers(
  mesh: SurfaceNetsMesh,
  bodySpec: OrganBodySpec,
  kind: OrganSpecimenKind,
  seed: number,
  maxFingers: number,
): PackedUnitLayer {
  const rng = createRng(deriveSeed(seed, 'organ-fingers'));
  const patchNoise = createValueNoise3D(deriveSeed(seed, 'finger-var'));

  const triCount = mesh.triangleCount;
  const posArr = mesh.position;
  const normArr = mesh.normal;
  const flowArr = mesh.flow;
  const zoneArr = mesh.zones;
  const idxArr = mesh.index;

  // Build eligible triangle list up front so sampling is 10x faster and 100% dense!
  const eligibleTris: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const v0 = idxArr[t * 3]!;
    const v1 = idxArr[t * 3 + 1]!;
    const v2 = idxArr[t * 3 + 2]!;
    const z0 = v0 * 4;
    const z1 = v1 * 4;
    const z2 = v2 * 4;
    const rimDist = (zoneArr[z0]! + zoneArr[z1]! + zoneArr[z2]!) / 3;
    const crestBelly = (zoneArr[z0 + 1]! + zoneArr[z1 + 1]! + zoneArr[z2 + 1]!) / 3;
    const height = (zoneArr[z0 + 2]! + zoneArr[z1 + 2]! + zoneArr[z2 + 2]!) / 3;

    if (kind === 'velvet_saddle_disc') {
      // Strictly the curved upper & outer saddle rim lip (zero stray fingers on lower belly!)
      if (rimDist >= 0.7 && crestBelly >= -0.2) {
        eligibleTris.push(t);
      }
    } else {
      // Coral Velvet Cup: strictly the inner throat & curving mouth lip (Target 6-Left!)
      if (crestBelly <= 0.12 && height >= 0.36) {
        eligibleTris.push(t);
      }
    }
  }

  interface FingerUnit {
    pos: THREE.Vector3;
    normal: THREE.Vector3;
    flow: THREE.Vector3;
    radius: number;
    mixVal: number;
    seed: number;
  }

  const placed: FingerUnit[] = [];
  if (eligibleTris.length === 0) {
    return {
      count: 0,
      posRad: new Float32Array(0),
      normalAo: new Float32Array(0),
      flowMix: new Float32Array(0),
      bentSeed: new Float32Array(0),
    };
  }

  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const f = new THREE.Vector3();
  const zTmp = {
    rimDist: 0,
    crestBelly: 0,
    height: 0.5,
    localRadius: 1,
    flow: new THREE.Vector3(),
  };

  const baseRadMin = kind === 'velvet_saddle_disc' ? 0.017 : 0.025;
  const baseRadMax = kind === 'velvet_saddle_disc' ? 0.024 : 0.035;
  const cellSize = baseRadMax * 2.2;
  const cells = new Map<number, number[]>();
  const coord = (v: number) => Math.floor(v / cellSize) + 512;
  const key = (x: number, y: number, z: number) => x + 1024 * (y + 1024 * z);

  const hasRoom = (cand: THREE.Vector3, minSep: number): boolean => {
    const cx = coord(cand.x);
    const cy = coord(cand.y);
    const cz = coord(cand.z);
    const sepSq = minSep * minSep;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const arr = cells.get(key(cx + dx, cy + dy, cz + dz));
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            if (placed[arr[i]!]!.pos.distanceToSquared(cand) < sepSq) return false;
          }
        }
      }
    }
    return true;
  };

  const maxAttempts = maxFingers * 28;
  for (let attempt = 0; attempt < maxAttempts && placed.length < maxFingers; attempt++) {
    const t = eligibleTris[Math.floor(rng.next() * eligibleTris.length)]!;
    const v0 = idxArr[t * 3]!;
    const v1 = idxArr[t * 3 + 1]!;
    const v2 = idxArr[t * 3 + 2]!;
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
    p.set(
      posArr[p0]! * w + posArr[p1]! * u + posArr[p2]! * v,
      posArr[p0 + 1]! * w + posArr[p1 + 1]! * u + posArr[p2 + 1]! * v,
      posArr[p0 + 2]! * w + posArr[p1 + 2]! * u + posArr[p2 + 2]! * v,
    );
    n.set(
      normArr[p0]! * w + normArr[p1]! * u + normArr[p2]! * v,
      normArr[p0 + 1]! * w + normArr[p1 + 1]! * u + normArr[p2 + 1]! * v,
      normArr[p0 + 2]! * w + normArr[p1 + 2]! * u + normArr[p2 + 2]! * v,
    ).normalize();
    f.set(
      flowArr[p0]! * w + flowArr[p1]! * u + flowArr[p2]! * v,
      flowArr[p0 + 1]! * w + flowArr[p1 + 1]! * u + flowArr[p2 + 1]! * v,
      flowArr[p0 + 2]! * w + flowArr[p1 + 2]! * u + flowArr[p2 + 2]! * v,
    ).normalize();

    const r = rng.range(baseRadMin, baseRadMax);
    const spacingMult = kind === 'velvet_saddle_disc' ? 1.42 : 1.38;
    if (!hasRoom(p, r * spacingMult)) continue;

    // Project cleanly onto exact SDF=0 and refresh normal + flow tangent
    const d = bodySpec.sdf(p.x, p.y, p.z);
    evalSdfNormal(bodySpec.sdf, p.x, p.y, p.z, n, 0.0025);
    p.addScaledVector(n, -d - r * 0.4);
    bodySpec.evalZones(p, n, zTmp);
    f.copy(zTmp.flow);
    f.addScaledVector(n, -f.dot(n));
    if (f.lengthSq() > 1e-6) f.normalize();

    const idx = placed.length;
    const k = key(coord(p.x), coord(p.y), coord(p.z));
    const arr = cells.get(k);
    if (arr) arr.push(idx);
    else cells.set(k, [idx]);

    const nv = patchNoise(p.x * 2.8, p.y * 2.8, p.z * 2.8);
    placed.push({
      pos: p.clone(),
      normal: n.clone(),
      flow: f.clone(),
      radius: r,
      mixVal: Math.max(0, Math.min(1, 0.35 + nv * 0.65)),
      seed: rng.next(),
    });
  }

  // Bake neighbor contact occlusion between shoulder-to-shoulder fingers
  const count = placed.length;
  const posRad = new Float32Array(count * 4);
  const normalAo = new Float32Array(count * 4);
  const flowMix = new Float32Array(count * 4);
  const bentSeed = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const u = placed[i]!;
    const cx = coord(u.pos.x);
    const cy = coord(u.pos.y);
    const cz = coord(u.pos.z);
    let crowd = 0;
    const searchR = u.radius * 4.5;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const arr = cells.get(key(cx + dx, cy + dy, cz + dz));
          if (!arr) continue;
          for (let j = 0; j < arr.length; j++) {
            const idx = arr[j]!;
            if (idx === i) continue;
            const d = u.pos.distanceTo(placed[idx]!.pos);
            if (d < searchR) {
              crowd += Math.pow(1 - d / searchR, 1.5);
            }
          }
        }
      }
    }
    const bakedAO = Math.max(0.16, Math.min(1.0, Math.exp(-crowd * 0.36)));
    const i4 = i * 4;
    posRad[i4] = u.pos.x;
    posRad[i4 + 1] = u.pos.y;
    posRad[i4 + 2] = u.pos.z;
    posRad[i4 + 3] = u.radius;

    normalAo[i4] = u.normal.x;
    normalAo[i4 + 1] = u.normal.y;
    normalAo[i4 + 2] = u.normal.z;
    normalAo[i4 + 3] = bakedAO;

    flowMix[i4] = u.flow.x;
    flowMix[i4 + 1] = u.flow.y;
    flowMix[i4 + 2] = u.flow.z;
    flowMix[i4 + 3] = u.mixVal;

    bentSeed[i4] = u.normal.x;
    bentSeed[i4 + 1] = u.normal.y;
    bentSeed[i4 + 2] = u.normal.z;
    bentSeed[i4 + 3] = u.seed;
  }

  return { count, posRad, normalAo, flowMix, bentSeed };
}

/**
 * Builds a complete Composable Organ specimen (Surface Nets smooth filleted SDF body +
 * variable-radius relaxed felt bead carpet with baked contact occlusion + anatomical curved fingers).
 */
export function buildOrganSpecimen(
  kind: OrganSpecimenKind,
  seed: number,
  densityScale = 1.0,
): OrganGeometryBuffers {
  const t0 = performance.now();
  const spec =
    kind === 'velvet_saddle_disc'
      ? createVelvetSaddleDiscSpec(seed)
      : createCoralVelvetCupSpec(seed);

  const body = extractSurfaceNets(spec);

  const maxDomes = Math.round(
    (kind === 'velvet_saddle_disc' ? 3600 : 2800) * Math.max(0.55, densityScale),
  );
  const domes = packUnitsOnSurface(body, spec, {
    seed,
    maxUnits: maxDomes,
    primaryRadiusFrac: kind === 'velvet_saddle_disc' ? [0.03, 0.047] : [0.032, 0.052],
    fillerRadiusFrac: kind === 'velvet_saddle_disc' ? [0.017, 0.028] : [0.019, 0.03],
    tightness: 0.89,
    embedFraction: 0.22,
    relaxPasses: 2,
    zoneFilter:
      kind === 'velvet_saddle_disc'
        ? (_pos, _norm, rimDist, crestBelly) => !(rimDist > 0.82 && crestBelly > -0.08)
        : (_pos, _norm, rimDist, crestBelly) => {
            // Coral Velvet Cup: lush violet tufts cover the entire outer crown & lip,
            // plus dark recessed nodules deep in the shadowed throat; leave the coral curtain zone clean!
            if (crestBelly >= -0.06) return true;
            return rimDist < 0.28;
          },
    proudBias:
      kind === 'velvet_saddle_disc'
        ? (_pos, _norm, _rimDist, crestBelly) =>
            // Target 2: bright powdery periwinkle top bowl, dramatic dark-indigo starry belly!
            crestBelly > 0.2 ? 0.88 : 0.42
        : (_pos, _norm, _rimDist, crestBelly) =>
            // Target 6-Left: electric-violet outer crown vs pitch-dark shadowed interior throat!
            crestBelly >= -0.06 ? 0.92 : 0.06,
  });

  const maxFingers = Math.round(
    (kind === 'velvet_saddle_disc' ? 760 : 740) * Math.max(0.55, densityScale),
  );
  const fingers = packZoneFingers(body, spec, kind, seed, maxFingers);

  const buildMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    kind,
    body,
    domes,
    fingers,
    stats: {
      bodyVertices: body.vertexCount,
      domeCount: domes.count,
      fingerCount: fingers.count,
      buildMs,
    },
  };
}
