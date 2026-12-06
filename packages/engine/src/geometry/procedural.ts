import {
  createRng,
  createValueNoise3D,
  deriveSeed,
  type CreatureGenome,
  type SeededRng,
} from '@hydra/genome';
import * as THREE from 'three';
import type { LodProfile } from '../capabilities.js';
import {
  buildOrganSpecimen,
  type OrganGeometryBuffers,
} from '../organ/specimens.js';

export interface BodyMeshBuffers {
  position: Float32Array;
  normal: Float32Array;
  tint: Float32Array;
  budCentre: Float32Array;
  budAxis: Float32Array;
  index: Uint32Array | null;
}

export interface InstanceLayerBuffers {
  count: number;
  root: Float32Array; // vec4: xyz, personality
  reach: Float32Array; // vec4: normal xyz, length or normalized sizeMul
  tint: Float32Array; // vec3: accentMask, shadeVar, tuftDensity
  fork: Float32Array; // vec4: fork1T, fork1Ang, fork2T, fork2Ang
  budCentre: Float32Array; // vec3
  budAxis: Float32Array; // vec3
}

export interface CreatureGeometryBuffers {
  /** Present when archetype uses the new Composable Organ SDF + Relaxed Packer engine */
  organ?: OrganGeometryBuffers;
  body: BodyMeshBuffers;
  beads: InstanceLayerBuffers;
  tentacles: InstanceLayerBuffers;
  scales: InstanceLayerBuffers;
  ocelli: InstanceLayerBuffers;
  frills: InstanceLayerBuffers;
  stats: {
    bodyVertices: number;
    beadCount: number;
    tentacleCount: number;
    scaleCount: number;
    ocelliCount: number;
    frillCount: number;
    buildMs: number;
  };
}

interface SurfaceNode {
  centre: THREE.Vector3;
  radius: number;
  axis: THREE.Vector3;
  parent: SurfaceNode | null;
  paleBeads: boolean;
}

interface SurfaceSample {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  centre: THREE.Vector3;
  axis: THREE.Vector3;
  accent: number;
  isCrown: boolean;
  seamDist: number;
}

type SurfaceSampler = (rng: SeededRng, out: SurfaceSample) => boolean;

const NO_FORK: [number, number, number, number] = [2, 0, 2, 0];

function createEmptyLayer(): InstanceLayerBuffers {
  return {
    count: 0,
    root: new Float32Array(0),
    reach: new Float32Array(0),
    tint: new Float32Array(0),
    fork: new Float32Array(0),
    budCentre: new Float32Array(0),
    budAxis: new Float32Array(0),
  };
}

class InstanceBuilder {
  count = 0;
  private readonly capacity: number;
  private readonly root: Float32Array;
  private readonly reach: Float32Array;
  private readonly tint: Float32Array;
  private readonly fork: Float32Array;
  private readonly budCentre: Float32Array;
  private readonly budAxis: Float32Array;

  constructor(capacity: number) {
    this.capacity = Math.max(0, Math.floor(capacity));
    this.root = new Float32Array(this.capacity * 4);
    this.reach = new Float32Array(this.capacity * 4);
    this.tint = new Float32Array(this.capacity * 3);
    this.fork = new Float32Array(this.capacity * 4);
    this.budCentre = new Float32Array(this.capacity * 3);
    this.budAxis = new Float32Array(this.capacity * 3);
  }

  plant(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    sizeOrLen: number,
    personality: number,
    accent: number,
    shadeVar: number,
    tuftDensity: number,
    forkData: [number, number, number, number],
    centre: THREE.Vector3,
    axis: THREE.Vector3,
  ): void {
    if (this.count >= this.capacity) return;
    const i4 = this.count * 4;
    const i3 = this.count * 3;
    this.root[i4] = pos.x;
    this.root[i4 + 1] = pos.y;
    this.root[i4 + 2] = pos.z;
    this.root[i4 + 3] = personality;

    this.reach[i4] = normal.x;
    this.reach[i4 + 1] = normal.y;
    this.reach[i4 + 2] = normal.z;
    this.reach[i4 + 3] = sizeOrLen;

    this.tint[i3] = accent;
    this.tint[i3 + 1] = shadeVar;
    this.tint[i3 + 2] = tuftDensity;

    this.fork[i4] = forkData[0];
    this.fork[i4 + 1] = forkData[1];
    this.fork[i4 + 2] = forkData[2];
    this.fork[i4 + 3] = forkData[3];

    this.budCentre[i3] = centre.x;
    this.budCentre[i3 + 1] = centre.y;
    this.budCentre[i3 + 2] = centre.z;

    this.budAxis[i3] = axis.x;
    this.budAxis[i3 + 1] = axis.y;
    this.budAxis[i3 + 2] = axis.z;

    this.count++;
  }

  finish(): InstanceLayerBuffers {
    if (this.count === 0) return createEmptyLayer();
    return {
      count: this.count,
      root: this.root.slice(0, this.count * 4),
      reach: this.reach.slice(0, this.count * 4),
      tint: this.tint.slice(0, this.count * 3),
      fork: this.fork.slice(0, this.count * 4),
      budCentre: this.budCentre.slice(0, this.count * 3),
      budAxis: this.budAxis.slice(0, this.count * 3),
    };
  }
}

class SpatialHashGrid {
  private readonly invCellSize: number;
  private readonly minDistSq: number;
  private readonly tableMask: number;
  private readonly head: Int32Array;
  private next: Int32Array;
  private keys: Int32Array;
  private coords: Float32Array;
  private count = 0;

  constructor(cellSize: number, initialCapacity = 4096) {
    const cs = Math.max(cellSize, 1e-4);
    this.invCellSize = 1 / cs;
    this.minDistSq = cs * cs;
    let tableSize = 16384;
    while (tableSize < initialCapacity * 2 && tableSize < 131072) tableSize <<= 1;
    this.tableMask = tableSize - 1;
    this.head = new Int32Array(tableSize);
    this.head.fill(-1);
    const cap = Math.max(256, initialCapacity);
    this.next = new Int32Array(cap);
    this.keys = new Int32Array(cap);
    this.coords = new Float32Array(cap * 3);
  }

  private hash(x: number, y: number, z: number): number {
    return (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & this.tableMask;
  }

  private packKey(x: number, y: number, z: number): number {
    return ((x & 0x3ff) << 20) | ((y & 0x3ff) << 10) | (z & 0x3ff);
  }

  hasRoomAt(p: THREE.Vector3): boolean {
    const px = p.x;
    const py = p.y;
    const pz = p.z;
    const inv = this.invCellSize;
    const cx = Math.floor(px * inv) + 512;
    const cy = Math.floor(py * inv) + 512;
    const cz = Math.floor(pz * inv) + 512;
    const minDistSq = this.minDistSq;
    const head = this.head;
    const next = this.next;
    const keys = this.keys;
    const coords = this.coords;
    const mask = this.tableMask;

    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx;
      const hx = Math.imul(gx, 73856093);
      const kx = (gx & 0x3ff) << 20;
      for (let dy = -1; dy <= 1; dy++) {
        const gy = cy + dy;
        const hxy = hx ^ Math.imul(gy, 19349663);
        const kxy = kx | ((gy & 0x3ff) << 10);
        for (let dz = -1; dz <= 1; dz++) {
          const gz = cz + dz;
          const bucket = (hxy ^ Math.imul(gz, 83492791)) & mask;
          let idx = head[bucket]!;
          if (idx === -1) continue;
          const k = kxy | (gz & 0x3ff);
          while (idx !== -1) {
            if (keys[idx] === k) {
              const i3 = idx * 3;
              const ox = coords[i3]! - px;
              const oy = coords[i3 + 1]! - py;
              const oz = coords[i3 + 2]! - pz;
              if (ox * ox + oy * oy + oz * oz < minDistSq) return false;
            }
            idx = next[idx]!;
          }
        }
      }
    }
    return true;
  }

  add(p: THREE.Vector3): void {
    const idx = this.count++;
    if (idx >= this.next.length) {
      const nextCap = this.next.length * 2;
      const newNext = new Int32Array(nextCap);
      newNext.set(this.next);
      this.next = newNext;
      const newKeys = new Int32Array(nextCap);
      newKeys.set(this.keys);
      this.keys = newKeys;
      const newCoords = new Float32Array(nextCap * 3);
      newCoords.set(this.coords);
      this.coords = newCoords;
    }
    const cx = Math.floor(p.x * this.invCellSize) + 512;
    const cy = Math.floor(p.y * this.invCellSize) + 512;
    const cz = Math.floor(p.z * this.invCellSize) + 512;
    const bucket = this.hash(cx, cy, cz);
    this.keys[idx] = this.packKey(cx, cy, cz);
    const i3 = idx * 3;
    this.coords[i3] = p.x;
    this.coords[i3 + 1] = p.y;
    this.coords[i3 + 2] = p.z;
    this.next[idx] = this.head[bucket]!;
    this.head[bucket] = idx;
  }
}

function buildTuftDensityQuery(stems: THREE.Vector3[]): (p: THREE.Vector3) => number {
  if (stems.length === 0) return () => 0;
  const radius = 0.14;
  const invR = 1 / radius;
  const radiusSq = radius * radius;
  const tableMask = 8191;
  const head = new Int32Array(tableMask + 1);
  head.fill(-1);
  const next = new Int32Array(stems.length);
  const keys = new Int32Array(stems.length);
  const coords = new Float32Array(stems.length * 3);

  for (let i = 0; i < stems.length; i++) {
    const s = stems[i]!;
    const cx = Math.floor(s.x * invR) + 512;
    const cy = Math.floor(s.y * invR) + 512;
    const cz = Math.floor(s.z * invR) + 512;
    const bucket =
      (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) & tableMask;
    keys[i] = ((cx & 0x3ff) << 20) | ((cy & 0x3ff) << 10) | (cz & 0x3ff);
    coords[i * 3] = s.x;
    coords[i * 3 + 1] = s.y;
    coords[i * 3 + 2] = s.z;
    next[i] = head[bucket]!;
    head[bucket] = i;
  }

  return (p: THREE.Vector3) => {
    let acc = 0;
    const px = p.x;
    const py = p.y;
    const pz = p.z;
    const cx = Math.floor(px * invR) + 512;
    const cy = Math.floor(py * invR) + 512;
    const cz = Math.floor(pz * invR) + 512;
    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx;
      const hx = Math.imul(gx, 73856093);
      const kx = (gx & 0x3ff) << 20;
      for (let dy = -1; dy <= 1; dy++) {
        const gy = cy + dy;
        const hxy = hx ^ Math.imul(gy, 19349663);
        const kxy = kx | ((gy & 0x3ff) << 10);
        for (let dz = -1; dz <= 1; dz++) {
          const gz = cz + dz;
          const bucket = (hxy ^ Math.imul(gz, 83492791)) & tableMask;
          let idx = head[bucket]!;
          if (idx === -1) continue;
          const k = kxy | (gz & 0x3ff);
          while (idx !== -1) {
            if (keys[idx] === k) {
              const i3 = idx * 3;
              const ox = px - coords[i3]!;
              const oy = py - coords[i3 + 1]!;
              const oz = pz - coords[i3 + 2]!;
              const dSq = ox * ox + oy * oy + oz * oz;
              if (dSq < radiusSq) {
                const t = 1 - Math.sqrt(dSq) * invR;
                acc += t * t;
              }
            }
            idx = next[idx]!;
          }
        }
      }
    }
    return acc;
  };
}

function createDomainWarp(seed: number, oddness: number, lumps: number, twist: number) {
  const rng = createRng(seed);
  const octaves = [1, 1.6, 2.2, 2.8].map((freq) => {
    const shoveArr = rng.unitSphere();
    const crossArr = rng.unitSphere();
    return {
      shove: new THREE.Vector3(shoveArr[0], shoveArr[1], shoveArr[2]),
      crossing: new THREE.Vector3(crossArr[0], crossArr[1], crossArr[2]).multiplyScalar(
        lumps * freq,
      ),
      phase: rng.next() * Math.PI * 2,
      weight: 1 / freq,
    };
  });
  const totalWeight = octaves.reduce((s, o) => s + o.weight, 0);
  const tmp = new THREE.Vector3();

  return (p: THREE.Vector3): THREE.Vector3 => {
    if (twist !== 0) {
      const ang = p.y * twist * 0.65;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const nx = p.x * c - p.z * s;
      const nz = p.x * s + p.z * c;
      p.x = nx;
      p.z = nz;
    }
    if (oddness > 0.0001) {
      tmp.set(0, 0, 0);
      for (const o of octaves) {
        tmp.addScaledVector(o.shove, Math.sin(p.dot(o.crossing) + o.phase) * o.weight);
      }
      p.addScaledVector(tmp, (oddness * 0.45) / totalWeight);
    }
    return p;
  };
}

function applyWarpToBody(
  warp: (p: THREE.Vector3) => THREE.Vector3,
  body: BodyMeshBuffers,
): void {
  const pos = body.position;
  const norm = body.normal;
  const centre = body.budCentre;
  const count = pos.length / 3;
  const p = new THREE.Vector3();
  const nEnd = new THREE.Vector3();
  const c = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    p.set(pos[i3]!, pos[i3 + 1]!, pos[i3 + 2]!);
    nEnd.set(norm[i3]!, norm[i3 + 1]!, norm[i3 + 2]!).multiplyScalar(0.01).add(p);
    warp(p);
    warp(nEnd).sub(p).normalize();

    pos[i3] = p.x;
    pos[i3 + 1] = p.y;
    pos[i3 + 2] = p.z;

    norm[i3] = nEnd.x;
    norm[i3 + 1] = nEnd.y;
    norm[i3 + 2] = nEnd.z;

    c.set(centre[i3]!, centre[i3 + 1]!, centre[i3 + 2]!);
    warp(c);
    centre[i3] = c.x;
    centre[i3 + 1] = c.y;
    centre[i3 + 2] = c.z;
  }
}

function applyWarpToLayer(
  warp: (p: THREE.Vector3) => THREE.Vector3,
  layer: InstanceLayerBuffers,
): void {
  const p = new THREE.Vector3();
  const nEnd = new THREE.Vector3();
  const c = new THREE.Vector3();

  for (let i = 0; i < layer.count; i++) {
    const i4 = i * 4;
    const i3 = i * 3;
    p.set(layer.root[i4]!, layer.root[i4 + 1]!, layer.root[i4 + 2]!);
    nEnd
      .set(layer.reach[i4]!, layer.reach[i4 + 1]!, layer.reach[i4 + 2]!)
      .multiplyScalar(0.01)
      .add(p);
    warp(p);
    warp(nEnd).sub(p).normalize();

    layer.root[i4] = p.x;
    layer.root[i4 + 1] = p.y;
    layer.root[i4 + 2] = p.z;

    layer.reach[i4] = nEnd.x;
    layer.reach[i4 + 1] = nEnd.y;
    layer.reach[i4 + 2] = nEnd.z;

    c.set(layer.budCentre[i3]!, layer.budCentre[i3 + 1]!, layer.budCentre[i3 + 2]!);
    warp(c);
    layer.budCentre[i3] = c.x;
    layer.budCentre[i3 + 1] = c.y;
    layer.budCentre[i3 + 2] = c.z;
  }
}

function randVec3(rng: SeededRng): THREE.Vector3 {
  const [x, y, z] = rng.unitSphere();
  return new THREE.Vector3(x, y, z);
}

// ---------------------------------------------------------------------------
// Archetype 1: Budding Colony (Theo 150% Parity + Florian Plates 5, 10, 12)
// ---------------------------------------------------------------------------
function buildBuddingColony(
  genome: CreatureGenome,
  rng: SeededRng,
): { body: BodyMeshBuffers; sampler: SurfaceSampler } {
  const { anatomy } = genome;
  const nodes: SurfaceNode[] = [];

  const grow = (
    centre: THREE.Vector3,
    radius: number,
    axis: THREE.Vector3,
    depth: number,
    parent: SurfaceNode | null,
  ) => {
    const node: SurfaceNode = { centre, radius, axis, parent, paleBeads: true };
    nodes.push(node);
    if (depth >= anatomy.depth) return;

    for (let b = 0; b < anatomy.branches; b++) {
      const childRadius = radius * anatomy.shrink * rng.range(0.85, 1.1);
      let bestCentre = centre.clone().addScaledVector(axis, radius + childRadius * 0.4);
      let bestAxis = axis.clone();
      let bestClearance = -Infinity;

      for (let attempt = 0; attempt < 8; attempt++) {
        const dir = randVec3(rng)
          .addScaledVector(axis, depth === 0 ? 0.2 : 0.9)
          .normalize();
        const candidate = centre.clone().addScaledVector(dir, radius + childRadius * 0.4);
        let minClearance = Infinity;
        for (const existing of nodes) {
          if (existing === node) continue;
          const d = candidate.distanceTo(existing.centre) - existing.radius;
          if (d < minClearance) minClearance = d;
        }
        if (minClearance > bestClearance) {
          bestClearance = minClearance;
          bestCentre = candidate;
          bestAxis = dir;
        }
      }
      grow(bestCentre, childRadius, bestAxis, depth + 1, node);
    }
  };

  grow(new THREE.Vector3(0, 0, 0), 1, randVec3(rng), 0, null);

  const box = new THREE.Box3();
  for (const n of nodes) {
    box.expandByPoint(n.centre.clone().addScalar(n.radius));
    box.expandByPoint(n.centre.clone().subScalar(n.radius));
  }
  const center = box.getCenter(new THREE.Vector3());
  let maxExtent = 0.001;
  for (const n of nodes) {
    maxExtent = Math.max(maxExtent, n.centre.distanceTo(center) + n.radius);
  }
  const normScale = anatomy.scale / maxExtent;
  for (const n of nodes) {
    n.centre.sub(center).multiplyScalar(normScale);
    n.radius *= normScale;
  }

  const colorRng = createRng(deriveSeed(genome.seed, 'bud-colors'));
  const uniformBody = genome.tone.toneBuds < 0.04;
  for (const n of nodes) {
    if (uniformBody) {
      n.paleBeads = true;
    } else {
      const parentPale = n.parent ? n.parent.paleBeads : colorRng.next() < 0.5;
      n.paleBeads = colorRng.next() < 0.75 ? !parentPale : parentPale;
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const tints: number[] = [];
  const budCentres: number[] = [];
  const budAxes: number[] = [];

  for (const n of nodes) {
    const geo = new THREE.IcosahedronGeometry(n.radius * 0.99, 6);
    geo.translate(n.centre.x, n.centre.y, n.centre.z);
    const posAttr = geo.attributes.position!;
    const normAttr = geo.attributes.normal!;
    for (let i = 0; i < posAttr.count; i++) {
      positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
      tints.push(n.paleBeads ? 0 : 1, 1, 0);
      budCentres.push(n.centre.x, n.centre.y, n.centre.z);
      budAxes.push(n.axis.x, n.axis.y, n.axis.z);
    }
    geo.dispose();
  }

  const cumWeights: number[] = [];
  let totalWeight = 0;
  for (const n of nodes) {
    totalWeight += n.radius * n.radius;
    cumWeights.push(totalWeight);
  }
  const tmpDiff = new THREE.Vector3();

  const nodeCount = nodes.length;
  const nodeCX = new Float64Array(nodeCount);
  const nodeCY = new Float64Array(nodeCount);
  const nodeCZ = new Float64Array(nodeCount);
  const nodeR = new Float64Array(nodeCount);
  const nodeRSq = new Float64Array(nodeCount);
  const nodeCutSq = new Float64Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const n = nodes[i]!;
    nodeCX[i] = n.centre.x;
    nodeCY[i] = n.centre.y;
    nodeCZ[i] = n.centre.z;
    nodeR[i] = n.radius;
    nodeRSq[i] = n.radius * n.radius;
    const cut = n.radius + 0.72;
    nodeCutSq[i] = cut * cut;
  }

  const sampler: SurfaceSampler = (sRng, out) => {
    for (let tries = 0; tries < 24; tries++) {
      const pick = sRng.next() * totalWeight;
      let idx = 0;
      while (idx < cumWeights.length - 1 && cumWeights[idx]! < pick) idx++;
      const node = nodes[idx]!;
      const [sx, sy, sz] = sRng.unitSphere();
      const px = nodeCX[idx]! + sx * nodeR[idx]!;
      const py = nodeCY[idx]! + sy * nodeR[idx]!;
      const pz = nodeCZ[idx]! + sz * nodeR[idx]!;

      let insideOther = false;
      let seamDist = Infinity;
      for (let j = 0; j < nodeCount; j++) {
        if (j === idx) continue;
        const dx = px - nodeCX[j]!;
        const dy = py - nodeCY[j]!;
        const dz = pz - nodeCZ[j]!;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < nodeRSq[j]!) {
          insideOther = true;
          break;
        }
        const d = Math.sqrt(dSq) - nodeR[j]!;
        if (d < seamDist) seamDist = d;
      }
      if (insideOther) continue;

      out.pos.set(px, py, pz);
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let j = 0; j < nodeCount; j++) {
        const dx = px - nodeCX[j]!;
        const dy = py - nodeCY[j]!;
        const dz = pz - nodeCZ[j]!;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > nodeCutSq[j]!) continue;
        const len = Math.sqrt(dSq);
        if (len < 1e-8) continue;
        const dist = Math.max(len - nodeR[j]!, 0);
        const w = Math.exp(-dist * (1 / 0.12)) / len;
        nx += dx * w;
        ny += dy * w;
        nz += dz * w;
      }
      out.normal.set(nx, ny, nz).normalize();
      out.centre.copy(node.centre);
      out.axis.copy(node.axis);
      out.accent = node.paleBeads ? 0 : 1;

      const angle = tmpDiff.subVectors(out.pos, node.centre).angleTo(node.axis);
      const jitter =
        Math.sin(px * 7.1 + pz * 4.3) *
        Math.sin(py * 8.7 - pz * 5.9 + px * 3.0) *
        0.3;
      out.isCrown = angle + jitter < anatomy.crown;
      out.seamDist = seamDist;
      return true;
    }
    return false;
  };

  return {
    body: {
      position: new Float32Array(positions),
      normal: new Float32Array(normals),
      tint: new Float32Array(tints),
      budCentre: new Float32Array(budCentres),
      budAxis: new Float32Array(budAxes),
      index: null,
    },
    sampler,
  };
}

// ---------------------------------------------------------------------------
// Archetype 2: Hyperbolic Ruffled Nudibranch (Florian Plate 03 — Differential Geometry)
// Plump tubular dorsal body + double-layered silky hyperbolic mantle ribbons:
// wide creamy apricot outer pleated skirt + glossy iridescent violet-emerald inner ruffle crest
// ---------------------------------------------------------------------------
function buildNudibranchRibbon(
  genome: CreatureGenome,
  _rng: SeededRng,
): { body: BodyMeshBuffers; sampler: SurfaceSampler } {
  const { anatomy } = genome;
  const uSteps = 560; // Ultra-fine Nyquist-safe resolution for biological gill-ribs + 3-octave silky hyperbolic pleats
  const tubeRadSegs = 28;
  const skirtVSteps = 22;
  const crestVSteps = 14;

  const spineLen = anatomy.spineLength;
  const undul = anatomy.spineUndulation;
  const freq = anatomy.spineFrequency;
  const halfW = anatomy.ribbonWidth;
  const ruffleDepth = anatomy.mantleRuffleDepth;
  const ruffleFreq = Math.max(11.0, Math.min(17.0, anatomy.mantleRuffleFrequency * 1.85));

  // Graceful S-curve marine swimming spine (Florian Plate 03 composition)
  const evalSpine = (t: number, outPos: THREE.Vector3) => {
    const s = (t - 0.5) * spineLen;
    const phase = (t - 0.5) * Math.PI * 1.9 * freq;
    const x = s * 0.74 + Math.sin(phase * 0.85) * 0.34 * undul;
    const y = Math.sin(phase * 1.0) * 0.42 * undul;
    const z = Math.cos(phase * 0.85) * 0.32 * undul - 0.1 * undul;
    outPos.set(x, y, z);
  };

  // Precompute smooth Bishop (parallel-transport) frame along spine
  const spinePts: THREE.Vector3[] = [];
  const spineTans: THREE.Vector3[] = [];
  const spineSides: THREE.Vector3[] = [];
  const spineUps: THREE.Vector3[] = [];
  const spineRadii: number[] = [];

  const pPrev = new THREE.Vector3();
  const pNext = new THREE.Vector3();
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps;
    const pt = new THREE.Vector3();
    evalSpine(u, pt);
    spinePts.push(pt);

    evalSpine(Math.max(0, u - 0.002), pPrev);
    evalSpine(Math.min(1, u + 0.002), pNext);
    const tan = new THREE.Vector3().subVectors(pNext, pPrev).normalize();
    spineTans.push(tan);

    if (iu === 0) {
      const up0 = new THREE.Vector3(0, 1, 0);
      const side0 = new THREE.Vector3().crossVectors(tan, up0).normalize();
      const orthoUp0 = new THREE.Vector3().crossVectors(side0, tan).normalize();
      spineSides.push(side0);
      spineUps.push(orthoUp0);
    } else {
      const prevUp = spineUps[iu - 1]!;
      const up = prevUp.clone().addScaledVector(tan, -prevUp.dot(tan)).normalize();
      const side = new THREE.Vector3().crossVectors(tan, up).normalize();
      spineSides.push(side);
      spineUps.push(up);
    }

    // Smooth plump rounded hemisphere end-caps (zero pinched cone tips!)
    const capZone = 0.095;
    let endCap = 1.0;
    if (u < capZone) {
      const k = 1 - u / capZone;
      endCap = Math.sqrt(Math.max(0.015, 1 - k * k));
    } else if (u > 1 - capZone) {
      const k = (u - (1 - capZone)) / capZone;
      endCap = Math.sqrt(Math.max(0.015, 1 - k * k));
    }
    const bodyTaper = 0.86 + 0.14 * Math.sin(u * Math.PI);
    spineRadii.push(0.265 * endCap * bodyTaper);
  }

  // Helper to build a smooth thickened hyperbolic ribbon grid with analytical crevice AO
  interface RibbonGrid {
    pos: THREE.Vector3[][];
    norm: THREE.Vector3[][];
    crevice: number[][];
    sideSign: -1 | 1;
    vSteps: number;
    accentBase: number;
    accentTip: number;
    thickRoot: number;
    thickTip: number;
  }

  const buildRibbonLayer = (
    sideSign: -1 | 1,
    vSteps: number,
    widthScale: number,
    liftOffset: number,
    baseFreq: number,
    ampScale: number,
    phaseShift: number,
    accentBase: number,
    accentTip: number,
    thickRoot: number,
    thickTip: number,
    isCrest: boolean,
  ): RibbonGrid => {
    const pos: THREE.Vector3[][] = [];
    const crevice: number[][] = [];
    for (let iu = 0; iu <= uSteps; iu++) {
      const u = iu / uSteps;
      const spine = spinePts[iu]!;
      const side = spineSides[iu]!;
      const up = spineUps[iu]!;
      const bodyR = spineRadii[iu]!;

      // Ribbons run cleanly along the main body & taper smoothly before rounded plush head/tail domes
      const headFade = Math.min(1, Math.max(0, (u - 0.06) / 0.12));
      const tailFade = Math.min(1, Math.max(0, (0.86 - u) / 0.15));
      const env = headFade * headFade * (3 - 2 * headFade) * (tailFade * tailFade * (3 - 2 * tailFade));

      const row: THREE.Vector3[] = [];
      const rowCrev: number[] = [];
      for (let iv = 0; iv <= vSteps; iv++) {
        const v = iv / vSteps; // [0..1] root to outer ruffled margin
        const hyp = (Math.sinh(v * 2.15) / Math.sinh(2.15)) * ruffleDepth * env;

        // Smooth non-self-intersecting hyperbolic pleats + sculpted radial gill-rib veining & delicate scalloped lace margin!
        const th1 = u * Math.PI * 2 * baseFreq + phaseShift + sideSign * 0.55;
        const th2 = u * Math.PI * 2 * (baseFreq * 1.88) + phaseShift * 1.65 + sideSign * 1.75;
        const th3 = u * Math.PI * 2 * (baseFreq * 2.95) + phaseShift * 2.4 + sideSign * 2.6;
        // Pronounced biological radial gill ribs + fine micro-fluting running root-to-edge along the swimming wings
        const gillRib1 = Math.sin(u * Math.PI * 2 * (baseFreq * 4.5) + phaseShift) * 0.014 * Math.pow(v, 0.85) * env;
        const gillRib2 = Math.sin(u * Math.PI * 2 * (baseFreq * 8.5) + phaseShift * 1.4) * 0.0045 * v * env;
        const vein = gillRib1 + gillRib2;
        // Scalloped biological outer lace hem along the swimming wing edge
        const scallopEdge = isCrest
          ? 0
          : (0.5 + 0.5 * Math.sin(u * Math.PI * 2 * (baseFreq * 4.5) + phaseShift)) * 0.028 * Math.pow(v, 3.0) * env;

        const w1 = Math.sin(th1);
        const w2 = Math.sin(th2);
        const w3 = Math.sin(th3);

        const buckUp =
          (w1 * 0.135 * Math.pow(v, 1.05) +
            w2 * 0.055 * Math.pow(v, 1.55) +
            w3 * (isCrest ? 0.012 : 0.026) * Math.pow(v, 2.2)) *
            ampScale +
          vein;
        // Keep radial buckLat subtle (<= 22% of buckUp) so pleats NEVER self-fold or form V-kinks!
        const buckLat =
          (Math.cos(th1) * 0.026 * Math.pow(v, 1.15) +
            Math.cos(th2) * 0.011 * Math.pow(v, 1.65)) *
            ampScale +
          scallopEdge;

        // Clean geometric separation: inner crest arches UPWARD above the dorsal shoulder;
        // outer skirt sweeps gently OUTWARD & slightly downward -> ZERO intersection!
        const archLift = isCrest
          ? Math.sin(v * Math.PI * 0.65) * 0.165 * env + v * 0.075 * env
          : -v * v * 0.095 * env + Math.sin(v * Math.PI) * 0.025 * env;

        const outDist =
          bodyR * (isCrest ? 0.68 : 0.84) + v * halfW * widthScale * env + buckLat * hyp;
        const upDist = bodyR * liftOffset + archLift + buckUp * hyp;

        const p = new THREE.Vector3()
          .copy(spine)
          .addScaledVector(side, sideSign * outDist)
          .addScaledVector(up, upDist);
        row.push(p);

        // Analytical crevice AO stored in tint.z (tuftAO = exp(-max(z - 0.25, 0) * tuftShade))
        const rootShadow = Math.pow(1 - v, 1.55) * 0.92;
        const troughWave = Math.max(0, -(w1 * 0.72 + w2 * 0.28));
        const foldTrough = troughWave * (0.42 + 0.58 * v) * (1 - Math.pow(v, 4.2) * 0.52);
        const pinchShadow = Math.abs(Math.cos(th1)) * 0.18 * (1 - v * 0.45);
        const veinAO = Math.max(0, -Math.sin(u * Math.PI * 2 * (baseFreq * 4.2) + phaseShift)) * 0.12 * v;
        const crevVal = 0.25 + (rootShadow * 0.72 + foldTrough * 0.82 + pinchShadow + veinAO);
        rowCrev.push(crevVal);
      }
      pos.push(row);
      crevice.push(rowCrev);
    }

    // Smooth central-difference vertex normals
    const norm: THREE.Vector3[][] = [];
    const duV = new THREE.Vector3();
    const dvV = new THREE.Vector3();
    for (let iu = 0; iu <= uSteps; iu++) {
      const rowN: THREE.Vector3[] = [];
      const u0 = Math.max(0, iu - 1);
      const u1 = Math.min(uSteps, iu + 1);
      for (let iv = 0; iv <= vSteps; iv++) {
        const v0 = Math.max(0, iv - 1);
        const v1 = Math.min(vSteps, iv + 1);
        duV.subVectors(pos[u1]![iv]!, pos[u0]![iv]!);
        dvV.subVectors(pos[iu]![v1]!, pos[iu]![v0]!);
        const n = new THREE.Vector3().crossVectors(
          sideSign > 0 ? dvV : duV,
          sideSign > 0 ? duV : dvV,
        );
        if (n.lengthSq() < 1e-8) n.copy(spineUps[iu]!);
        else n.normalize();
        rowN.push(n);
      }
      norm.push(rowN);
    }

    return { pos, norm, crevice, sideSign, vSteps, accentBase, accentTip, thickRoot, thickTip };
  };

  // Build BOTH sides: finely pleated apricot-coral translucent outer skirt + soaring non-intersecting liquid iridescent inner crest
  const ribbons: RibbonGrid[] = [
    // Outer hyperbolic pleated skirts (left & right, sweeping cleanly outward & slightly downward)
    buildRibbonLayer(-1, skirtVSteps, 0.94, -0.05, ruffleFreq, 0.96, 0.0, 0.56, 1.0, 0.016, 0.008, false),
    buildRibbonLayer(1, skirtVSteps, 0.94, -0.05, ruffleFreq, 0.96, 0.45, 0.56, 1.0, 0.016, 0.008, false),
    // Inner glossy iridescent amethyst-emerald ruffle crests arching cleanly ABOVE the outer skirt!
    buildRibbonLayer(-1, crestVSteps, 0.36, 0.68, ruffleFreq * 1.18, 0.62, 1.6, 0.30, 0.49, 0.015, 0.011, true),
    buildRibbonLayer(1, crestVSteps, 0.36, 0.68, ruffleFreq * 1.18, 0.62, 2.05, 0.30, 0.49, 0.015, 0.011, true),
  ];

  // Build plump central dorsal tube grid
  const tubePos: THREE.Vector3[][] = [];
  const tubeNorm: THREE.Vector3[][] = [];
  for (let iu = 0; iu <= uSteps; iu++) {
    const spine = spinePts[iu]!;
    const side = spineSides[iu]!;
    const up = spineUps[iu]!;
    const r = spineRadii[iu]!;
    const rowP: THREE.Vector3[] = [];
    const rowN: THREE.Vector3[] = [];
    for (let j = 0; j <= tubeRadSegs; j++) {
      const ang = (j / tubeRadSegs) * Math.PI * 2;
      const n = new THREE.Vector3()
        .addScaledVector(side, Math.cos(ang))
        .addScaledVector(up, Math.sin(ang))
        .normalize();
      rowN.push(n);
      rowP.push(spine.clone().addScaledVector(n, r));
    }
    tubePos.push(rowP);
    tubeNorm.push(rowN);
  }

  // Compute global normalization box across tube + all 4 ribbons
  const box = new THREE.Box3();
  for (const row of tubePos) for (const p of row) box.expandByPoint(p);
  for (const rib of ribbons) for (const row of rib.pos) for (const p of row) box.expandByPoint(p);

  const center = box.getCenter(new THREE.Vector3());
  const maxR = Math.max(box.getSize(new THREE.Vector3()).length() * 0.5, 0.001);
  const normScale = (anatomy.scale * 1.22) / maxR;

  for (let iu = 0; iu <= uSteps; iu++) {
    spinePts[iu]!.sub(center).multiplyScalar(normScale);
    spineRadii[iu] = spineRadii[iu]! * normScale;
    for (let j = 0; j <= tubeRadSegs; j++) {
      tubePos[iu]![j]!.sub(center).multiplyScalar(normScale);
    }
  }
  for (const rib of ribbons) {
    for (const row of rib.pos) {
      for (const p of row) p.sub(center).multiplyScalar(normScale);
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const tints: number[] = [];
  const budCentres: number[] = [];
  const budAxes: number[] = [];
  const indices: number[] = [];

  // 1. Emit plump coral dorsal body tube
  const tubeBaseIdx = 0;
  const tubeCols = tubeRadSegs + 1;
  for (let iu = 0; iu <= uSteps; iu++) {
    const c = spinePts[iu]!;
    const a = spineTans[iu]!;
    for (let j = 0; j <= tubeRadSegs; j++) {
      const p = tubePos[iu]![j]!;
      const n = tubeNorm[iu]![j]!;
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      tints.push(0.0, 0.96, 0);
      budCentres.push(c.x, c.y, c.z);
      budAxes.push(a.x, a.y, a.z);
    }
  }
  for (let iu = 0; iu < uSteps; iu++) {
    for (let j = 0; j < tubeRadSegs; j++) {
      const a = tubeBaseIdx + iu * tubeCols + j;
      const b = a + 1;
      const c = a + tubeCols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // 2. Emit each thickened watertight hyperbolic ribbon (top + bottom + stitched outer hem)
  for (const rib of ribbons) {
    const baseVert = positions.length / 3;
    const cols = rib.vSteps + 1;
    const rows = uSteps + 1;
    const shellOffset = rows * cols;

    for (let shell = 0; shell < 2; shell++) {
      const sign = shell === 0 ? 1 : -1;
      for (let iu = 0; iu <= uSteps; iu++) {
        const c = spinePts[iu]!;
        const a = spineTans[iu]!;
        // Signed tangent per wing so bilateral rajiform undulation lifts both wings symmetrically!
        const ax = a.x * rib.sideSign;
        const ay = a.y * rib.sideSign;
        const az = a.z * rib.sideSign;
        for (let iv = 0; iv <= rib.vSteps; iv++) {
          const v = iv / rib.vSteps;
          const p = rib.pos[iu]![iv]!;
          const n = rib.norm[iu]![iv]!;
          const crev = rib.crevice[iu]![iv]!;
          const halfThick = (rib.thickRoot + (rib.thickTip - rib.thickRoot) * v) * normScale;
          positions.push(
            p.x + n.x * halfThick * sign,
            p.y + n.y * halfThick * sign,
            p.z + n.z * halfThick * sign,
          );
          normals.push(n.x * sign, n.y * sign, n.z * sign);
          const acc = rib.accentBase + (rib.accentTip - rib.accentBase) * v;
          // Slightly warmer/brighter on upper membrane, deeper rich shadow tucked underneath
          const shellShade = shell === 0 ? 0.94 + v * 0.09 : 0.84 + v * 0.1;
          tints.push(acc, shellShade, crev);
          budCentres.push(c.x, c.y, c.z);
          budAxes.push(ax, ay, az);
        }
      }
    }

    for (let iu = 0; iu < uSteps; iu++) {
      for (let iv = 0; iv < rib.vSteps; iv++) {
        const a = baseVert + iu * cols + iv;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
        const a2 = a + shellOffset;
        const b2 = b + shellOffset;
        const c2 = c + shellOffset;
        const d2 = d + shellOffset;
        indices.push(a2, b2, c2, b2, d2, c2);
      }
    }

    // Stitched rounded outer hem along iv === rib.vSteps
    for (let iu = 0; iu < uSteps; iu++) {
      const t0 = baseVert + iu * cols + rib.vSteps;
      const t1 = baseVert + (iu + 1) * cols + rib.vSteps;
      const b0 = t0 + shellOffset;
      const b1 = t1 + shellOffset;
      indices.push(t0, t1, b0, t1, b1, b0);
    }
  }

  // Surface sampler plants plush 360° velvet coral-pink papillae & beads over the entire body + rounded end-caps!
  const sampler: SurfaceSampler = (sRng, out) => {
    // Extra 10% density on the two rounded head/tail hemisphere domes so zero bare pole skin ever shows!
    let u: number;
    const endPick = sRng.next();
    if (endPick < 0.05) {
      u = sRng.next() * 0.09;
    } else if (endPick < 0.1) {
      u = 0.91 + sRng.next() * 0.09;
    } else {
      u = 0.002 + sRng.next() * 0.996;
    }
    const iu = Math.min(uSteps - 1, Math.floor(u * uSteps));
    const fu = u * uSteps - iu;
    const spine = new THREE.Vector3().lerpVectors(spinePts[iu]!, spinePts[iu + 1]!, fu);
    const side = new THREE.Vector3().lerpVectors(spineSides[iu]!, spineSides[iu + 1]!, fu).normalize();
    const up = new THREE.Vector3().lerpVectors(spineUps[iu]!, spineUps[iu + 1]!, fu).normalize();
    const r = spineRadii[iu]! * (1 - fu) + spineRadii[iu + 1]! * fu;

    // Full 360-degree velvety coverage along spine & head/tail domes, skipping only razor-thin ribbon weld
    let ang: number;
    if (u < 0.09 || u > 0.84) {
      ang = sRng.next() * Math.PI * 2;
    } else if (sRng.next() < 0.68) {
      // Wide dorsal arch [0.02*PI .. 0.98*PI]
      ang = (0.02 + sRng.next() * 0.96) * Math.PI;
    } else {
      // Wide ventral arch [1.02*PI .. 1.98*PI]
      ang = (1.02 + sRng.next() * 0.96) * Math.PI;
    }

    out.normal
      .set(0, 0, 0)
      .addScaledVector(side, Math.cos(ang))
      .addScaledVector(up, Math.sin(ang))
      .normalize();
    out.pos.copy(spine).addScaledVector(out.normal, r);
    out.centre.copy(spine);
    out.axis.copy(spineTans[iu]!);
    out.accent = 0;
    out.isCrown = true;
    out.seamDist = 0.25;
    return true;
  };

  return {
    body: {
      position: new Float32Array(positions),
      normal: new Float32Array(normals),
      tint: new Float32Array(tints),
      budCentre: new Float32Array(budCentres),
      budAxis: new Float32Array(budAxes),
      index: new Uint32Array(indices),
    },
    sampler,
  };
}

// ---------------------------------------------------------------------------
// Archetype 3: Recursive Branching Coral / Hydra (Florian Plates 08 & 15)
// Smooth curved quadratic organic limbs with swollen bulbous polyp crowns
// ---------------------------------------------------------------------------
interface CoralBranch {
  p0: THREE.Vector3;
  p1: THREE.Vector3;
  p2: THREE.Vector3;
  rStart: number;
  rEnd: number;
  axis: THREE.Vector3;
  level: number;
  isTip: boolean;
}

function buildBranchingCoral(
  genome: CreatureGenome,
  rng: SeededRng,
): { body: BodyMeshBuffers; sampler: SurfaceSampler } {
  const { anatomy } = genome;
  const branches: CoralBranch[] = [];
  const tipNodes: SurfaceNode[] = [];

  const maxLevels = Math.min(4, Math.max(1, anatomy.branchLevels));
  const splitAngle = anatomy.branchAngle;
  const taper = anatomy.branchTaper;
  const tipSwell = anatomy.polypTipSwell;

  const growBranch = (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    level: number,
  ) => {
    const curveBias = randVec3(rng).multiplyScalar(length * 0.22);
    const p1 = origin
      .clone()
      .addScaledVector(dir, length * 0.52)
      .add(curveBias);
    const end = origin.clone().addScaledVector(dir, length).addScaledVector(curveBias, 0.45);
    const endDir = end.clone().sub(p1).normalize();
    const rEnd = radius * taper;
    const isTip = level >= maxLevels;

    branches.push({
      p0: origin.clone(),
      p1,
      p2: end.clone(),
      rStart: radius,
      rEnd,
      axis: endDir.clone(),
      level,
      isTip,
    });

    if (isTip) {
      tipNodes.push({
        centre: end.clone(),
        radius: rEnd * (1.3 + tipSwell * 1.1),
        axis: endDir.clone(),
        parent: null,
        paleBeads: false,
      });
      return;
    }

    const childCount = level === 0 ? 3 : 2;
    const baseAz = rng.next() * Math.PI * 2;
    const ref =
      Math.abs(endDir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const perpA = new THREE.Vector3().crossVectors(endDir, ref).normalize();
    const perpB = new THREE.Vector3().crossVectors(endDir, perpA).normalize();

    for (let c = 0; c < childCount; c++) {
      const az = baseAz + (c * Math.PI * 2) / childCount + rng.range(-0.32, 0.32);
      const tilt = splitAngle * rng.range(0.75, 1.2);
      const radial = perpA
        .clone()
        .multiplyScalar(Math.cos(az))
        .addScaledVector(perpB, Math.sin(az));
      const nextDir = endDir
        .clone()
        .multiplyScalar(Math.cos(tilt))
        .addScaledVector(radial, Math.sin(tilt))
        .normalize();

      growBranch(
        end,
        nextDir,
        length * rng.range(0.74, 0.9),
        rEnd * rng.range(0.92, 1.04),
        level + 1,
      );
    }
  };

  growBranch(new THREE.Vector3(0, -0.8, 0), new THREE.Vector3(0, 1, 0), 0.72, 0.165, 0);

  const box = new THREE.Box3();
  for (const b of branches) {
    box.expandByPoint(b.p0.clone().addScalar(b.rStart));
    box.expandByPoint(b.p0.clone().subScalar(b.rStart));
    box.expandByPoint(b.p2.clone().addScalar(b.rEnd));
    box.expandByPoint(b.p2.clone().subScalar(b.rEnd));
  }
  for (const tip of tipNodes) {
    box.expandByPoint(tip.centre.clone().addScalar(tip.radius));
    box.expandByPoint(tip.centre.clone().subScalar(tip.radius));
  }
  const center = box.getCenter(new THREE.Vector3());
  const maxR = Math.max(box.getSize(new THREE.Vector3()).length() * 0.5, 0.001);
  const normScale = (anatomy.scale * 1.1) / maxR;

  for (const b of branches) {
    b.p0.sub(center).multiplyScalar(normScale);
    b.p1.sub(center).multiplyScalar(normScale);
    b.p2.sub(center).multiplyScalar(normScale);
    b.rStart *= normScale;
    b.rEnd *= normScale;
  }
  for (const tip of tipNodes) {
    tip.centre.sub(center).multiplyScalar(normScale);
    tip.radius *= normScale;
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const tints: number[] = [];
  const budCentres: number[] = [];
  const budAxes: number[] = [];

  const appendGeo = (
    geo: THREE.BufferGeometry,
    centre: THREE.Vector3,
    axis: THREE.Vector3,
    accent: number,
  ) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const pAttr = nonIdx.attributes.position!;
    const nAttr = nonIdx.attributes.normal!;
    for (let i = 0; i < pAttr.count; i++) {
      positions.push(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i));
      normals.push(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
      tints.push(accent, 1, 0);
      budCentres.push(centre.x, centre.y, centre.z);
      budAxes.push(axis.x, axis.y, axis.z);
    }
    if (nonIdx !== geo) nonIdx.dispose();
    geo.dispose();
  };

  // Build smooth curved tapered coral tubes via QuadraticBezierCurve3
  for (const b of branches) {
    const curve = new THREE.QuadraticBezierCurve3(b.p0, b.p1, b.p2);
    const tubeSegs = 10;
    const radSegs = 12;
    const frames = curve.computeFrenetFrames(tubeSegs, false);

    const ringPts: THREE.Vector3[][] = [];
    const ringNorms: THREE.Vector3[][] = [];
    for (let i = 0; i <= tubeSegs; i++) {
      const t = i / tubeSegs;
      const pt = curve.getPointAt(t);
      // Slight organic bulge at joints & tapered waist
      const jointFlare = 1 + 0.12 * Math.exp(-t * 6) + (b.isTip ? 0.25 * Math.pow(t, 3) : 0);
      const r = (b.rStart + (b.rEnd - b.rStart) * t) * jointFlare;
      const N = frames.normals[i]!;
      const B = frames.binormals[i]!;
      const pts: THREE.Vector3[] = [];
      const norms: THREE.Vector3[] = [];
      for (let j = 0; j <= radSegs; j++) {
        const ang = (j / radSegs) * Math.PI * 2;
        const n = new THREE.Vector3()
          .addScaledVector(N, Math.cos(ang))
          .addScaledVector(B, Math.sin(ang))
          .normalize();
        norms.push(n);
        pts.push(pt.clone().addScaledVector(n, r));
      }
      ringPts.push(pts);
      ringNorms.push(norms);
    }

    const mid = b.p1;
    for (let i = 0; i < tubeSegs; i++) {
      const t0 = i / tubeSegs;
      const t1 = (i + 1) / tubeSegs;
      const acc0 = b.isTip ? Math.pow(t0, 2.2) * 0.75 : 0;
      const acc1 = b.isTip ? Math.pow(t1, 2.2) * 0.75 : 0;
      for (let j = 0; j < radSegs; j++) {
        const p00 = ringPts[i]![j]!;
        const p10 = ringPts[i + 1]![j]!;
        const p01 = ringPts[i]![j + 1]!;
        const p11 = ringPts[i + 1]![j + 1]!;
        const n00 = ringNorms[i]![j]!;
        const n10 = ringNorms[i + 1]![j]!;
        const n01 = ringNorms[i]![j + 1]!;
        const n11 = ringNorms[i + 1]![j + 1]!;

        const tris: [THREE.Vector3, THREE.Vector3, number][] = [
          [p00, n00, acc0],
          [p10, n10, acc1],
          [p01, n01, acc0],
          [p01, n01, acc0],
          [p10, n10, acc1],
          [p11, n11, acc1],
        ];
        for (const [vp, vn, va] of tris) {
          positions.push(vp.x, vp.y, vp.z);
          normals.push(vn.x, vn.y, vn.z);
          tints.push(va, 1, 0);
          budCentres.push(mid.x, mid.y, mid.z);
          budAxes.push(b.axis.x, b.axis.y, b.axis.z);
        }
      }
    }

    // Smooth knuckle sphere at branch start
    const knuckle = new THREE.IcosahedronGeometry(b.rStart * 1.06, 2);
    knuckle.translate(b.p0.x, b.p0.y, b.p0.z);
    appendGeo(knuckle, b.p0, b.axis, 0);
  }

  for (const tip of tipNodes) {
    const bulb = new THREE.IcosahedronGeometry(tip.radius, 3);
    bulb.translate(tip.centre.x, tip.centre.y, tip.centre.z);
    appendGeo(bulb, tip.centre, tip.axis, 1);
  }

  const sampler: SurfaceSampler = (sRng, out) => {
    if (tipNodes.length > 0 && sRng.next() < 0.72) {
      const tip = sRng.pick(tipNodes);
      const [sx, sy, sz] = sRng.unitSphere();
      out.normal.set(sx, sy, sz).normalize();
      out.pos.copy(tip.centre).addScaledVector(out.normal, tip.radius);
      out.centre.copy(tip.centre);
      out.axis.copy(tip.axis);
      out.accent = 1;
      out.isCrown = out.normal.dot(tip.axis) > -0.25;
      out.seamDist = 0.2;
      return true;
    }

    const b = sRng.pick(branches);
    const t = sRng.next();
    const omt = 1 - t;
    const pt = new THREE.Vector3()
      .addScaledVector(b.p0, omt * omt)
      .addScaledVector(b.p1, 2 * omt * t)
      .addScaledVector(b.p2, t * t);
    const r = b.rStart + (b.rEnd - b.rStart) * t;
    const ang = sRng.next() * Math.PI * 2;
    const ref = Math.abs(b.axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const pA = new THREE.Vector3().crossVectors(b.axis, ref).normalize();
    const pB = new THREE.Vector3().crossVectors(b.axis, pA).normalize();

    out.normal
      .copy(pA)
      .multiplyScalar(Math.cos(ang))
      .addScaledVector(pB, Math.sin(ang))
      .normalize();
    out.pos.copy(pt).addScaledVector(out.normal, r);
    out.centre.copy(b.p1);
    out.axis.copy(b.axis);
    out.accent = b.isTip ? 0.6 : 0;
    out.isCrown = b.level >= maxLevels - 1;
    out.seamDist = Math.min(t, 1 - t);
    return true;
  };

  return {
    body: {
      position: new Float32Array(positions),
      normal: new Float32Array(normals),
      tint: new Float32Array(tints),
      budCentre: new Float32Array(budCentres),
      budAxis: new Float32Array(budAxes),
      index: null,
    },
    sampler,
  };
}

// ---------------------------------------------------------------------------
// Archetype 4: Metameric Segmented Colony (Florian Plate 16)
// ---------------------------------------------------------------------------
function buildSegmentedColony(
  genome: CreatureGenome,
  _rng: SeededRng,
): { body: BodyMeshBuffers; sampler: SurfaceSampler } {
  const { anatomy } = genome;
  const count = anatomy.segmentCount;
  const taper = anatomy.segmentTaper;
  const collarFrill = anatomy.collarFrill;

  const segNodes: SurfaceNode[] = [];
  const positions: number[] = [];
  const normals: number[] = [];
  const tints: number[] = [];
  const budCentres: number[] = [];
  const budAxes: number[] = [];

  const appendGeo = (
    geo: THREE.BufferGeometry,
    centre: THREE.Vector3,
    axis: THREE.Vector3,
    accent: number,
    shadeVar = 1,
  ) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const pAttr = nonIdx.attributes.position!;
    const nAttr = nonIdx.attributes.normal!;
    for (let i = 0; i < pAttr.count; i++) {
      positions.push(pAttr.getX(i), pAttr.getY(i), pAttr.getZ(i));
      normals.push(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
      tints.push(accent, shadeVar, 0);
      budCentres.push(centre.x, centre.y, centre.z);
      budAxes.push(axis.x, axis.y, axis.z);
    }
    if (nonIdx !== geo) nonIdx.dispose();
    geo.dispose();
  };

  const span = 2.35;
  for (let i = 0; i < count; i++) {
    const t = count > 1 ? i / (count - 1) : 0.5;
    const x = (t - 0.5) * span;
    const archY = Math.sin(t * Math.PI) * 0.28;
    const archZ = Math.sin(t * Math.PI * 1.35) * 0.16;
    const centre = new THREE.Vector3(x, archY, archZ);
    const env = 1 - taper * Math.pow(Math.abs(t - 0.5) * 2, 1.6);
    const radius = (0.37 / Math.pow(count / 6, 0.35)) * env;
    const axis = new THREE.Vector3(0, 1, 0);

    segNodes.push({ centre, radius, axis, parent: null, paleBeads: true });

    const dome = new THREE.IcosahedronGeometry(radius, 3);
    dome.scale(0.88, 1.1, 0.96);
    dome.translate(centre.x, centre.y, centre.z);
    appendGeo(dome, centre, axis, 0, 1.0);

    // Iconic deep translucent terracotta-amber pleated collar curtains hanging & undulating like an octopus skirt!
    if (collarFrill > 0.05) {
      const collar = new THREE.TorusGeometry(radius * 0.98, radius * 0.21 * collarFrill, 22, 84);
      const pAttr = collar.attributes.position!;
      for (let k = 0; k < pAttr.count; k++) {
        const px = pAttr.getX(k);
        const py = pAttr.getY(k);
        const pz = pAttr.getZ(k);
        const ang = Math.atan2(py, px);
        const pleat =
          (Math.sin(ang * 10 + i * 1.7) * 0.16 + Math.sin(ang * 20 + i) * 0.05) * collarFrill;
        pAttr.setXYZ(k, px * (1 + pleat), py * (1 + pleat), pz * 1.65 + pleat * 1.85);
      }
      collar.computeVertexNormals();
      collar.rotateX(Math.PI * 0.5);
      collar.translate(centre.x, centre.y - radius * 0.62, centre.z);

      const nonIdx = collar.index ? collar.toNonIndexed() : collar;
      const npAttr = nonIdx.attributes.position!;
      const nnAttr = nonIdx.attributes.normal!;
      const rootY = centre.y - radius * 0.24;
      const skirtDepth = Math.max(0.25, radius * 1.15 * collarFrill);
      for (let k = 0; k < npAttr.count; k++) {
        const vx = npAttr.getX(k);
        const vy = npAttr.getY(k);
        const vz = npAttr.getZ(k);
        const nx = nnAttr.getX(k);
        const ny = nnAttr.getY(k);
        const nz = nnAttr.getZ(k);
        // Normalized vertical drape [0 at welded top collar -> 1 at flowing pleated bottom skirt hem!]
        const vDrape = Math.min(1, Math.max(0, (rootY - vy) / skirtDepth));
        const acc = 0.36 + vDrape * 0.64;
        const azAngle = Math.atan2(vz - centre.z, vx - centre.x);
        const phaseSeed = (((azAngle / (Math.PI * 2)) + 1) % 1) * 0.24;
        // Local tangential hinge axis around each collar lobe so octopus propulsion flares & sweeps the skirt organically!
        const hx = -Math.sin(azAngle);
        const hz = Math.cos(azAngle);
        positions.push(vx, vy, vz);
        normals.push(nx, ny, nz);
        tints.push(acc, 0.96, phaseSeed);
        budCentres.push(centre.x, rootY, centre.z);
        budAxes.push(hx, 0, hz);
      }
      if (nonIdx !== collar) nonIdx.dispose();
      collar.dispose();
    }

    if (anatomy.parapodiaCount > 0) {
      for (const side of [-1, 1]) {
        const lobe = new THREE.IcosahedronGeometry(radius * 0.36, 2);
        lobe.scale(0.85, 0.72, 1.18);
        lobe.translate(
          centre.x,
          centre.y - radius * 0.8,
          centre.z + side * radius * 0.48,
        );
        appendGeo(lobe, centre, axis, 0.48, 0.88);
      }
    }
  }

  const scaleFactor = anatomy.scale / 1.15;
  for (let i = 0; i < positions.length; i++) {
    positions[i] = positions[i]! * scaleFactor;
    budCentres[i] = budCentres[i]! * scaleFactor;
  }
  for (const n of segNodes) {
    n.centre.multiplyScalar(scaleFactor);
    n.radius *= scaleFactor;
  }

  const sampler: SurfaceSampler = (sRng, out) => {
    const seg = sRng.pick(segNodes);
    const [sx, sy, sz] = sRng.unitSphere();
    out.normal.set(sx, sy, sz).normalize();
    out.pos.set(
      seg.centre.x + out.normal.x * seg.radius * 0.92,
      seg.centre.y + out.normal.y * seg.radius * 1.08,
      seg.centre.z + out.normal.z * seg.radius,
    );
    out.centre.copy(seg.centre);
    out.axis.copy(seg.axis);
    out.accent = out.normal.y < -0.35 ? 1 : 0;
    out.isCrown = out.normal.y > -0.25;
    out.seamDist = 0.25;
    return true;
  };

  return {
    body: {
      position: new Float32Array(positions),
      normal: new Float32Array(normals),
      tint: new Float32Array(tints),
      budCentre: new Float32Array(budCentres),
      budAxis: new Float32Array(budAxes),
      index: null,
    },
    sampler,
  };
}

// ---------------------------------------------------------------------------
// Stackable Surface Modules (Cleanly unit-normalized size multipliers — zero double-scaling!)
// ---------------------------------------------------------------------------
function generateTentacles(
  genome: CreatureGenome,
  sampler: SurfaceSampler,
  lod: LodProfile,
): { layer: InstanceLayerBuffers; stems: THREE.Vector3[] } {
  const { appendages, surfaceModules, macro } = genome;
  if (!surfaceModules.tentacles || appendages.tentacleCount <= 0) {
    return { layer: createEmptyLayer(), stems: [] };
  }

  // Centered at 1.0 when macro.appendageDensity === 0.58 (exact 1:1 Theo baseline)
  const densityMult = lod.densityScale * (0.45 + macro.appendageDensity * 0.95);
  const targetCount = Math.min(1500, Math.round(appendages.tentacleCount * densityMult));
  if (targetCount <= 0) return { layer: createEmptyLayer(), stems: [] };

  const rng = createRng(deriveSeed(genome.seed, 'tentacles'));
  const lenNoise = createValueNoise3D(deriveSeed(genome.seed, 'len-noise'));
  const baldNoise = createValueNoise3D(deriveSeed(genome.seed, 'bald-noise'));

  // Exact Theo spacing uB = 0.062 at thickness = 0.02 (0.02 * 3.1 = 0.062);
  // fine coral/metameric papillae (thickness = 0.012) still pack tightly (~0.037)
  const baseSpacing = Math.max(0.022, Math.min(0.068, appendages.thickness * 3.1));
  const grid = new SpatialHashGrid(baseSpacing / Math.sqrt(Math.max(0.25, densityMult)));
  const builder = new InstanceBuilder(targetCount * 4);
  const stems: THREE.Vector3[] = [];
  const sample: SurfaceSample = {
    pos: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    centre: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    accent: 0,
    isCrown: true,
    seamDist: 1,
  };

  let plantedStems = 0;
  const maxAttempts = targetCount * 80;

  for (let attempt = 0; attempt < maxAttempts && plantedStems < targetCount; attempt++) {
    if (!sampler(rng, sample)) continue;
    if (!sample.isCrown && rng.next() > 0.5) continue;
    if (!grid.hasRoomAt(sample.pos)) continue;

    grid.add(sample.pos);
    plantedStems++;

    const isBald =
      sample.seamDist > appendages.seamFringe &&
      baldNoise(
        sample.pos.x * appendages.baldPatches,
        sample.pos.y * appendages.baldPatches,
        sample.pos.z * appendages.baldPatches,
      ) < appendages.bald;

    if (isBald) continue;
    stems.push(sample.pos.clone());

    const nVal = lenNoise(
      sample.pos.x * appendages.lengthFrequency,
      sample.pos.y * appendages.lengthFrequency,
      sample.pos.z * appendages.lengthFrequency,
    );
    const tLen = Math.max(0, Math.min(1, nVal + (rng.next() - 0.5) * 0.2));
    const len =
      (appendages.lengthMin + (appendages.lengthMax - appendages.lengthMin) * tLen) *
      (sample.isCrown ? 1.0 : 0.8);
    const personality = rng.next();
    const shadeVar = 1 + (rng.next() - 0.5) * 0.16;

    const branches: [number, number, number, number][] = [];
    if (sample.isCrown && rng.next() < appendages.forked) {
      const f1 = rng.range(0.34, 0.58);
      const a1 = rng.next() * Math.PI * 2;
      for (const ang1 of [a1, a1 + Math.PI]) {
        if (rng.next() < appendages.forkedAgain) {
          const f2 = rng.range(f1 + 0.16, 0.84);
          const a2 = rng.next() * Math.PI * 2;
          branches.push([f1, ang1, f2, a2]);
          branches.push([f1, ang1, f2, a2 + Math.PI]);
        } else {
          branches.push([f1, ang1, 2, 0]);
        }
      }
    } else {
      branches.push(NO_FORK);
    }

    // Match Theo's exact biological contrast: crown tentacles use pale/body material (0),
    // non-crown fringe tentacles use dark/accent material (1)
    const accentVal = sample.isCrown ? 0 : 1;
    for (const fork of branches) {
      builder.plant(
        sample.pos,
        sample.normal,
        len,
        personality,
        accentVal,
        shadeVar,
        0,
        fork,
        sample.centre,
        sample.axis,
      );
    }
  }

  return { layer: builder.finish(), stems };
}

function generateBeads(
  genome: CreatureGenome,
  sampler: SurfaceSampler,
  tuftQuery: (p: THREE.Vector3) => number,
  lod: LodProfile,
): InstanceLayerBuffers {
  const { appendages, surfaceModules } = genome;
  if (!surfaceModules.beads) return createEmptyLayer();

  const rng = createRng(deriveSeed(genome.seed, 'beads'));
  const spacing = appendages.beadSpacing * lod.radiusCompensation;
  const grid = new SpatialHashGrid(spacing, Math.min(lod.maxBeads, 40_000));
  const builder = new InstanceBuilder(lod.maxBeads);

  const sample: SurfaceSample = {
    pos: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    centre: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    accent: 0,
    isCrown: true,
    seamDist: 1,
  };

  let consecutiveMisses = 0;
  const maxConsecutiveMisses = 8000;

  for (let i = 0; i < lod.maxBeadIterations && builder.count < lod.maxBeads; i++) {
    if (!sampler(rng, sample)) continue;
    sample.pos.addScaledVector(sample.normal, rng.next() * appendages.beadScatter);
    if (!grid.hasRoomAt(sample.pos)) {
      if (++consecutiveMisses >= maxConsecutiveMisses && builder.count > 2000) break;
      continue;
    }
    consecutiveMisses = 0;

    grid.add(sample.pos);
    const size = rng.range(0.0075, 0.009) * 2 * lod.radiusCompensation;
    const flipAccent = rng.next() < 0.04 ? 1 - sample.accent : sample.accent;
    const shadeVar = 1 + (rng.next() - 0.5) * 0.16;

    builder.plant(
      sample.pos,
      sample.normal,
      size,
      rng.next(),
      flipAccent,
      shadeVar,
      tuftQuery(sample.pos),
      NO_FORK,
      sample.centre,
      sample.axis,
    );
  }

  return builder.finish();
}

function generateScales(
  genome: CreatureGenome,
  sampler: SurfaceSampler,
  lod: LodProfile,
): InstanceLayerBuffers {
  const { appendages, surfaceModules } = genome;
  if (!surfaceModules.scales || appendages.scaleCount <= 0) return createEmptyLayer();

  const target = Math.min(1200, Math.round(appendages.scaleCount * lod.densityScale));
  const rng = createRng(deriveSeed(genome.seed, 'scales'));
  const spacing =
    appendages.scaleSize * (1.1 - appendages.scaleOverlap * 0.62) * lod.radiusCompensation;
  const grid = new SpatialHashGrid(Math.max(0.025, spacing));
  const builder = new InstanceBuilder(target);

  const sample: SurfaceSample = {
    pos: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    centre: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    accent: 0,
    isCrown: true,
    seamDist: 1,
  };

  for (let i = 0; i < target * 40 && builder.count < target; i++) {
    if (!sampler(rng, sample)) continue;
    if (!grid.hasRoomAt(sample.pos)) continue;
    grid.add(sample.pos);

    // Store dimensionless size multiplier [0.85..1.18] * lod comp (shader multiplies by u.scaleSize)
    const sizeMul = rng.range(0.85, 1.18) * lod.radiusCompensation;
    builder.plant(
      sample.pos,
      sample.normal,
      sizeMul,
      rng.next(),
      sample.accent,
      1 + (rng.next() - 0.5) * 0.14,
      0,
      NO_FORK,
      sample.centre,
      sample.axis,
    );
  }

  return builder.finish();
}

function generateOcelli(
  genome: CreatureGenome,
  sampler: SurfaceSampler,
  lod: LodProfile,
): InstanceLayerBuffers {
  const { appendages, surfaceModules } = genome;
  if (!surfaceModules.ocelli || appendages.ocelliCount <= 0) return createEmptyLayer();

  const target = Math.min(400, Math.round(appendages.ocelliCount * lod.densityScale));
  const rng = createRng(deriveSeed(genome.seed, 'ocelli'));
  const grid = new SpatialHashGrid(Math.max(0.03, appendages.ocelliSize * 0.9));
  const builder = new InstanceBuilder(target);

  const sample: SurfaceSample = {
    pos: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    centre: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    accent: 0,
    isCrown: true,
    seamDist: 1,
  };

  const preferSeams = appendages.ocelliRimGlow < 0.45;
  const maxTries = target * (preferSeams ? 95 : 45);
  for (let i = 0; i < maxTries && builder.count < target; i++) {
    if (!sampler(rng, sample)) continue;
    // Crevice porcelain pearls (Florian Plate 05) cluster naturally in valleys between lobes
    if (preferSeams && sample.seamDist > 0.19 && rng.next() > 0.08) continue;
    if (!grid.hasRoomAt(sample.pos)) continue;
    grid.add(sample.pos);

    // Dimensionless power-law size multiplier [0.42..1.75] (shader multiplies by u.ocelliSize)
    const sizeMul = 0.42 + Math.pow(rng.next(), 2.2) * 1.33;
    builder.plant(
      sample.pos,
      sample.normal,
      sizeMul,
      rng.next(),
      1,
      0.95 + rng.next() * 0.1,
      0,
      NO_FORK,
      sample.centre,
      sample.axis,
    );
  }

  return builder.finish();
}

function generateFrills(
  genome: CreatureGenome,
  sampler: SurfaceSampler,
  lod: LodProfile,
): InstanceLayerBuffers {
  const { appendages, surfaceModules } = genome;
  if (!surfaceModules.frills || appendages.frillDensity <= 0.02) return createEmptyLayer();

  const target = Math.min(260, Math.round(180 * appendages.frillDensity * lod.densityScale));
  const rng = createRng(deriveSeed(genome.seed, 'frills'));
  const grid = new SpatialHashGrid(0.095);
  const builder = new InstanceBuilder(target);

  const sample: SurfaceSample = {
    pos: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    centre: new THREE.Vector3(),
    axis: new THREE.Vector3(),
    accent: 0,
    isCrown: true,
    seamDist: 1,
  };

  for (let i = 0; i < target * 40 && builder.count < target; i++) {
    if (!sampler(rng, sample)) continue;
    if (!grid.hasRoomAt(sample.pos)) continue;
    grid.add(sample.pos);

    // Dimensionless size multiplier [0.65..1.25] (shader multiplies by u.frillHeight * 0.55)
    const sizeMul = rng.range(0.65, 1.25);
    builder.plant(
      sample.pos,
      sample.normal,
      sizeMul,
      rng.next(),
      1,
      0.92 + rng.next() * 0.16,
      0,
      NO_FORK,
      sample.centre,
      sample.axis,
    );
  }

  return builder.finish();
}

export function buildCreatureBuffers(
  genome: CreatureGenome,
  lod: LodProfile,
): CreatureGeometryBuffers {
  const t0 = performance.now();

  if (genome.archetype === 'velvet_saddle_disc' || genome.archetype === 'coral_velvet_cup') {
    const organ = buildOrganSpecimen(genome.archetype, genome.seed, lod.densityScale);
    return {
      organ,
      body: {
        position: new Float32Array(0),
        normal: new Float32Array(0),
        tint: new Float32Array(0),
        budCentre: new Float32Array(0),
        budAxis: new Float32Array(0),
        index: null,
      },
      beads: createEmptyLayer(),
      tentacles: createEmptyLayer(),
      scales: createEmptyLayer(),
      ocelli: createEmptyLayer(),
      frills: createEmptyLayer(),
      stats: {
        bodyVertices: organ.stats.bodyVertices,
        beadCount: organ.stats.domeCount,
        tentacleCount: organ.stats.fingerCount,
        scaleCount: 0,
        ocelliCount: 0,
        frillCount: 0,
        buildMs: organ.stats.buildMs,
      },
    };
  }

  const baseRng = createRng(deriveSeed(genome.seed, 'body'));

  let body: BodyMeshBuffers;
  let sampler: SurfaceSampler;

  switch (genome.archetype) {
    case 'nudibranch_ribbon':
      ({ body, sampler } = buildNudibranchRibbon(genome, baseRng));
      break;
    case 'branching_coral':
      ({ body, sampler } = buildBranchingCoral(genome, baseRng));
      break;
    case 'segmented_colony':
      ({ body, sampler } = buildSegmentedColony(genome, baseRng));
      break;
    case 'budding_colony':
    default:
      ({ body, sampler } = buildBuddingColony(genome, baseRng));
      break;
  }

  const { layer: tentacles, stems } = generateTentacles(genome, sampler, lod);
  const tuftQuery = buildTuftDensityQuery(stems);

  const p = new THREE.Vector3();
  const bodyVerts = body.position.length / 3;
  for (let i = 0; i < bodyVerts; i++) {
    const i3 = i * 3;
    p.set(body.position[i3]!, body.position[i3 + 1]!, body.position[i3 + 2]!);
    body.tint[i3 + 2] = tuftQuery(p);
  }

  const beads = generateBeads(genome, sampler, tuftQuery, lod);
  const scales = generateScales(genome, sampler, lod);
  const ocelli = generateOcelli(genome, sampler, lod);
  const frills = generateFrills(genome, sampler, lod);

  if (genome.anatomy.oddness > 0.001 || Math.abs(genome.anatomy.twist) > 0.001) {
    const warp = createDomainWarp(
      deriveSeed(genome.seed, 'warp'),
      genome.anatomy.oddness,
      genome.anatomy.lumps,
      genome.anatomy.twist,
    );
    applyWarpToBody(warp, body);
    applyWarpToLayer(warp, beads);
    applyWarpToLayer(warp, tentacles);
    applyWarpToLayer(warp, scales);
    applyWarpToLayer(warp, ocelli);
    applyWarpToLayer(warp, frills);
  }

  const buildMs = Math.round((performance.now() - t0) * 10) / 10;

  return {
    body,
    beads,
    tentacles,
    scales,
    ocelli,
    frills,
    stats: {
      bodyVertices: bodyVerts,
      beadCount: beads.count,
      tentacleCount: tentacles.count,
      scaleCount: scales.count,
      ocelliCount: ocelli.count,
      frillCount: frills.count,
      buildMs,
    },
  };
}

export function collectTransferables(buffers: CreatureGeometryBuffers): Transferable[] {
  const list: Transferable[] = [];
  if (buffers.organ) {
    const { body, domes, fingers } = buffers.organ;
    list.push(
      body.position.buffer,
      body.normal.buffer,
      body.zones.buffer,
      body.flow.buffer,
      body.cavityAO.buffer,
      body.index.buffer,
    );
    if (domes.count > 0) {
      list.push(
        domes.posRad.buffer,
        domes.normalAo.buffer,
        domes.flowMix.buffer,
        domes.bentSeed.buffer,
      );
    }
    if (fingers.count > 0) {
      list.push(
        fingers.posRad.buffer,
        fingers.normalAo.buffer,
        fingers.flowMix.buffer,
        fingers.bentSeed.buffer,
      );
    }
    return list;
  }

  list.push(
    buffers.body.position.buffer,
    buffers.body.normal.buffer,
    buffers.body.tint.buffer,
    buffers.body.budCentre.buffer,
    buffers.body.budAxis.buffer,
  );
  if (buffers.body.index) list.push(buffers.body.index.buffer);

  const layers = [
    buffers.beads,
    buffers.tentacles,
    buffers.scales,
    buffers.ocelli,
    buffers.frills,
  ];
  for (const layer of layers) {
    if (layer.count === 0) continue;
    list.push(
      layer.root.buffer,
      layer.reach.buffer,
      layer.tint.buffer,
      layer.fork.buffer,
      layer.budCentre.buffer,
      layer.budAxis.buffer,
    );
  }
  return list;
}
