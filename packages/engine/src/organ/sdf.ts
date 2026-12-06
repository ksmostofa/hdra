import * as THREE from 'three';

export interface SdfSample {
  /** Signed distance (negative inside, positive outside). */
  d: number;
  /** Anatomical zone fields in [0, 1] or signed [-1, 1]. */
  rimDist: number;
  crestBelly: number; // +1 dorsal/crest, -1 ventral/belly
  height: number; // 0..1 along primary axis
  localRadius: number; // local body thickness / scale reference for variable-radius packing
}

export type SdfEvaluator = (x: number, y: number, z: number) => number;

export interface OrganBodySpec {
  id: string;
  bounds: number; // half-extent of sampling volume [-bounds, +bounds]
  resolution: number; // Surface Nets grid resolution (e.g. 44..64)
  sdf: SdfEvaluator;
  /** Optional zone/radius evaluator given a surface point and unit normal. */
  evalZones: (
    p: THREE.Vector3,
    n: THREE.Vector3,
    out: {
      rimDist: number;
      crestBelly: number;
      height: number;
      localRadius: number;
      flow: THREE.Vector3;
    },
  ) => void;
}

export interface SurfaceNetsMesh {
  position: Float32Array;
  normal: Float32Array;
  /** vec4 per vertex: [rimDist, crestBelly, height, localRadius] */
  zones: Float32Array;
  /** vec3 per vertex: coherent surface tangent flow direction */
  flow: Float32Array;
  /** float per vertex: analytical SDF cavity occlusion [0..1] */
  cavityAO: Float32Array;
  index: Uint32Array;
  vertexCount: number;
  triangleCount: number;
}

// ---------------------------------------------------------------------------
// Smooth SDF Primitives & CSG Combinators
// ---------------------------------------------------------------------------
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

export function sdSphere(
  x: number,
  y: number,
  z: number,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number {
  const dx = x - cx;
  const dy = y - cy;
  const dz = z - cz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

export function sdEllipsoid(
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const x0 = x / rx;
  const y0 = y / ry;
  const z0 = z / rz;
  const k0 = Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0);
  const x1 = x0 / rx;
  const y1 = y0 / ry;
  const z1 = z0 / rz;
  const k1 = Math.sqrt(x1 * x1 + y1 * y1 + z1 * z1);
  return k1 > 1e-6 ? (k0 * (k0 - 1.0)) / k1 : -Math.min(rx, ry, rz);
}

export function sdCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz;
  const h = denom > 1e-8 ? Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / denom)) : 0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/**
 * Smooth low-frequency organic value-trigonometric displacement (C-infinity smooth, zero grid aliasing).
 */
export function organicUndulation(x: number, y: number, z: number, seed = 1): number {
  const s = seed * 1.37;
  return (
    Math.sin(x * 2.1 + y * 1.4 + s) * Math.cos(z * 1.9 - x * 0.8 + s * 0.7) * 0.55 +
    Math.sin(y * 3.3 - z * 2.4 + s * 2.1) * Math.cos(x * 2.9 + y * 1.1) * 0.3 +
    Math.sin(z * 4.7 + x * 3.8 - y * 2.9 + s * 3.3) * 0.15
  );
}

/**
 * Compute exact analytical SDF normal via central finite differences.
 */
export function evalSdfNormal(
  sdf: SdfEvaluator,
  x: number,
  y: number,
  z: number,
  out = new THREE.Vector3(),
  eps = 0.0025,
): THREE.Vector3 {
  const dx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
  const dy = sdf(x, y + eps, z) - sdf(x, y - eps, z);
  const dz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
  out.set(dx, dy, dz);
  const len = out.length();
  if (len > 1e-8) out.divideScalar(len);
  else out.set(0, 1, 0);
  return out;
}

/**
 * Multi-step analytical SDF ambient occlusion along normal (smoothly darkens concave valleys/crevices).
 */
export function evalSdfCavityAO(
  sdf: SdfEvaluator,
  p: THREE.Vector3,
  n: THREE.Vector3,
  scale = 0.22,
): number {
  const h1 = scale * 0.35;
  const h2 = scale;
  const d1 = sdf(p.x + n.x * h1, p.y + n.y * h1, p.z + n.z * h1);
  const d2 = sdf(p.x + n.x * h2, p.y + n.y * h2, p.z + n.z * h2);
  const occ = 0.55 * Math.max(0, h1 - d1) + 0.35 * Math.max(0, h2 - d2);
  return Math.max(0.18, Math.min(1.0, 1.0 - occ * 2.9));
}

// ---------------------------------------------------------------------------
// Fast Indexed Surface Nets Isosurface Extractor (Smooth Filleted Manifolds)
// ---------------------------------------------------------------------------
const CUBE_CORNERS: readonly [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [1, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [0, 1, 1],
  [1, 1, 1],
];

const CUBE_EDGES: readonly [number, number][] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

/**
 * Extracts a smooth, watertight, indexed triangle mesh from any continuous SDF
 * using Dual Surface Nets with analytical SDF projection & exact gradient normals.
 */
export function extractSurfaceNets(spec: OrganBodySpec): SurfaceNetsMesh {
  const N = spec.resolution;
  const B = spec.bounds;
  const step = (2 * B) / (N - 1);
  const strideY = N;
  const strideZ = N * N;

  // 1. Sample scalar field on regular 3D grid
  const field = new Float32Array(N * N * N);
  for (let iz = 0; iz < N; iz++) {
    const z = -B + iz * step;
    const offZ = iz * strideZ;
    for (let iy = 0; iy < N; iy++) {
      const y = -B + iy * step;
      const offYZ = offZ + iy * strideY;
      for (let ix = 0; ix < N; ix++) {
        const x = -B + ix * step;
        field[offYZ + ix] = spec.sdf(x, y, z);
      }
    }
  }

  // 2. For every sign-changing cell, place one dual vertex at average of edge zero-crossings
  const cellVert = new Int32Array((N - 1) * (N - 1) * (N - 1));
  cellVert.fill(-1);
  const cellStrideY = N - 1;
  const cellStrideZ = (N - 1) * (N - 1);

  const verts: number[] = [];
  const cornerVal = new Float64Array(8);
  const tmpN = new THREE.Vector3();

  for (let iz = 0; iz < N - 1; iz++) {
    const z0 = -B + iz * step;
    for (let iy = 0; iy < N - 1; iy++) {
      const y0 = -B + iy * step;
      for (let ix = 0; ix < N - 1; ix++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = CUBE_CORNERS[c]!;
          const v = field[(iz + dz) * strideZ + (iy + dy) * strideY + (ix + dx)]!;
          cornerVal[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = CUBE_EDGES[e]!;
          const va = cornerVal[a]!;
          const vb = cornerVal[b]!;
          if ((va < 0) === (vb < 0)) continue;
          const denom = va - vb;
          const t = Math.abs(denom) > 1e-9 ? va / denom : 0.5;
          const ca = CUBE_CORNERS[a]!;
          const cb = CUBE_CORNERS[b]!;
          sx += ca[0] + (cb[0] - ca[0]) * t;
          sy += ca[1] + (cb[1] - ca[1]) * t;
          sz += ca[2] + (cb[2] - ca[2]) * t;
          crossings++;
        }

        if (crossings === 0) continue;
        const inv = 1 / crossings;
        const x0 = -B + ix * step;
        let vx = x0 + sx * inv * step;
        let vy = y0 + sy * inv * step;
        let vz = z0 + sz * inv * step;

        // Project cleanly onto the exact SDF=0 isosurface (2 Newton steps) for silky curvature
        for (let iter = 0; iter < 2; iter++) {
          const d = spec.sdf(vx, vy, vz);
          if (Math.abs(d) < 1e-5) break;
          evalSdfNormal(spec.sdf, vx, vy, vz, tmpN, step * 0.25);
          vx -= tmpN.x * d;
          vy -= tmpN.y * d;
          vz -= tmpN.z * d;
        }

        const vIdx = verts.length / 3;
        verts.push(vx, vy, vz);
        cellVert[iz * cellStrideZ + iy * cellStrideY + ix] = vIdx;
      }
    }
  }

  // 3. Emit dual quads (split into 2 triangles) across every sign-changing interior grid edge
  const indices: number[] = [];
  const emitQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, c, b, a, d, c);
    } else {
      indices.push(a, b, c, a, c, d);
    }
  };

  for (let iz = 1; iz < N - 1; iz++) {
    for (let iy = 1; iy < N - 1; iy++) {
      for (let ix = 1; ix < N - 1; ix++) {
        const v0 = field[iz * strideZ + iy * strideY + ix]!;

        // Edge along +X: (ix, iy, iz) -> (ix+1, iy, iz)
        if (ix < N - 1) {
          const vx = field[iz * strideZ + iy * strideY + (ix + 1)]!;
          if ((v0 < 0) !== (vx < 0)) {
            const c00 = cellVert[(iz - 1) * cellStrideZ + (iy - 1) * cellStrideY + ix]!;
            const c10 = cellVert[(iz - 1) * cellStrideZ + iy * cellStrideY + ix]!;
            const c11 = cellVert[iz * cellStrideZ + iy * cellStrideY + ix]!;
            const c01 = cellVert[iz * cellStrideZ + (iy - 1) * cellStrideY + ix]!;
            emitQuad(c00, c10, c11, c01, v0 < 0);
          }
        }

        // Edge along +Y: (ix, iy, iz) -> (ix, iy+1, iz)
        if (iy < N - 1) {
          const vy = field[iz * strideZ + (iy + 1) * strideY + ix]!;
          if ((v0 < 0) !== (vy < 0)) {
            const c00 = cellVert[(iz - 1) * cellStrideZ + iy * cellStrideY + (ix - 1)]!;
            const c01 = cellVert[iz * cellStrideZ + iy * cellStrideY + (ix - 1)]!;
            const c11 = cellVert[iz * cellStrideZ + iy * cellStrideY + ix]!;
            const c10 = cellVert[(iz - 1) * cellStrideZ + iy * cellStrideY + ix]!;
            emitQuad(c00, c01, c11, c10, v0 < 0);
          }
        }

        // Edge along +Z: (ix, iy, iz) -> (ix, iy, iz+1)
        if (iz < N - 1) {
          const vz = field[(iz + 1) * strideZ + iy * strideY + ix]!;
          if ((v0 < 0) !== (vz < 0)) {
            const c00 = cellVert[iz * cellStrideZ + (iy - 1) * cellStrideY + (ix - 1)]!;
            const c10 = cellVert[iz * cellStrideZ + (iy - 1) * cellStrideY + ix]!;
            const c11 = cellVert[iz * cellStrideZ + iy * cellStrideY + ix]!;
            const c01 = cellVert[iz * cellStrideZ + iy * cellStrideY + (ix - 1)]!;
            emitQuad(c00, c10, c11, c01, v0 < 0);
          }
        }
      }
    }
  }

  // 4. Evaluate exact analytical SDF normals, anatomical zone fields, flow tangents, and cavity AO
  const vertexCount = verts.length / 3;
  const position = new Float32Array(verts);
  const normal = new Float32Array(vertexCount * 3);
  const zones = new Float32Array(vertexCount * 4);
  const flow = new Float32Array(vertexCount * 3);
  const cavityAO = new Float32Array(vertexCount);

  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const zoneOut = {
    rimDist: 0,
    crestBelly: 0,
    height: 0.5,
    localRadius: 1,
    flow: new THREE.Vector3(1, 0, 0),
  };

  for (let i = 0; i < vertexCount; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    p.set(position[i3]!, position[i3 + 1]!, position[i3 + 2]!);
    evalSdfNormal(spec.sdf, p.x, p.y, p.z, n, 0.0025);
    normal[i3] = n.x;
    normal[i3 + 1] = n.y;
    normal[i3 + 2] = n.z;

    spec.evalZones(p, n, zoneOut);
    zones[i4] = zoneOut.rimDist;
    zones[i4 + 1] = zoneOut.crestBelly;
    zones[i4 + 2] = zoneOut.height;
    zones[i4 + 3] = zoneOut.localRadius;

    // Project flow vector onto tangent plane cleanly
    const f = zoneOut.flow;
    f.addScaledVector(n, -f.dot(n));
    if (f.lengthSq() < 1e-6) {
      const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      f.crossVectors(n, ref);
    }
    f.normalize();
    flow[i3] = f.x;
    flow[i3 + 1] = f.y;
    flow[i3 + 2] = f.z;

    cavityAO[i] = evalSdfCavityAO(spec.sdf, p, n, 0.28);
  }

  return {
    position,
    normal,
    zones,
    flow,
    cavityAO,
    index: new Uint32Array(indices),
    vertexCount,
    triangleCount: indices.length / 3,
  };
}

// ---------------------------------------------------------------------------
// Gate 0 Proof Body: Smooth Organic Tactile Pebble / Cushion Sphere
// ---------------------------------------------------------------------------
export function createGate0SphereSpec(seed = 42): OrganBodySpec {
  const baseRadius = 1.02;
  const sdf: SdfEvaluator = (x, y, z) => {
    // Gently oblate organic pebble (subtle natural asymmetry like Target 2's plump velvet belly)
    const warp = organicUndulation(x * 0.9, y * 0.9, z * 0.9, seed) * 0.055;
    return sdEllipsoid(x, y, z, baseRadius * 1.06, baseRadius * 0.96, baseRadius * 1.02) + warp;
  };

  return {
    id: 'gate0-sphere',
    bounds: 1.32,
    resolution: 48,
    sdf,
    evalZones(p, n, out) {
      const rLen = Math.max(0.2, p.length());
      out.rimDist = Math.max(0, Math.min(1, (p.y + 1.0) * 0.5));
      out.crestBelly = Math.max(-1, Math.min(1, n.y));
      out.height = Math.max(0, Math.min(1, (p.y + 1.0) * 0.5));
      out.localRadius = rLen;
      // Coherent swirling meridian flow tangent
      out.flow.set(-p.z, 0.25, p.x);
    },
  };
}
