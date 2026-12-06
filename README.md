<p align="center">
  <img src="apps/studio/public/og.jpg" alt="hdra — living procedural specimens" width="100%" />
</p>

<h1 align="center">hdra</h1>

<p align="center">
  <strong>Living procedural macro specimens grown in real time in your browser.</strong><br/>
  Built with Three.js, WebGPU / WebGL2, and TSL — designed for 1:1 cross-device parity, live sculpting, and agent co-creation.
</p>

<p align="center">
  <a href="https://hdra.pages.dev"><strong>Live Studio ↗</strong></a>
  &nbsp;·&nbsp;
  <a href="#quickstart">Quickstart</a>
  &nbsp;·&nbsp;
  <a href="#tinkering-guide">Tinkering Guide</a>
  &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a>
  &nbsp;·&nbsp;
  <a href="LICENSE">MIT License</a>
</p>

---

## What is hdra?

**hdra** is an interactive procedural biology studio. Every specimen is grown deterministically from a compact JSON **Creature Genome** — combining organic SDF/procedural body plans, spatial-hash Poisson-disc micro-beads and cilia, forking translucent cerata, thin-film iridescence, subsurface scattering, and macro depth-of-field bokeh — running in a single portable Three.js Shading Language (TSL) graph across both **WebGPU** and **WebGL2**.

- **Multi-species morphology** — Branching corals (*Chlorophyll Coral Hydra*), segmented metameric colonies (*Metameric Mint Colony*), translucent budding colonies (*Abyssal Translucent Organism*), hyperbolic ruffled nudibranchs, porcelain scales, and oil-slick polyps.
- **Zero-stutter Web Worker growth** — Procedural geometry and spatial-hash sampling run off the main thread via transferable `Float32Array`s, while ~80% of optical, pigment, and motion dials update live GPU uniforms at 0 ms.
- **Universal WebGPU ↔ WebGL2 parity** — Automatically probes GPU capabilities and scales density-compensated LOD so desktop GPUs, laptops, and phones all render cleanly without broken shaders.
- **Shareable URL genomes** — Every mutation encodes a compact diff into the URL hash (`#g=v1...`) so any creature you evolve is instantly linkable.
- **Deterministic simulation** — Seeded `mulberry32` PRNG + fixed-timestep `advanceSimulation` / `stepAndRenderFrame` hooks make reproducing frames and capturing locked 60 fps cinema renders trivial.

---

## Quickstart

Requires **Node.js ≥ 22** and **pnpm**.

```bash
git clone https://github.com/ksmostofa/hdra.git
cd hdra
pnpm install
pnpm dev
```

Open `http://localhost:5173` in any modern browser.

### Useful commands

```bash
pnpm dev        # Start Vite HMR studio at http://localhost:5173
pnpm build      # Type-check & build all packages + production studio bundle
pnpm typecheck  # Run TypeScript across every workspace package
pnpm test       # Run unit tests (genome schema, PRNG, diff/patch, URL codec)
```

### URL query switches for tinkering & testing

| Parameter | Example | Effect |
|---|---|---|
| `?renderer=webgl` / `webgpu` | `/?renderer=webgl` | Force WebGL2 or WebGPU backend for side-by-side testing |
| `?quality=ultra` | `/?quality=ultra` | Force full cinema density, DoF bokeh, and frosted backdrop refraction |
| `?ui=0` | `/?ui=0` | Hide all UI chrome for clean full-bleed captures or embeds |

---

## Tinkering Guide

hdra is structured so you can hack on new creatures, materials, or motion in minutes:

1. **Add or remix a species preset** → [`packages/genome/src/presets.ts`](packages/genome/src/presets.ts)
   Every preset is a strongly typed partial override of `CreatureGenomeSchema` (anatomy, appendages, surface finish, bio-optics, pigments, lighting, motion, camera, lens, and grade).
2. **Tweak bio-optical shaders & living motion** → [`packages/engine/src/materials/bioOptics.ts`](packages/engine/src/materials/bioOptics.ts)
   All subsurface scattering, Beer-Lambert absorption, thin-film iridescence, travelling fluid waves, and micro-speckles are written in portable `three/tsl`.
3. **Invent a new body plan or surface module** → [`packages/engine/src/geometry/procedural.ts`](packages/engine/src/geometry/procedural.ts) and [`packages/engine/src/organ/`](packages/engine/src/organ/)
   Add a body generator emitting the shared surface-frame attribute contract (`position`, `normal`, `tint`, `budCentre`, `budAxis`) and every existing material and appendage module works on it automatically.
4. **Drive creatures programmatically from the console**
   Open DevTools on the running studio and call:
   ```js
   await window.__HYDRA__.selectPresetSync('chlorophyll-hydra');
   await window.__HYDRA__.applyPatchSync({ tone: { bodyColor: '#7c6eff', accentColor: '#ff5233' } });
   window.__HYDRA__.setCameraPreset('macro');
   ```

### Keyboard shortcuts

- **`Space` / `P`** — Pause or resume living motion
- **`⌘Z` / `Ctrl+Z`** — Undo mutation (`⇧⌘Z` / `Ctrl+Shift+Z` to redo)
- **Drag / Scroll** — Orbit and zoom macro camera

---

## Architecture

```text
hdra/
├── packages/
│   ├── genome/   # Versioned Zod CreatureGenome schema, JSON Schema export, mulberry32 PRNG,
│   │             # revisioned undo/redo patching, mutation/breeding, URL hash codec, presets
│   ├── engine/   # Universal Three.js WebGPU/WebGL2 renderer, Web Worker procedural biology,
│   │             # SDF organ engine, bio-optical TSL shaders, studio HDRI lighting, DoF/grade post
│   └── mcp/      # Transport-agnostic MCP bridge contract for agent-driven live sculpting
└── apps/
    └── studio/   # Minimal React + Vite + Tailwind v4 studio (Play / Sculpt UI, coral intro, PNG export)
```

---

## Credits & Lineage

- Visual inspiration from **Florian Baumann's** *Creature Machine* macro biological series and **Theo Tillberg's** realtime WebGPU + TSL organism exploration.
- Bundled studio lighting HDRIs are CC0 maps from [Poly Haven](https://polyhaven.com/).

## License

MIT © [Khondokar Sadid Mostofa](https://mostofa.dev)
