# Hydra — Realtime Procedural Creature Machine

> Realtime editable, agent-configurable (MCP) procedural biology studio built with Three.js + TSL, designed for 1:1 visual parity across every device/browser and wrapped in a quiet, `mostofa.dev`-grade minimal UI.

---

## 1. Vision & Reference Lineage

- **Visual Target — Florian Baumann's "Creature Machine"** (`https://x.com/_florianbaumann/status/2128806626711027799`):
  Offline ComfyUI creature showcase featuring hyper-tactile macro marine/biological specimens — translucent gelatinous cerata, hyperbolic ruffled nudibranch ribbons, velvety bead-studded cores, porcelain/chitin scales, branching corals, segmented colonies, and obsidian oil-slick polyps photographed in both clinical alabaster light studios and deep abyssal dark.
- **Realtime Challenge & Baseline — `@threejs` → Theo Tillberg** (`https://x.com/theo_t/status/2129412447589261478`, live sketch `https://sketch.async.systems/26120501-organism/`):
  First realtime WebGPU + TSL proof-of-concept: a budding-sphere colony covered in instanced micro-beads, hairs, and forking translucent tentacles with ~105 controls in a dark Figma-style sidebar.

**What Hydra delivers beyond a tech demo:**
1. **Composable Multi-Species Procedural Biology** — not just one budding-blob archetype, but composable Body Plans × Surface Modules × Bio-Optical Materials reaching Florian-caliber diversity live at 60fps.
2. **Universal Cross-Device 1:1 Visual Parity** — runs identically on desktop WebGPU and WebGL2 (iOS Safari, Android, Firefox, older GPUs) with density-compensated LOD and zero broken shaders.
3. **Quiet, Immersive `mostofa.dev`-Grade UI** — full-bleed living specimen first, calm floating micro-dock, 3-tier progressive disclosure (*Play → Sculpt → Lab*), light/dark studio parity, and mobile snap-sheet ergonomics.
4. **First-Class Agent + Human Live Co-Creation (MCP)** — local `stdio` MCP server + local WebSocket relay (architected to drop into Cloudflare Durable Objects + Streamable HTTP for remote/mobile sessions next) with full schema introspection, validated patches, undo/redo, and closed-loop `capture_frame` visual feedback.

---

## 2. Confirmed Decisions

- **Project name & location:** `Hydra` (`/home/sadid/Downloads/hydra`)
- **Structure:** Standalone pnpm workspace monorepo (`packages/genome`, `packages/engine`, `packages/mcp`, `apps/studio`) so Hydra ships independently (e.g. Cloudflare Pages / custom domain like `hydra.mostofa.dev`) *and* embeds cleanly into `mostofa.dev` later without bloating its landing bundle.
- **MCP v1:** Local `stdio` MCP server + local WebSocket bridge first, cleanly decoupled behind a transport interface so Cloudflare Durable Objects + Streamable HTTP drops in for remote/mobile sessions in v2.
- **Package manager:** `pnpm` everywhere.
- **Git hygiene:** No AI/assistant attribution trailers in commits.

---

## 3. Downloaded Reference Assets (`/home/sadid/Downloads/hydra/references/`)

All reference media, live bundles, extracted frames, and CC0 HDRIs are stored locally in `references/`:

- **Florian Baumann (`references/florian-baumann/`):**
  - `creature-machine-720p.mp4` (1280×720, 24fps, 120.4s, AAC 48kHz)
  - `contact-sheet.jpg` (4×6 visual overview of all 24 film beats)
  - `frames/frame_01.jpg` … `frame_24.jpg` (24 keyframes across all species archetypes)
  - `thumbnail.jpg`, `tweet.json`
- **`@threejs` Quote Tweet:** `references/threejs-quote-tweet.json`
- **Theo Tillberg (`references/theo-tillberg/`):**
  - `organism-3024x1718.mp4` (3024×1718, 120fps, 6.63s)
  - `contact-sheet.jpg`, `frames/frame_01.jpg` … `frame_08.jpg`, `thumbnail.jpg`, `tweet.json`
- **Theo's Live Sketch Mirror (`references/theo-sketch/`):**
  - `index.html`, `og.jpg`, `index-Dg6pCw8M.css`, `index-DdesEguf.js`
  - `sketch-readable.js` (formatted organism generator, TSL shaders, DoF/Bloom/Grade pipeline, 105-control schema)
  - `assets/studio_small_08_1k-Dkr46J8-.hdr` (Poly Haven CC0 1K studio HDRI)
  - `assets/studio_small_03_1k-BklYobEW.hdr` (Poly Haven CC0 1K studio HDRI)
  - `assets/kloofendal_48d_partly_cloudy_1k-Dzb_lWMb.hdr` (Poly Haven CC0 1K overcast HDRI)

---

## 4. `mostofa.dev` Minimal UI Aesthetic Tokens

Carry over the exact visual restraint and craft of `mostofa.dev`:
- **Philosophy:** Specimen first; if something is unclear, choose the quieter option. Zero redundant text.
- **Typography:** `Public Sans` (UI labels, 400–600) + `Geist Mono` (numeric readouts, seeds, JSON, MCP logs, `tabular-nums`). Self-hosted `.woff2`.
- **Light Studio Mode:** `--background: #fbfbfb`, `--ink: #171717`, `--foreground: #6b6b6b`, `--surface: #f2f2f2`, `--raised: #ffffff`, `--border: rgba(0,0,0,0.06)`, `--border-strong: rgba(0,0,0,0.14)`, hairline `--tray-shadow`.
- **Abyssal Dark Mode:** `--background: #141416`, `--ink: #f2f2f2`, `--foreground: #a3a3a3`, `--surface: #232323`, `--raised: #262626`, `--border: rgba(255,255,255,0.08)`, `--border-strong: rgba(255,255,255,0.16)`.
- **Accent:** Single restrained focal accent (`#e8432a` vermilion / `#fc6401` focus ring) used sparingly for active states and live agent presence.
- **3-Tier Progressive Disclosure:**
  1. *Play (Default):* Full-bleed viewport + quiet floating corner micro-dock (Preset pill, Seed/Mutate, Light/Dark Studio toggle, Pause, `Sculpt` drawer trigger, Export).
  2. *Sculpt:* 6–8 macro creative dials (Body Plan, Appendages, Translucency/Wetness, Iridescence, Palette, Motion Energy, Lens/DoF).
  3. *Lab:* Searchable grouped inspector (Anatomy, Appendages, Optics, Tone, Studio Light, Motion, Lens, Agent/MCP status & live tool log) with scrubbable labels, color swatches, JSON copy/paste, shareable URL hash, and 1-click undo of agent mutations.
- **Mobile:** Frosted bottom snap-sheet drawer (`collapsed → 40% peek → full`) keeping the live creature centered and interactive above controls.

---

## 5. Phased Execution Plan

### Phase 0 — Monorepo Scaffold & Genome Contract
- Scaffold pnpm workspace (`packages/genome`, `packages/engine`, `packages/mcp`, `apps/studio`) + TypeScript + Vite + Tailwind v4.
- Define versioned `CreatureGenome` schema (Zod + JSON Schema generation):
  - Macro semantic fields (`archetype`, `lightingMode`, `palettePreset`, `mood`, etc.)
  - Full granular groups (`anatomy`, `appendages`, `surface`, `optics`, `tone`, `lighting`, `motion`, `camera`, `lens`, `grade`)
- Deterministic seeded PRNG (`mulberry32`), genome diff/patch/merge helpers, URL hash serializer, and curated species presets inspired by Florian's archetypes.

### Phase 1 — Universal Three.js Renderer (WebGPU + WebGL2 Parity)
- Set up Three.js `WebGPURenderer` with TSL node materials and seamless `WebGLBackend` fallback (`?renderer=webgl` override for side-by-side testing).
- Copy the 3 CC0 HDRIs into `apps/studio/public/hdri/` + procedural softbox/cyclorama studio environment generator.
- Build capability probing (WebGPU vs WebGL2, `EXT_color_buffer_half_float`, GPU tier detection) and a Playwright headless screenshot diff harness to enforce WebGPU ↔ WebGL2 visual parity.

### Phase 2 — Worker-Offloaded Multi-Archetype Procedural Biology Engine
- Move spatial-hash Poisson-disc sampling, noise fields, and instanced attribute generation into a dedicated **Web Worker** using transferable `Float32Array` buffers.
- Split parameters cleanly into **zero-rebuild GPU uniforms** vs **debounced worker geometry rebuilds**.
- Build composable **Body Plans** + **Surface Modules**:
  1. **Budding Colony** (organic sphere-tree with oddness/lump domain warping — matching & surpassing Theo's baseline)
  2. **Ruffled Nudibranch Ribbon** (Catmull-Rom undulating spine + analytic multi-octave hyperbolic ruffled mantle skirts)
  3. **Branching Coral / Hydra** (recursive bifurcating organic tubes with swollen polyp tips)
  4. **Segmented Metameric Colony** (repeating axial segments with bristling collars & parapodia)
  - Stackable surface modules: *Forking Translucent Tentacles/Cerata*, *Micro-Beads & Cilia*, *Hyperbolic Frills*, *Phyllotactic Scales/Petals*, *Iridescent Ocelli/Discs*.
- Implement **density-compensated LOD** so mobile GPUs scale instance counts down while adjusting radii/coverage to preserve 1:1 silhouette and fullness.

### Phase 3 — Bio-Optical TSL Shader, Dual-Studio Lighting & Post Pipeline
- Unified TSL material graph:
  - Thickness / subsurface scattering (SSS) with wrap, power, ambient, attenuation
  - Wet clearcoat + knob gloss modulation
  - Physical thin-film iridescence & Fresnel opalescence
  - Procedural cellular micro-dirt / pigment speckles & per-bud / patch color variation
  - Cavity / tuft bed ambient occlusion
- Dual-mode calibration:
  - **Light Studio (Florian alabaster/cool-gray cyclorama):** Beer-Lambert absorption, soft studio key/fill + cavity AO, zero washed-out additive glow.
  - **Abyssal Dark:** Subtle Fresnel rim translucency, dark radial studio backdrop, controlled highlights.
- Post pipeline: Macro depth-of-field (separable/adaptive bokeh matched across WebGPU & WebGL2), subtle bloom, filmic S-curve grading (exposure, contrast, saturation, warmth, tint, shadow/highlight split), subtle film grain, and 8×8 Bayer dither.

### Phase 4 — Minimal `mostofa.dev`-Grade Studio UI & Interaction
- Full-bleed interactive viewport with OrbitControls, gentle handheld camera drift, and direct pointer/touch fluid-wave impulse on the creature.
- Floating corner micro-dock, 3-tier progressive disclosure (*Play → Sculpt → Lab*), mobile bottom snap-sheet, curated species preset gallery, and PNG / JSON / shareable URL export.

### Phase 5 — Realtime MCP Server & Bidirectional Bridge
- Local WebSocket session relay (`ws://localhost:4319`) connecting live browser canvas(es) and the local `stdio` MCP server (`packages/mcp`), cleanly abstracted behind a transport interface for future Cloudflare Durable Objects + Streamable HTTP.
- Full MCP toolset:
  - `get_schema` — returns JSON Schema + semantic range guidance
  - `get_state` — current genome, active preset, camera, renderer info, revision ID
  - `patch_genome` — validated partial patch with optimistic revision checking
  - `set_archetype` / `apply_preset` / `mutate_or_breed`
  - `set_camera` / `set_lighting_mode` / `set_playback`
  - `capture_frame` — live PNG/WebP screenshot returned as an MCP image content block (supports optional angle overrides like `front`, `three_quarter`, `macro`)
  - `list_presets` / `save_preset` / `undo` / `redo`
- Live subtle Agent Activity pill in the Studio UI with 1-click undo.

### Phase 6 — Cross-Device 1:1 Parity & Performance Hardening
- Automated WebGPU vs WebGL2 pixel-diff suite across all 4 archetypes in both Light Studio and Abyssal Dark modes.
- Mobile Safari / Android GPU memory, float-texture, touch gesture, and thermal stability validation.

---

## 6. Key Engineering Hurdles & Mitigations

| Hurdle | Root Cause | Mitigation |
|---|---|---|
| **WebGPU vs WebGL2 parity** | `backdropNode` mipmap sampling & 80-tap MRT half-float DoF can fail or diverge on WebGL2/Safari. | Author strictly in portable Three.js TSL; avoid WebGPU-only compute; probe half-float extensions; use optically matched separable bokeh on constrained GPUs; enforce via Playwright WebGPU-vs-WebGL2 visual diffs. |
| **Main-thread stalls & mobile OOM** | Theo's baseline runs 400k Poisson iterations synchronously in React `useMemo` and allocates up to 126k instances. | Offload all geometry/sampling to a Web Worker with transferable `Float32Array`s; keep ~80% of sliders as zero-rebuild GPU uniforms; apply density-compensated LOD per GPU tier. |
| **Single archetype ceiling** | Sphere-packing buds alone cannot produce ruffled ribbons, coral trees, or armored scales. | Decouple Body Plan × Surface Modules × Unified Bio-Optical Shader via a shared surface-frame attribute contract. |
| **Bright vs Dark optical breakage** | Additive emissive rim glow washes out on bright museum backdrops. | Dual-calibrated optical response: physical Beer-Lambert + cavity AO in Light Studio; controlled Fresnel lift in Abyssal Dark. |
| **Blind agents & state races in MCP** | Raw float sliders without visual feedback yield noise; full-state overwrites clobber live human drags. | Expose semantic macros + validated partial patches, monotonic revision merging + undo stack, and `capture_frame` live PNG visual feedback. |
| **100+ controls vs minimal UI** | Raw inspector panels destroy immersion and fail on phones. | Zero-chrome default canvas + 3-tier progressive disclosure (*Play → Sculpt → Lab*) + mobile snap-sheet drawer in `mostofa.dev` typography/tokens. |
