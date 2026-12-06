import type { CreatureGenome, CreatureGenomePatch, LightingMode } from '@hydra/genome';

export type CameraAnglePreset = 'front' | 'three_quarter' | 'macro' | 'top' | 'profile';

export interface CaptureFrameOptions {
  width?: number;
  height?: number;
  format?: 'png' | 'webp';
  angle?: CameraAnglePreset;
}

export interface StudioSessionSnapshot {
  sessionId: string;
  revision: number;
  genome: CreatureGenome;
  renderer: {
    backend: 'webgpu' | 'webgl2' | 'uninitialized';
    fps?: number;
  };
  connectedAt: number;
}

export interface CaptureFrameResult {
  mimeType: 'image/png' | 'image/webp';
  dataBase64: string;
  width: number;
  height: number;
  revision: number;
}

/**
 * Transport-agnostic bridge contract between the Hydra MCP server and live Studio canvases.
 *
 * v1 implementation: local WebSocket relay (`ws://localhost:4319`) paired with a local stdio MCP server.
 * v2 implementation: Cloudflare Durable Objects + Streamable HTTP MCP transport with zero tool-layer changes.
 */
export interface HydraBridgeTransport {
  readonly kind: 'local-ws' | 'cloudflare-do';
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getState(sessionId?: string): Promise<StudioSessionSnapshot>;
  patchGenome(
    patch: CreatureGenomePatch,
    options?: {
      sessionId?: string;
      expectedRevision?: number;
      note?: string;
    },
  ): Promise<StudioSessionSnapshot>;
  setLightingMode(mode: LightingMode, sessionId?: string): Promise<StudioSessionSnapshot>;
  undo(sessionId?: string): Promise<StudioSessionSnapshot>;
  redo(sessionId?: string): Promise<StudioSessionSnapshot>;
  captureFrame(options?: CaptureFrameOptions, sessionId?: string): Promise<CaptureFrameResult>;
}
