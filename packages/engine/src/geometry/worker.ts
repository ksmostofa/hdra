import type { CreatureGenome } from '@hydra/genome';
import type { LodProfile } from '../capabilities.js';
import {
  buildCreatureBuffers,
  collectTransferables,
  type CreatureGeometryBuffers,
} from './procedural.js';

export interface WorkerBuildRequest {
  id: number;
  genome: CreatureGenome;
  lod: LodProfile;
}

export interface WorkerBuildResponse {
  id: number;
  buffers: CreatureGeometryBuffers;
}

const workerScope = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<WorkerBuildRequest>) => void) | null;
  postMessage: (msg: WorkerBuildResponse, transfer: Transferable[]) => void;
};

workerScope.onmessage = (ev: MessageEvent<WorkerBuildRequest>) => {
  const { id, genome, lod } = ev.data;
  const buffers = buildCreatureBuffers(genome, lod);
  const transferables = collectTransferables(buffers);
  workerScope.postMessage({ id, buffers }, transferables);
};
