import type { CreatureGenome } from '@hydra/genome';
import type { LodProfile } from '../capabilities.js';
import { buildCreatureBuffers, type CreatureGeometryBuffers } from './procedural.js';
import type { WorkerBuildRequest, WorkerBuildResponse } from './worker.js';

interface PendingJob {
  genome: CreatureGenome;
  lod: LodProfile;
  resolve: (b: CreatureGeometryBuffers | null) => void;
}

/**
 * Manages asynchronous Web Worker geometry builds with zero-copy transferable buffers,
 * stale-request superseding, and transparent synchronous fallback if Worker loading fails.
 */
export class GeometryWorkerClient {
  private worker: Worker | null = null;
  private nextId = 0;
  private latestId = 0;
  private pending = new Map<number, PendingJob>();

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (ev: MessageEvent<WorkerBuildResponse>) => {
          const { id, buffers } = ev.data;
          const entry = this.pending.get(id);
          if (!entry) return;
          this.pending.delete(id);
          entry.resolve(id === this.latestId ? buffers : null);
        };
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
          // Seamlessly fulfill pending builds via fallback instead of stalling startup
          const jobs = Array.from(this.pending.entries());
          this.pending.clear();
          for (const [id, job] of jobs) {
            if (id === this.latestId) {
              job.resolve(buildCreatureBuffers(job.genome, job.lod));
            } else {
              job.resolve(null);
            }
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  build(genome: CreatureGenome, lod: LodProfile): Promise<CreatureGeometryBuffers | null> {
    const id = ++this.nextId;
    this.latestId = id;

    if (!this.worker) {
      return Promise.resolve(buildCreatureBuffers(genome, lod));
    }

    return new Promise((resolve) => {
      this.pending.set(id, { genome, lod, resolve });
      const msg: WorkerBuildRequest = { id, genome, lod };
      this.worker!.postMessage(msg);
    });
  }

  dispose(): void {
    for (const [, p] of this.pending) p.resolve(null);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }
}
