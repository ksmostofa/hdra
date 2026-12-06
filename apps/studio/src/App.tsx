import {
  SPECIES_PRESETS,
  applyRevisionPatch,
  createGenomeSession,
  decodeGenomeFromHash,
  encodeGenomeToHash,
  getDefaultPreset,
  mutateGenome,
  type CreatureGenome,
  type LightingMode,
} from '@hydra/genome';
import { HDRI_ASSET_PATHS } from '@hydra/engine';
import { useEffect, useMemo, useState } from 'react';

function resolveInitialGenome(): CreatureGenome {
  if (typeof window !== 'undefined' && window.location.hash) {
    const decoded = decodeGenomeFromHash(window.location.hash);
    if (decoded) return decoded;
  }
  return getDefaultPreset().genome;
}

export function App() {
  const [session, setSession] = useState(() => createGenomeSession(resolveInitialGenome()));
  const { genome, revision } = session;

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

  const activePreset = useMemo(
    () => SPECIES_PRESETS.find((preset) => preset.id === genome.presetId) ?? null,
    [genome.presetId],
  );

  const selectPreset = (presetId: string) => {
    const preset = SPECIES_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSession((prev) => {
      const result = applyRevisionPatch(prev, preset.genome, {
        source: 'preset',
        note: `Apply preset ${preset.id}`,
      });
      return result.ok ? result.session : prev;
    });
  };

  const handleMutate = () => {
    setSession((prev) => {
      const next = mutateGenome(prev.genome, {
        amount: 0.28,
        mutationSeed: (prev.genome.seed * 2654435761 + prev.revision * 97) >>> 0,
      });
      const result = applyRevisionPatch(prev, next, {
        source: 'human',
        note: 'Mutate specimen',
      });
      return result.ok ? result.session : prev;
    });
  };

  const toggleLightingMode = () => {
    const nextMode: LightingMode =
      genome.lightingMode === 'light_studio' ? 'abyssal_dark' : 'light_studio';
    setSession((prev) => {
      const result = applyRevisionPatch(
        prev,
        {
          lightingMode: nextMode,
          tone:
            nextMode === 'light_studio'
              ? { backdropCenter: '#eaedf0', backdropEdge: '#ced4db' }
              : { backdropCenter: '#13181e', backdropEdge: '#090a0d' },
        },
        { source: 'human', note: `Switch studio lighting to ${nextMode}` },
      );
      return result.ok ? result.session : prev;
    });
  };

  const backdropStyle = {
    background: `radial-gradient(circle at 50% 44%, ${genome.tone.backdropCenter} 0%, ${genome.tone.backdropEdge} 100%)`,
  };

  return (
    <main className="relative h-full w-full overflow-hidden select-none" style={backdropStyle}>
      {/* Phase 1 WebGPU + WebGL2 full-bleed canvas mount point */}
      <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
        <div
          className="mb-5 flex items-center gap-2 rounded-full px-3 py-1 text-xs"
          style={{
            backgroundColor: 'var(--surface-glass)',
            boxShadow: 'var(--tray-shadow)',
            color: 'var(--foreground)',
          }}
        >
          <span
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: 'var(--accent)' }}
          />
          <span className="mono tracking-tight">HYDRA · PHASE 0 CONTRACT</span>
        </div>

        <h1 className="text-2xl font-medium tracking-tight" style={{ color: 'var(--ink)' }}>
          {genome.name}
        </h1>
        <p className="mt-2 max-w-md text-sm" style={{ color: 'var(--foreground)' }}>
          {activePreset?.subtitle ?? 'Mutated procedural specimen ready for Phase 1 WebGPU/WebGL2 rendering.'}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs">
          <span
            className="mono rounded-full px-2.5 py-1"
            style={{ backgroundColor: 'var(--surface-glass)', color: 'var(--ink)', boxShadow: 'var(--tray-shadow)' }}
          >
            {genome.archetype}
          </span>
          <span
            className="mono rounded-full px-2.5 py-1"
            style={{ backgroundColor: 'var(--surface-glass)', color: 'var(--foreground)', boxShadow: 'var(--tray-shadow)' }}
          >
            seed #{genome.seed}
          </span>
          <span
            className="mono rounded-full px-2.5 py-1"
            style={{ backgroundColor: 'var(--surface-glass)', color: 'var(--foreground)', boxShadow: 'var(--tray-shadow)' }}
          >
            rev {revision}
          </span>
          <span
            className="mono rounded-full px-2.5 py-1"
            style={{ backgroundColor: 'var(--surface-glass)', color: 'var(--foreground)', boxShadow: 'var(--tray-shadow)' }}
          >
            {Object.keys(HDRI_ASSET_PATHS).length} CC0 HDRIs ready
          </span>
        </div>

        {/* Palette Swatch Strip */}
        <div className="mt-5 flex items-center gap-1.5">
          {[genome.tone.bodyColor, genome.tone.accentColor, genome.tone.secondaryAccentColor, genome.tone.rootTone].map(
            (color, idx) => (
              <span
                key={`${color}-${idx}`}
                title={color}
                className="h-4 w-4 rounded-full"
                style={{
                  backgroundColor: color,
                  boxShadow: 'inset 0 0 0 1px var(--border-strong)',
                }}
              />
            ),
          )}
        </div>
      </div>

      {/* Quiet floating micro-dock (Play tier) */}
      <nav
        aria-label="Specimen controls"
        className="hydra-dock fixed bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1.5 px-2 py-1.5 text-xs"
      >
        <select
          aria-label="Species preset"
          value={genome.presetId ?? ''}
          onChange={(e) => selectPreset(e.target.value)}
          className="cursor-pointer rounded-full bg-transparent px-2.5 py-1 font-medium"
          style={{ color: 'var(--ink)' }}
        >
          {!genome.presetId && <option value="">Mutated Specimen</option>}
          {SPECIES_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id} style={{ color: '#171717' }}>
              {preset.name}
            </option>
          ))}
        </select>

        <span className="h-3.5 w-px" style={{ backgroundColor: 'var(--border-strong)' }} />

        <button
          type="button"
          onClick={handleMutate}
          className="cursor-pointer rounded-full px-2.5 py-1 font-medium transition-opacity hover:opacity-80"
          style={{ color: 'var(--ink)' }}
        >
          Mutate
        </button>

        <button
          type="button"
          onClick={toggleLightingMode}
          className="cursor-pointer rounded-full px-2.5 py-1 font-medium transition-opacity hover:opacity-80"
          style={{ color: 'var(--foreground)' }}
        >
          {genome.lightingMode === 'light_studio' ? 'Light' : 'Abyss'}
        </button>
      </nav>
    </main>
  );
}
