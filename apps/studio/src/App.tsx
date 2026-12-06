import {
  ARCHETYPE_SPECS,
  SPECIES_PRESETS,
  applyRevisionPatch,
  createGenomeSession,
  decodeGenomeFromHash,
  encodeGenomeToHash,
  getDefaultPreset,
  mutateGenome,
  redoGenomeSession,
  undoGenomeSession,
  type CreatureArchetype,
  type CreatureGenome,
  type CreatureGenomePatch,
  type LightingMode,
  type SurfaceModules,
} from '@hydra/genome';
import {
  HydraEngine,
  persistQualityPreference,
  type GpuTier,
  type HydraEngineStats,
} from '@hydra/engine';
import { useCallback, useEffect, useRef, useState } from 'react';

function resolveInitialGenome(): CreatureGenome {
  if (typeof window !== 'undefined' && window.location.hash) {
    const decoded = decodeGenomeFromHash(window.location.hash);
    if (decoded) return decoded;
  }
  return getDefaultPreset().genome;
}

const QUALITY_OPTIONS: ReadonlyArray<{ tier: GpuTier; label: string; hint: string }> = [
  { tier: 'high', label: 'Ultra', hint: 'Full detail, depth of field, bloom, up to 2x pixel density' },
  { tier: 'medium', label: 'Balanced', hint: 'Lighter geometry, keeps depth of field and bloom' },
  { tier: 'mobile', label: 'Fast', hint: 'Lightest geometry, no depth of field or bloom' },
];

const QUALITY_LABEL: Record<GpuTier, string> = { high: 'Ultra', medium: 'Balanced', mobile: 'Fast' };

const ARCHETYPE_SHORT: Record<CreatureArchetype, string> = {
  budding_colony: 'colony',
  nudibranch_ribbon: 'ribbon',
  branching_coral: 'coral',
  segmented_colony: 'metameric',
  velvet_saddle_disc: 'organ · disc',
  coral_velvet_cup: 'organ · cup',
};

const HARMONIOUS_PALETTES: readonly {
  body: string;
  accent: string;
  secondary: string;
  root: string;
  warm: string;
}[] = [
  { body: '#c2ceff', accent: '#86657b', secondary: '#98a9ff', root: '#60345a', warm: '#6f5867' },
  { body: '#4c46d4', accent: '#9c5638', secondary: '#8d85ff', root: '#110d1b', warm: '#d48252' },
  { body: '#6746e8', accent: '#e85234', secondary: '#9f7bff', root: '#0d0919', warm: '#ff8a5c' },
  { body: '#ec6074', accent: '#f3be84', secondary: '#5c3c66', root: '#9e2a45', warm: '#ff9ea8' },
  { body: '#bce3d5', accent: '#c96236', secondary: '#769bc7', root: '#2e4c45', warm: '#d99a4e' },
  { body: '#c9e87e', accent: '#bfa8e8', secondary: '#7be0b4', root: '#364d2d', warm: '#d9e38a' },
  { body: '#ede4d5', accent: '#2c3322', secondary: '#c4b095', root: '#3f382d', warm: '#dfd1be' },
  { body: '#2c5be0', accent: '#f5b77a', secondary: '#7098ff', root: '#122059', warm: '#f09e68' },
];

function dismissIntro(): void {
  (window as unknown as { hydraIntroDismiss?: () => void }).hydraIntroDismiss?.();
}

export function App() {
  const [session, setSession] = useState(() => createGenomeSession(resolveInitialGenome()));
  const { genome, past, future } = session;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [stats, setStats] = useState<HydraEngineStats | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<HydraEngine | null>(null);
  const initialGenomeRef = useRef(genome);
  const lastChangedPathsRef = useRef<string[] | undefined>(undefined);
  const skipNextEngineSyncRef = useRef(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const hideUi =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('ui') === '0';

  const theme = genome.lightingMode === 'abyssal_dark' ? 'dark' : 'light';

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const hash = encodeGenomeToHash(genome);
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', hash);
    }
  }, [genome]);

  // Close custom species popover on outside click or Escape
  useEffect(() => {
    if (!presetMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setPresetMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresetMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [presetMenuOpen]);

  // Mount universal WebGPU / WebGL2 engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let created: HydraEngine | null = null;

    HydraEngine.create({
      canvas,
      initialGenome: initialGenomeRef.current,
      onStats: (next) => {
        if (!cancelled) setStats(next);
      },
      onError: (err) => {
        if (!cancelled) setEngineError(err.message);
      },
    })
      .then((engine) => {
        if (cancelled) {
          engine.dispose();
          return;
        }
        created = engine;
        engineRef.current = engine;
        setEngineError(null);
        // Hand off from the inline HTML intro: wait for the first specimen, then grow it in as the intro dissolves
        void engine.waitForIdle().then(() => {
          if (cancelled) return;
          engine.playIntroUnfurl();
          dismissIntro();
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setEngineError(err instanceof Error ? err.message : String(err));
          dismissIntro();
        }
      });

    return () => {
      cancelled = true;
      engineRef.current = null;
      created?.dispose();
    };
  }, []);

  const commitPatch = useCallback(
    (patch: CreatureGenomePatch, note?: string, source: 'human' | 'preset' = 'human') => {
      setSession((prev) => {
        const result = applyRevisionPatch(prev, patch, { source, note });
        if (!result.ok) return prev;
        lastChangedPathsRef.current = result.merge.changedPaths;
        return result.session;
      });
    },
    [],
  );

  // Synchronize genome mutations cleanly to the GPU/Worker engine after React commits state
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (skipNextEngineSyncRef.current) {
      skipNextEngineSyncRef.current = false;
      return;
    }
    engine.applyGenome(genome, lastChangedPathsRef.current);
    lastChangedPathsRef.current = undefined;
  }, [genome]);

  const selectPreset = useCallback(
    (presetId: string) => {
      const preset = SPECIES_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      commitPatch(preset.genome, `Preset ${preset.id}`, 'preset');
      setPresetMenuOpen(false);
    },
    [commitPatch],
  );

  // Expose inspection bridge for parity harness & live MCP testing
  useEffect(() => {
    const api = {
      selectPreset,
      selectPresetSync: async (presetId: string) => {
        const preset = SPECIES_PRESETS.find((p) => p.id === presetId);
        if (!preset || !engineRef.current) return;
        skipNextEngineSyncRef.current = true;
        commitPatch(preset.genome, `Preset ${preset.id}`, 'preset');
        engineRef.current.applyGenome(preset.genome, undefined, { immediate: true });
        await engineRef.current.waitForIdle();
      },
      setLightingModeSync: async (mode: 'light_studio' | 'abyssal_dark') => {
        commitPatch({ lightingMode: mode });
        await new Promise((r) => setTimeout(r, 120));
        await engineRef.current?.waitForIdle();
      },
      applyPatchSync: async (
        patch: CreatureGenomePatch,
        opts?: { immediate?: boolean },
      ) => {
        const engine = engineRef.current;
        if (!engine) return;
        const current = engine.getGenome();
        const next = applyRevisionPatch(createGenomeSession(current), patch, {
          source: 'system',
        });
        if (!next.ok) return;
        skipNextEngineSyncRef.current = true;
        commitPatch(patch, 'Sync patch');
        engine.applyGenome(next.session.genome, next.merge.changedPaths, {
          immediate: opts?.immediate ?? true,
        });
        await engine.waitForIdle();
      },
      playIntroUnfurl: () => engineRef.current?.playIntroUnfurl(),
      setManualRenderMode: (enabled: boolean) => engineRef.current?.setManualRenderMode(enabled),
      setCameraPose: (
        pos: [number, number, number],
        target?: [number, number, number],
        fov?: number,
      ) => engineRef.current?.setCameraPose(pos, target, fov),
      stepAndRenderFrame: (dt: number) => engineRef.current?.stepAndRenderFrame(dt),
      waitForIdle: () => engineRef.current?.waitForIdle() ?? Promise.resolve(),
      setCameraPreset: (angle: 'front' | 'three_quarter' | 'macro' | 'top' | 'profile') =>
        engineRef.current?.setCameraPreset(angle),
      captureFrame: (angle?: 'front' | 'three_quarter' | 'macro' | 'top' | 'profile') =>
        engineRef.current?.captureFrame({ format: 'png', angle }),
      advanceSimulation: (seconds: number) => engineRef.current?.advanceSimulation(seconds),
      setQualityTier: (tier: GpuTier) => engineRef.current?.setQualityTier(tier),
      getCapabilities: () => engineRef.current?.capabilities ?? null,
    };
    (window as unknown as { __HYDRA__?: typeof api }).__HYDRA__ = api;
    return () => {
      delete (window as unknown as { __HYDRA__?: typeof api }).__HYDRA__;
    };
  }, [commitPatch, selectPreset]);

  // Keyboard shortcuts: Space/P pause, Cmd/Ctrl+Z undo
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement) return;
      if (ev.code === 'KeyP' || ev.code === 'Space') {
        ev.preventDefault();
        commitPatch({ motion: { paused: !genome.motion.paused } }, 'Toggle playback');
      } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        setSession((prev) => {
          const next = ev.shiftKey ? redoGenomeSession(prev).session : undoGenomeSession(prev).session;
          engineRef.current?.applyGenome(next.genome);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commitPatch, genome.motion.paused]);

  /**
   * Snappy, zero-snap 60fps living GPU metamorphosis!
   * Morphs continuous proportions, fork reach, curl, tactile finish, wave rhythm, and harmonious palette
   * smoothly on the GPU without ever stalling or snapping geometry.
   */
  const handleMutate = () => {
    const hash = ((genome.seed * 2654435761 + (session.revision + 1) * 1597334677) >>> 0);
    const rand = (salt: number) => {
      let x = (hash ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
      x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
      return ((x ^ (x >>> 13)) >>> 0) / 4294967296;
    };
    const palette = HARMONIOUS_PALETTES[Math.floor(rand(1) * HARMONIOUS_PALETTES.length)]!;
    const isOrgan =
      genome.archetype === 'velvet_saddle_disc' || genome.archetype === 'coral_velvet_cup';

    commitPatch(
      {
        macro: {
          translucency: Number((0.35 + rand(2) * 0.55).toFixed(2)),
          wetness: Number((0.25 + rand(3) * 0.65).toFixed(2)),
          iridescence: Number((isOrgan ? rand(4) * 0.15 : rand(4) * 0.65).toFixed(2)),
          motionEnergy: Number((0.3 + rand(5) * 0.55).toFixed(2)),
        },
        appendages: {
          thickness: Number((0.014 + rand(6) * 0.018).toFixed(3)),
          knobLength: Number((0.035 + rand(7) * 0.065).toFixed(3)),
          forkSpread: Number((0.55 + rand(8) * 0.72).toFixed(2)),
          stiff: Number((0.22 + rand(9) * 0.55).toFixed(2)),
          beadSize: Number((1.25 + rand(10) * 1.55).toFixed(2)),
        },
        tone: {
          bodyColor: palette.body,
          accentColor: palette.accent,
          secondaryAccentColor: palette.secondary,
          rootTone: palette.root,
          warmTone: palette.warm,
        },
        lighting: {
          roomTurn: Math.round(-160 + rand(11) * 320),
        },
        motion: {
          wave: Number((0.22 + rand(12) * 0.58).toFixed(2)),
          sway: Number((0.25 + rand(13) * 0.55).toFixed(2)),
        },
      },
      'Live GPU morph',
    );
  };

  /** Structural seed evolution with smooth staggered organic bloom-unfurl. */
  const handleEvolve = () => {
    const next = mutateGenome(genome, {
      amount: 0.28,
      mutationSeed: (genome.seed * 2654435761 + session.revision * 97) >>> 0,
    });
    commitPatch(next, 'Evolve form');
  };

  /**
   * Physical studio backdrop swap (Light Studio ↔ Dark Studio):
   * Keeps physical materials unchanged and smoothly glides only seamless paper, bounce, and silhouette rim.
   */
  const toggleLightingMode = () => {
    const nextMode: LightingMode =
      genome.lightingMode === 'light_studio' ? 'abyssal_dark' : 'light_studio';
    const isTheo = genome.presetId === 'abyssal-organism';
    const isOrgan =
      genome.archetype === 'velvet_saddle_disc' || genome.archetype === 'coral_velvet_cup';

    commitPatch(
      {
        lightingMode: nextMode,
        tone:
          nextMode === 'light_studio'
            ? { backdropCenter: '#dfe4ea', backdropEdge: '#c5ccd6' }
            : isTheo
              ? { backdropCenter: '#0a222e', backdropEdge: '#101113' }
              : { backdropCenter: '#161f28', backdropEdge: '#0a0d12' },
        lighting:
          nextMode === 'light_studio'
            ? isOrgan
              ? {
                  topLight: 1.65,
                  backLight: 0.78,
                  fillLight: 0.62,
                  reflections: 0.55,
                  accentTopLight: 1.65,
                  accentBackLight: 0.92,
                  accentReflections: 0.6,
                }
              : {
                  topLight: 1.25,
                  backLight: 0.85,
                  fillLight: 0.58,
                  reflections: 0.58,
                  accentTopLight: 1.15,
                  accentBackLight: 0.95,
                  accentReflections: 0.62,
                }
            : isTheo
              ? {
                  topLight: 0.2,
                  backLight: 0.23,
                  fillLight: 0.15,
                  reflections: 0.21,
                  accentTopLight: 0.36,
                  accentBackLight: 0.61,
                  accentReflections: 0.28,
                }
              : isOrgan
                ? {
                    topLight: 1.55,
                    backLight: 1.05,
                    fillLight: 0.3,
                    reflections: 0.48,
                    accentTopLight: 1.55,
                    accentBackLight: 1.15,
                    accentReflections: 0.52,
                  }
                : {
                    topLight: 0.52,
                    backLight: 0.78,
                    fillLight: 0.2,
                    reflections: 0.34,
                    accentTopLight: 0.62,
                    accentBackLight: 0.92,
                    accentReflections: 0.4,
                  },
        lens: {
          bloomStrength: 0,
          bloomThreshold: 1.25,
        },
      },
      `Studio ${nextMode}`,
    );
  };

  const handleExportPng = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    const shot = await engine.captureFrame({ format: 'png' });
    const a = document.createElement('a');
    a.href = shot.dataUrl;
    a.download = `hydra-${genome.presetId ?? genome.archetype}-${genome.seed}.png`;
    a.click();
  };

  const toggleModule = (key: keyof SurfaceModules) => {
    const nextVal = !genome.surfaceModules[key];
    const extraAppendages: CreatureGenomePatch['appendages'] = {};
    if (key === 'scales' && nextVal && genome.appendages.scaleCount === 0) {
      extraAppendages.scaleCount = 720;
    }
    if (key === 'ocelli' && nextVal && genome.appendages.ocelliCount === 0) {
      extraAppendages.ocelliCount = 140;
    }
    if (key === 'tentacles' && nextVal && genome.appendages.tentacleCount === 0) {
      extraAppendages.tentacleCount = 620;
    }
    commitPatch(
      {
        surfaceModules: { [key]: nextVal },
        ...(Object.keys(extraAppendages).length > 0 ? { appendages: extraAppendages } : {}),
      },
      `Toggle ${key}`,
    );
  };

  return (
    <main className="relative h-full w-full overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className="block h-full w-full touch-none cursor-grab active:cursor-grabbing"
      />

      {engineError && (
        <div
          className="hydra-glass fixed top-[max(1rem,env(safe-area-inset-top))] left-1/2 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl px-4 py-2 text-xs"
          style={{ color: 'var(--accent)' }}
        >
          Renderer error: {engineError}
        </div>
      )}

      {/* Quiet top-left specimen whisper — zero visual clutter */}
      {!hideUi && (
      <header className="pointer-events-none fixed top-[max(1rem,env(safe-area-inset-top))] left-[max(1rem,env(safe-area-inset-left))] flex max-w-[calc(100vw-2rem)] items-center gap-2 text-xs sm:top-5 sm:left-5 sm:gap-2.5">
        <span
          role="img"
          aria-label="hdra"
          className="inline-block h-[18px] w-[18px] shrink-0 transition-colors"
          style={{
            backgroundColor: stats?.rebuilding ? 'var(--accent)' : 'var(--ink)',
            WebkitMask: 'url(/logo.png) center / contain no-repeat',
            mask: 'url(/logo.png) center / contain no-repeat',
          }}
        />
        <span className="truncate font-medium tracking-[-0.01em]" style={{ color: 'var(--ink)' }}>
          {genome.name}
        </span>
        {stats && (
          <span className="mono shrink-0 text-[11px] opacity-65" style={{ color: 'var(--foreground)' }}>
            {stats.backend === 'webgpu' ? 'GPU' : 'GL2'} · {stats.fps}
            {stats.gpuTier !== 'high' ? ` · ${QUALITY_LABEL[stats.gpuTier]}` : ''}
          </span>
        )}
      </header>
      )}

      {/* Tier 2: Sculpt Drawer — calm right tray on desktop, smooth non-overlapping bottom sheet on phones */}
      {!hideUi && drawerOpen && (
        <aside
          aria-label="Sculpt controls"
          className="hydra-glass hydra-sheet fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-20 flex max-h-[50dvh] flex-col gap-4 overflow-y-auto overscroll-contain rounded-2xl p-4 text-xs sm:top-4 sm:right-4 sm:bottom-20 sm:left-auto sm:max-h-none sm:w-[276px] sm:gap-5"
        >
          <div className="flex items-center justify-between">
            <span className="font-medium tracking-[-0.01em]" style={{ color: 'var(--ink)' }}>
              Sculpt
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={past.length === 0}
                onClick={() =>
                  setSession((prev) => {
                    const next = undoGenomeSession(prev).session;
                    engineRef.current?.applyGenome(next.genome);
                    return next;
                  })
                }
                className="hydra-btn cursor-pointer rounded-md px-2 py-0.5 text-[11px] disabled:pointer-events-none disabled:opacity-30"
              >
                Undo
              </button>
              <button
                type="button"
                disabled={future.length === 0}
                onClick={() =>
                  setSession((prev) => {
                    const next = redoGenomeSession(prev).session;
                    engineRef.current?.applyGenome(next.genome);
                    return next;
                  })
                }
                className="hydra-btn cursor-pointer rounded-md px-2 py-0.5 text-[11px] disabled:pointer-events-none disabled:opacity-30"
              >
                Redo
              </button>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close sculpt drawer"
                className="hydra-btn cursor-pointer rounded-md px-1.5 py-0.5 text-sm leading-none"
              >
                ×
              </button>
            </div>
          </div>

          {/* Render Quality */}
          {stats && (
            <section className="flex flex-col gap-2">
              <span className="text-[11px] font-medium" style={{ color: 'var(--foreground)' }}>
                Render Quality
              </span>
              <div role="radiogroup" aria-label="Render quality" className="grid grid-cols-3 gap-1.5">
                {QUALITY_OPTIONS.map((item) => {
                  const active = stats.gpuTier === item.tier;
                  return (
                    <button
                      key={item.tier}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      title={item.hint}
                      onClick={() => {
                        persistQualityPreference(item.tier);
                        engineRef.current?.setQualityTier(item.tier);
                      }}
                      className="cursor-pointer rounded-lg px-2 py-1.5 text-center text-[11px] font-medium transition-colors"
                      style={{
                        background: active ? 'var(--ink)' : 'var(--surface)',
                        color: active ? 'var(--background)' : 'var(--ink)',
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Body Plan */}
          <section className="flex flex-col gap-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--foreground)' }}>
              Body Plan
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {ARCHETYPE_SPECS.map((arch) => {
                const active = genome.archetype === arch.id;
                return (
                  <button
                    key={arch.id}
                    type="button"
                    onClick={() =>
                      commitPatch(
                        { archetype: arch.id as CreatureArchetype, presetId: null },
                        `Archetype ${arch.id}`,
                      )
                    }
                    className="cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors"
                    style={{
                      background: active ? 'var(--ink)' : 'var(--surface)',
                      color: active ? 'var(--background)' : 'var(--ink)',
                    }}
                  >
                    {arch.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Stackable Surface Modules */}
          <section className="flex flex-col gap-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--foreground)' }}>
              Anatomy Layers
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(['tentacles', 'beads', 'frills', 'scales', 'ocelli'] as const).map((mod) => {
                const active = genome.surfaceModules[mod];
                return (
                  <button
                    key={mod}
                    type="button"
                    onClick={() => toggleModule(mod)}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium capitalize transition-colors"
                    style={{
                      background: active ? 'var(--ink)' : 'var(--surface)',
                      color: active ? 'var(--background)' : 'var(--foreground)',
                    }}
                  >
                    {mod}
                  </button>
                );
              })}
            </div>
          </section>

          {/* High-Impact Live GPU-Smoothed Knobs */}
          <section className="flex flex-col gap-2.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--foreground)' }}>
              Tactile & Living Form
            </span>

            <DialRow
              label="Unit Scale"
              value={genome.appendages.beadSize}
              min={0.6}
              max={3}
              step={0.05}
              onChange={(v) => commitPatch({ appendages: { beadSize: v } })}
            />
            <DialRow
              label="Reach & Spread"
              value={genome.appendages.forkSpread}
              min={0.2}
              max={1.45}
              step={0.02}
              onChange={(v) => commitPatch({ appendages: { forkSpread: v } })}
            />
            <DialRow
              label="Surface Feel"
              value={genome.macro.wetness}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => commitPatch({ macro: { wetness: v } })}
            />
            <DialRow
              label="Translucency"
              value={genome.macro.translucency}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => commitPatch({ macro: { translucency: v }, optics: { seeThrough: v } })}
            />
            <DialRow
              label="Iridescence"
              value={genome.optics.iridescence}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) =>
                commitPatch({ optics: { iridescence: v }, macro: { iridescence: v } })
              }
            />
            <DialRow
              label="Life & Sway"
              value={genome.macro.motionEnergy}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => commitPatch({ macro: { motionEnergy: v } })}
            />
            <DialRow
              label="Macro Lens"
              value={genome.lens.blur}
              min={0}
              max={10}
              step={0.1}
              onChange={(v) => commitPatch({ lens: { blur: v } })}
            />
          </section>

          {/* Pigment Swatches */}
          <section className="flex flex-col gap-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--foreground)' }}>
              Pigment
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['Body', 'bodyColor'],
                  ['Accent', 'accentColor'],
                  ['Rim', 'secondaryAccentColor'],
                ] as const
              ).map(([label, key]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 transition-colors hover:opacity-90"
                  style={{ background: 'var(--surface)' }}
                >
                  <span
                    className="relative h-3.5 w-3.5 shrink-0 overflow-hidden rounded-full"
                    style={{
                      backgroundColor: genome.tone[key],
                      boxShadow: 'inset 0 0 0 1px var(--border-strong)',
                    }}
                  >
                    <input
                      type="color"
                      value={genome.tone[key]}
                      onChange={(e) => commitPatch({ tone: { [key]: e.target.value } })}
                      className="absolute inset-0 cursor-pointer opacity-0"
                    />
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--ink)' }}>
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </section>

          {stats && (
            <div
              className="mono mt-auto border-t pt-3 text-[10px] leading-relaxed"
              style={{ borderColor: 'var(--border)', color: 'var(--foreground)' }}
            >
              {stats.bodyVertices.toLocaleString()}v · {stats.beadCount.toLocaleString()} beads ·{' '}
              {stats.tentacleCount.toLocaleString()} cerata
              {stats.scaleCount > 0 ? ` · ${stats.scaleCount} scales` : ''}
              {stats.ocelliCount > 0 ? ` · ${stats.ocelliCount} ocelli` : ''}
              <br />
              seed #{genome.seed} · {stats.buildMs}ms
            </div>
          )}
        </aside>
      )}

      {/* Tier 1: Quiet Floating Micro-Dock with Custom Species Popover (Responsive across phones, tablets & desktop) */}
      {!hideUi && (
      <div
        ref={menuRef}
        className="pointer-events-none fixed inset-x-2 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-20 flex flex-col items-center sm:inset-x-auto sm:bottom-5 sm:left-1/2 sm:-translate-x-1/2"
      >
        {presetMenuOpen && (
          <div
            role="listbox"
            aria-label="Species specimens"
            className="hydra-glass hydra-sheet pointer-events-auto absolute bottom-full left-1/2 mb-2 max-h-[55dvh] w-[min(18rem,calc(100vw-24px))] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-2xl p-1.5 sm:left-0 sm:w-72 sm:translate-x-0"
          >
            {SPECIES_PRESETS.map((preset) => {
              const active = genome.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => selectPreset(preset.id)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors"
                  style={{
                    background: active ? 'var(--surface)' : 'transparent',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex shrink-0 -space-x-1">
                      {[preset.genome.tone.bodyColor, preset.genome.tone.accentColor].map(
                        (hex, i) => (
                          <span
                            key={`${hex}-${i}`}
                            className="h-3 w-3 rounded-full"
                            style={{
                              backgroundColor: hex,
                              boxShadow: 'inset 0 0 0 1px var(--border-strong)',
                            }}
                          />
                        ),
                      )}
                    </span>
                    <span
                      className="truncate text-xs font-medium tracking-[-0.01em]"
                      style={{ color: 'var(--ink)' }}
                    >
                      {preset.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="mono text-[10px]" style={{ color: 'var(--foreground)' }}>
                      {ARCHETYPE_SHORT[preset.genome.archetype]}
                    </span>
                    {active && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--accent)' }}
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <nav
          aria-label="Specimen controls"
          className="hydra-dock no-scrollbar pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto p-1 text-xs whitespace-nowrap"
        >
          <button
            type="button"
            aria-expanded={presetMenuOpen}
            aria-label={`Select species: ${genome.name}`}
            onClick={() => {
              setPresetMenuOpen((o) => {
                if (!o) setDrawerOpen(false);
                return !o;
              });
            }}
            className="hydra-btn flex min-w-0 shrink cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 font-medium sm:shrink-0 sm:gap-2 sm:px-3"
            style={{ color: 'var(--ink)' }}
          >
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{
                backgroundColor: genome.tone.bodyColor,
                boxShadow: 'inset 0 0 0 1px var(--border-strong)',
              }}
            />
            <span className="hidden max-w-40 truncate tracking-[-0.01em] sm:inline">{genome.name}</span>
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              className="shrink-0 opacity-55 transition-transform"
              style={{ transform: presetMenuOpen ? 'rotate(180deg)' : 'none' }}
            >
              <path
                d="M2.25 3.75L5 6.5L7.75 3.75"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <span className="mx-0.5 h-3.5 w-px shrink-0" style={{ backgroundColor: 'var(--border-strong)' }} />

          <button
            type="button"
            onClick={handleMutate}
            title="Snappy live GPU metamorphosis"
            className="hydra-btn shrink-0 cursor-pointer rounded-full px-2 py-1.5 font-medium sm:px-2.5"
            style={{ color: 'var(--ink)' }}
          >
            Morph
          </button>

          <button
            type="button"
            onClick={handleEvolve}
            title="Grow a new structural seed"
            className="hydra-btn shrink-0 cursor-pointer rounded-full px-2 py-1.5 font-medium sm:px-2.5"
          >
            Evolve
          </button>

          <button
            type="button"
            onClick={toggleLightingMode}
            aria-label={genome.lightingMode === 'light_studio' ? 'Switch to Abyss dark studio' : 'Switch to Light studio'}
            title={genome.lightingMode === 'light_studio' ? 'Light studio' : 'Abyss dark studio'}
            className="hydra-btn flex shrink-0 cursor-pointer items-center justify-center rounded-full px-2 py-1.5 font-medium sm:px-2.5"
          >
            <span className="hidden sm:inline">{genome.lightingMode === 'light_studio' ? 'Light' : 'Abyss'}</span>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className="sm:hidden" aria-hidden="true">
              {genome.lightingMode === 'light_studio' ? (
                <path d="M8 2.25V3.5M8 12.5V13.75M3.93 3.93L4.82 4.82M11.18 11.18L12.07 12.07M2.25 8H3.5M12.5 8H13.75M3.93 12.07L4.82 11.18M11.18 4.82L12.07 3.93M10.75 8A2.75 2.75 0 1 1 5.25 8A2.75 2.75 0 0 1 10.75 8Z" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
              ) : (
                <path d="M12.8 9.85A5.25 5.25 0 0 1 6.15 3.2A5.25 5.25 0 1 0 12.8 9.85Z" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
              )}
            </svg>
          </button>

          <button
            type="button"
            onClick={() => commitPatch({ motion: { paused: !genome.motion.paused } })}
            aria-label={genome.motion.paused ? 'Play animation' : 'Pause animation'}
            title={genome.motion.paused ? 'Play' : 'Pause'}
            className="hydra-btn flex shrink-0 cursor-pointer items-center justify-center rounded-full px-2 py-1.5 font-medium sm:px-2.5"
          >
            <span className="hidden sm:inline">{genome.motion.paused ? 'Play' : 'Pause'}</span>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" className="sm:hidden" aria-hidden="true">
              {genome.motion.paused ? (
                <path d="M5 3.5L12.5 8L5 12.5V3.5Z" fill="currentColor" />
              ) : (
                <path d="M5.25 3.75V12.25M10.75 3.75V12.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              )}
            </svg>
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawerOpen((o) => {
                if (!o) setPresetMenuOpen(false);
                return !o;
              });
            }}
            className="shrink-0 cursor-pointer rounded-full px-2.5 py-1.5 font-medium transition-colors sm:px-3"
            style={{
              background: drawerOpen ? 'var(--ink)' : 'transparent',
              color: drawerOpen ? 'var(--background)' : 'var(--ink)',
            }}
          >
            Sculpt
          </button>

          <button
            type="button"
            onClick={handleExportPng}
            aria-label="Export PNG"
            title="Export PNG"
            className="hydra-btn flex shrink-0 cursor-pointer items-center justify-center rounded-full px-2 py-1.5 font-medium sm:px-2.5"
          >
            <span className="hidden sm:inline">PNG</span>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" className="sm:hidden" aria-hidden="true">
              <path d="M8 2.75V10.25M8 10.25L5.25 7.5M8 10.25L10.75 7.5M3.25 12.75H12.75" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </nav>
      </div>
      )}
    </main>
  );
}

function DialRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between text-[11px]">
        <span style={{ color: 'var(--ink)' }}>{label}</span>
        <span className="mono text-[10px]" style={{ color: 'var(--foreground)' }}>
          {value.toFixed(step >= 0.1 ? 1 : 2)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="hydra-range"
      />
    </div>
  );
}
