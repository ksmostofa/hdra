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
