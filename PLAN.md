# Hydra — Real-Time Procedural Specimen Studio

> Real-time 60fps browser studio for tactile procedural biological specimens, built with Three.js + TSL (WebGPU & WebGL2), snappy organic morphing, physically calibrated light/dark studio photography, and composable Organ/Material authoring (human & future MCP).

---

## 1. Locked Product Direction

- **Product Form:** Pure real-time 60fps browser specimen studio (standalone deployable at `hydra.mostofa.dev` and cleanly embeddable into `mostofa.dev`). No offline ComfyUI dependency.
- **Tactile Macro Photography Bar:** Every specimen must read like a physical macro photograph of silicone, wax, felt, ceramic, or frosted glass—driven by **real soft shadows, GTAO, baked neighbor/body contact occlusion, tight macro framing (~60–75% of viewport), and large variable-radius tightly packed anatomical units**.
- **Physical Light ↔ Dark Studio Parity:** Switching between Light Studio and Dark Studio works like a **real photography studio backdrop swap**—materials stay physically identical; only the seamless cyclorama, bounce fill, and a subtle silhouette rim light transition smoothly. Zero radioactive emissive blowouts or halo washout.
- **Snappy, Natural Real-Time Morphing:** `Mutate` and Sculpt slider edits spring-interpolate fluidly on the GPU with zero hard-snaps; topological species switches use a crisp organic retract/unfurl transition.
- **Tasteful High-Impact Controls:** ~8 curated, bounded, GPU-smoothed macro dials that genuinely move the needle without producing ugly noise, backed by a clean composable `Organ / Zone / Layer / Material` genome for presets and future MCP patching.
- **WebGPU + WebGL2 Conformance:** Maximize desktop visual parity across WebGPU and WebGL2 (Three.js r187 `GTAONode` + `DenoiseNode`, instanced `positionNode`-aware `PCFShadowMap`, and baked packing occlusion all run on both backends), degrading gracefully by tier on weaker GPUs.

---

## 2. Target Roster & Preserved Keepers

### Preserved Favorites (Upgraded onto the Occlusion/Shadow Rig)
- `#1 Abyssal Translucent Organism` (Theo dark frosted glass — protected 1:1)
- `#2 Alabaster Pangolin Colony` (overlapping porcelain scales)
- `#3 Chlorophyll Coral Hydra` (evolving toward Target 3)
- `#6 Hyperbolic Coral Nudibranch` (loved in dark mode)
- `#8 Metameric Mint Colony` (loved in dark mode)

### Six Primary Florian Macro Targets (`references/targets/`)
1. `target-2-bent-disc.png` + `target-1-disc-macro.png` — Bent velvet-blue saddle disc ringed by curved translucent amber fingers & felt pom-poms
2. `target-6-cup-floret.png` (left) — Hollow velvety cup lined with coral-orange fingers and a purple-knobbed rim
3. `target-4-floret-stalk.png` — Pink pebbled stalk sprouting recursive radial pom-pom florets with white lollipops & black-tipped knobs
4. `target-5-tube-ribbon.png` — Head cluster of hollow flared orange/blue tubes trailing glossy blue ribbons
5. `target-3-frond-coral.png` — Chartreuse-to-lilac coral stalk with lollipop crests, pearls, and palmate fan fronds

---

## 3. Core Engine Architecture (`Organ` Engine)

```
Organ
 ├─ body: SDF expression (smooth-union capsules/splines/spheres/revolved profiles)
 │         → Worker Surface Nets mesher → indexed smooth filleted mesh
 ├─ zones: per-vertex anatomical fields (rimDist, curvature, height, crest/belly, noise)
 ├─ layers[]: 1..N packed unit layers
 │    ├─ unit template (ellipsoid knob, lollipop, hollow flared tube, curved finger, pom-pom, disc scale)
 │    ├─ variable-radius Poisson triangle sampler (radius = field × localBodyRadius) + relaxation passes
 │    ├─ baked per-instance contact occlusion + bent normal (exact neighbors + SDF body cavity)
 │    └─ materialRef → materials[] library
 ├─ appendages[]: swept ribbons, filleted palmate fan fronds
 └─ children[]: recursive child Organs (e.g., radial florets on a stalk)
```

### Rendering Foundation (`Sculpted Matte Bio-Studio`)
- **Soft Key Shadow Map:** Tight-frustum `PCFShadowMap` (5-tap Vogel disk + IGN) on all body & instanced unit meshes (`castShadow = receiveShadow = true`, automatically evaluating `material.positionNode`).
- **Screen-Space Occlusion:** `GTAONode` + `DenoiseNode` wired into `RenderPipeline` via `builtinAOContext`.
- **Baked Packing Occlusion:** Exact neighbor + body cavity occlusion baked into every instanced unit at packing time (0ms runtime cost, crisp near-black crevices between tightly packed units on every GPU).
- **Physical Sculpted Material:** Clean GGX (`roughness 0.3–0.6`), tinted wrap-SSS scatter, Charlie felt/velvet sheen, optional per-unit clearcoat/iridescence. Zero glow hacks or light-studio bloom washout.
- **Isolated Abyssal Glass Profile:** Preserves Theo's frosted `viewportMipTexture` refraction + matte velvet beads cleanly without polluting the matte studio shader.


### Living Motion Engine
- **Body drift (CPU, `HydraEngine.stepMotion`):** breathing yaw + incommensurate pitch/roll tumble (body-frame `YXZ`) + bob, scaled by `macro.motionEnergy` and per-species `motion.tumble`; real-time sim clock (only stalls >125ms clamped).
- **Living deform (GPU, `livingDeform`):** wing fold, counter-twist and travelling mantle ripple (`motion.flap`) applied identically to body vertices and every seated unit root, so units ride the body.
- **Secondary motion:** a 0.35s-lagged wake matrix gives inertial drag (tips trail rotation); travelling ripple + phase-lagged whip propagate root→tip.
- **Camera:** handheld micro-shake + slow macro push-in breath.
- **Harness:** `__HYDRA__.advanceSimulation(seconds)` steps sim-time deterministically for motion captures.
- **Reference:** `velvet-saddle-disc` tuned against Creature Machine 0:19–0:21 (~0.2 rad/s rolling tumble, wings curling).

---

## 4. Gate-Driven Visual Hill-Climb Roadmap

Every gate is verified with zoomed side-by-side macro crops (in **both** Light and Dark studio) and rated by a **fresh, unsteered critic agent**:

- **Gate 0 — Rendering, Occlusion & Packing Proof:**
  Packed variable-radius velvet-blue bead carpet on a smooth SDF sphere with soft key shadow + GTAO + baked contact occlusion + tight macro framing, compared side-by-side against `target-2-bent-disc.png`'s belly in both Light and Dark studio.
- **Milestone 1 — Targets 2/1 & 6-Left + Snappy Morph:**
  Smooth SDF bent saddle disc with curved amber fingers & felt pom-poms (`target-2` / `target-1` close-up check) + hollow velvety coral-lined cup (`target-6` left) + snappy continuous GPU spring morphing.
- **Milestone 2 — Targets 4, 5, 3 + Upgraded Keepers:**
  Recursive floret stalk (`target-4`), hollow flared tube & blue ribbon cluster (`target-5`), fan-frond coral (`target-3`), plus upgrading `#2 Pangolin`, `#3 Chlorophyll`, `#6 Nudibranch`, `#8 Metameric` onto the physical shadow/GTAO rig while protecting `#1 Abyssal`.
- **Milestone 3 — Curated Sculpt UI + MCP:**
  Wire the ~8 tasteful, bounded, GPU-smoothed macro knobs, snappy real-time `Mutate`, and MCP server on the composable `Organ` genome.

---

## 5. Ranked Improvement Checklist (Dec 2026)

Live at **https://hdra.pages.dev**. Ranked by user-visible impact × feasibility. Each item states the technique,
the measurable test, and the pass bar. Nothing is "done" until its test passes in the harness (§6).

### P1 — Natural Mutate / Evolve (user: "still not natural")
- [ ] **Split continuous vs topological genes.** `Mutate` perturbs only continuous genes (palette, curl, reach, unit scale,
      sheen, motion) → GPU spring (`stepUniformsToward`) — zero rebuilds, zero pops.
- [ ] **Topology changes (Evolve / species switch) cross-dissolve, never swap.** Worker builds the next organism in the
      background; both meshes live for ~0.6s: old units retract (`unfurl` 1→0, staggered by distance from body axis),
      new units grow from the same body surface (0→1). Body SDF morphs via blended field (`mix(dA, dB, t)`) re-meshed at
      4–6 keyframes in the worker, or vertex-correspondence morph targets.
- [ ] **Correspondence for packed units:** sort instances by surface parameter (uv on body) so instance *i* in A and B are
      neighbours → per-instance position/radius lerp instead of fade.
- **Test:** pop metric = max per-frame mean-pixel-delta during a Mutate/Evolve capture sequence (60 Hz `advanceSimulation`
  steps); rebuild counter must be 0 for Mutate. **Pass:** no frame delta > 2.5× the idle-motion delta; Mutate rebuilds = 0.

### P2 — Lighting (biggest realism gap)
- [ ] Real soft key shadow (tight-frustum PCF) on body + instanced units; GTAO + denoise; baked per-instance contact AO
      (already in packer) used by every material, incl. keeper presets.
- [ ] One large soft key + bounce fill + subtle rim per studio; AgX tone mapping; remove remaining glow/emissive hacks in
      `bioOptics.ts` for studio looks; keep Abyssal glass isolated.
- **Test:** crevice depth = 5th-percentile luminance inside specimen mask vs reference crops; highlight clipping % ;
  critic score. **Pass:** crevice luminance within ±15% of the reference, clipping < 0.5%, critic lighting ≥ 7/10.

### P3 — Colour
- [ ] Palettes extracted from the reference photos (k-means in OKLab) → curated colourways per species; interpolate palettes
      in OKLCH (no muddy midpoints during morph).
- [ ] Per-unit hue/value jitter (±3–6%) and zone gradients (root→tip, belly→crest) instead of flat fills.
- **Test:** ΔE2000 between render palette (k=6, specimen mask) and reference palette; morph midpoint chroma must not drop
  >20% below endpoints. **Pass:** mean ΔE < 8 to the target; critic colour ≥ 7/10.

### P4 — Textures / materials
- [ ] Matte GGX roughness 0.3–0.6, Charlie sheen for felt, wrap-SSS for wax/silicone, optional clearcoat per unit type.
- [ ] Procedural micro-normal detail (triplanar noise / fiber pattern) faded by screen-space size to avoid shimmer.
- **Test:** high-frequency energy (Laplacian variance) in 256px macro crops vs reference; temporal flicker (frame-to-frame
  diff with motion paused) for aliasing. **Pass:** detail energy within ±25% of reference; flicker < 1% pixels.

### P5 — Detail / geometry
- [ ] Finish Organ engine: SDF + surface-nets bodies for keepers, variable-radius relaxed packing (3–15% of local radius),
      unit template library (knob, lollipop, hollow tube, finger, pom-pom, scale).
- [ ] Distance LOD for units (full mesh → impostor/shell) so detail costs scale with screen size.
- **Test:** side-by-side crops vs `references/targets/*`; unit count & triangle budget per tier.

### P6 — Motion
- [ ] Per-species motion personality fitted to reference footage (amplitude, period, tumble, flap) — saddle already tuned
      to Creature Machine 0:19–0:21; do the same for keepers (Theo organism clip for Abyssal).
- [ ] Secondary motion everywhere: wake-lag drag + travelling ripples (done for organ fingers) ported to keeper materials.
- **Test:** body-transform trace from `advanceSimulation`: angular velocity peak/RMS vs value measured from the video
  (frame-differenced silhouette rotation); jerk (3rd derivative) bounded. **Pass:** angular speed within ±25% of reference,
  no jerk spikes.

### P7 — Smooth on any device
- [ ] **Adaptive quality governor:** measure frame time p95 over 2s windows; step DPR (2→1.5→1→0.75), shadow map size,
      GTAO on/off, unit count via LOD bias; hysteresis to avoid oscillation.
- [ ] **Shader warm-up during the intro:** `renderer.compileAsync(scene, camera)` while the coral grows, so the first
      interactive frame doesn't hitch.
- [ ] WebGPU first, WebGL2 fallback (already); keep visual parity tests on both.
- **Test:** frame-time p50/p95 on the tier matrix — this laptop (UHD 620), a mid phone, a desktop GPU — via the `stats`
  overlay + Chrome performance trace. **Pass:** desktop p95 ≤ 16.7 ms; UHD 620 ≥ 30 fps at auto tier; phone ≥ 30 fps.

### P8 — Load speed
- [ ] Inline or shrink the coral growth map (35 KB → ~12 KB at 300px, or inline base64) so the intro paints at first byte
      even on slow links; `modulepreload` the three.js chunk.
- [ ] HDRIs: 1.6 MB each → prefiltered 256px RGBE/half-float or KTX2 (~150–250 KB), loaded only when a preset needs one.
- **Test:** Lighthouse (mobile, 4G throttle): LCP, TBT, transfer size. **Pass:** intro visible < 300 ms, first specimen
  < 3 s on 4G, JS ≤ 350 KB gz.

---

## 6. Measurement Harness & Hill-Climb Loop

**Harness (exists, extend it):** `window.__HYDRA__` — `selectPresetSync`, `setLightingModeSync`, `advanceSimulation`,
`captureFrame`. A capture script renders every preset × {light, dark} × {front, three-quarter, macro} × sim-times, plus
Mutate/Evolve sequences at 60 Hz sim steps, into `scorecards/<commit>/`.

**Scorecard per commit (`scorecard.json`):** objective metrics from §5 (pop delta, rebuilds, crevice luminance, clipping,
ΔE palette, detail energy, flicker, angular speed, frame-time p50/p95, bundle size) + a **fresh, unsteered critic agent**
score (1–10 per axis: colour, texture, detail, lighting, motion, morph) from side-by-side crops vs references. Critic gets
only the images and the rubric — never our intent — so it can't be steered.

**Loop:**
1. Pick the top unchecked item; write the hypothesis ("GTAO + baked AO raises crevice depth toward reference").
2. Change one thing on a feature branch.
3. Run the harness → scorecard; compare to `main`'s scorecard.
4. Keep only if the target metric improves **and** no other metric regresses beyond tolerance (perf budgets are hard gates).
5. Commit with the scorecard diff in the PR description; deploy a Pages preview; user eyeballs it live.
6. Every ~5 kept changes: fresh critic pass on the whole roster to catch drift the metrics miss.

**Heavy work off the laptop:** reference-video motion fitting and large render sweeps run on Kaggle GPU; the laptop only
runs the browser harness on a few presets.
