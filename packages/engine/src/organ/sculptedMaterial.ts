import * as THREE from 'three';
import { MeshSSSNodeMaterial } from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  atan,
  attribute,
  clamp,
  cos,
  cross,
  dot,
  exp,
  float,
  fract,
  max,
  mix,
  normalGeometry,
  normalize,
  positionGeometry,
  pow,
  sin,
  smoothstep,
  sqrt,
  transformNormalToView,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { HydraUniforms } from '../uniforms.js';

/**
 * Multi-bounce colored ambient occlusion (Jimenez et al.) so dark crevices stay richly saturated.
 */
function multiBounceAO(ao: any, albedo: any): any {
  const a = albedo.mul(2.0404).sub(0.3324);
  const b = albedo.mul(-4.7951).add(0.6417);
  const c = albedo.mul(2.7552).add(0.6903);
  return max(ao, a.mul(ao).add(b).mul(ao).add(c).mul(ao));
}

/**
 * Staggered cubic ease-out organic unfurl envelope driven by `u.morphProgress` [0..1].
 */
function staggeredUnfurl(u: HydraUniforms, seed: any): any {
  const localT = clamp(u.morphProgress.mul(1.42).sub(seed.mul(0.42)), 0.0, 1.0);
  const inv = localT.oneMinus();
  return float(1.0).sub(inv.mul(inv).mul(inv));
}

/** Shared motion energy scale [~0.35..1.6] so every organ layer moves with one coherent personality. */
function motionScale(u: HydraUniforms): any {
  return mix(float(0.35), float(1.6), u.macroMotionEnergy);
}

/**
 * Living body undulation applied identically to the SDF body vertices and to every seated unit
 * root, so packed units ride the breathing/flapping body instead of floating off it.
 *
 * Center-driven cloth wave: imagine pushing and pulling a velvet cloth from its center underwater —
 * the center leads the stroke while outer rings lag behind in radial phase and billow/contract with
 * fluid inertia as the wave propagates outward to the edges.
 */
function livingDeform(u: HydraUniforms, p: any): any {
  const t = u.time;
  const r2 = p.x.mul(p.x).add(p.z.mul(p.z));
  const r = sqrt(r2.add(0.0001));
  const az = atan(p.z, p.x);
  const radDirX: any = p.x.div(r);
  const radDirZ: any = p.z.div(r);

  const shiftData = Fn(() => {
    const out = vec2(0.0, 0.0).toVar(); // x = lift, y = radialShift
    If(u.archetypeIndex.greaterThan(4.5), () => {
      // Coral Velvet Cup: Anthony Howe Di-Octo kinetic aperture wave
      const cupE = motionScale(u).mul(float(0.85).add(u.bodyFlap.mul(0.8)));
      const diOctoPhase = t.mul(1.55).sub(az.mul(2.0));
      out.x.assign(cos(diOctoPhase).mul(r).mul(0.13).mul(cupE));
      out.y.assign(sin(diOctoPhase).mul(r).mul(0.11).mul(cupE));
    }).Else(() => {
      // Saddle Disc: center-driven cloth wave
      const e = motionScale(u).mul(u.bodyFlap.mul(1.85));
      const wavePhase = t.mul(1.65).sub(r.mul(1.95));
      const sinWave = sin(wavePhase);
      const clothY = sinWave.mul(float(0.11).add(pow(r, 1.35).mul(0.19)));
      const rimFlutter = sin(t.mul(2.15).sub(r.mul(2.6)).add(az.mul(2.0)))
        .mul(clamp(r2, 0.0, 1.5))
        .mul(0.032);
      out.x.assign(clothY.add(rimFlutter).mul(e));
      out.y.assign(pow(r, 1.25).mul(abs(sinWave)).mul(-0.085).mul(e));
    });
    return out;
  })().toConst();

  const lift = shiftData.x;
  const radialShift = shiftData.y;
  const swell = sin(t.mul(0.65).sub(r.mul(1.4))).mul(0.015).mul(motionScale(u));
  return p
    .add(vec3(radDirX.mul(radialShift), lift, radDirZ.mul(radialShift)))
    .add(p.mul(swell));
}

/**
 * Secondary drag: the wake matrix lags the body by ~0.35s, so (wake - body) at a root is the
 * inertial offset a soft appendage tip should trail by. Clamped so fast tumbles never kink.
 */
function wakeDrag(u: HydraUniforms, rootLocal: any, rootWorld: any, maxLen: any): any {
  const wakeRoot = u.wakeMatrix.mul(vec4(rootLocal, 1.0)).xyz;
  const d = wakeRoot.sub(rootWorld).mul(2.6);
  const len = max(sqrt(dot(d, d)), 0.0001);
  return d.mul(clamp(maxLen.div(len), 0.0, 1.0));
}

// ---------------------------------------------------------------------------
// 1. Organ Smooth SDF Body Material (Pitch-Velvet Base Bed — Zero Plastic Skin!)
// ---------------------------------------------------------------------------
export function createOrganBodyMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const mat = new MeshSSSNodeMaterial();
  const cavityAO = attribute('cavityAO', 'float');

  // Deep matte obsidian-indigo velvet bed underneath packed domes so crevices drop to rich near-black shadow
  const baseColor = u.rootTone.mul(0.34);
  const ao = clamp(cavityAO.mul(0.55), 0.04, 0.85);

  mat.colorNode = baseColor.mul(multiBounceAO(ao, baseColor));
  mat.aoNode = ao;
  mat.roughnessNode = float(0.95);
  mat.clearcoatNode = float(0.0);
  mat.sheenNode = u.bodyColor.mul(0.08).mul(ao);
  mat.sheenRoughnessNode = float(0.85);

  mat.thicknessColorNode = baseColor.mul(ao).mul(0.12);
  mat.thicknessScaleNode = float(0.25);
  mat.thicknessAmbientNode = float(0.08);
  mat.thicknessPowerNode = float(4.0);
  mat.thicknessDistortionNode = float(0.6);
  mat.thicknessAttenuationNode = float(1.6);

  const worldPos = u.bodyMatrix.mul(vec4(livingDeform(u, positionGeometry), 1.0)).xyz;
  const worldNorm = normalize(u.bodyMatrix.mul(vec4(normalGeometry, 0.0)).xyz).toVarying();
  mat.positionNode = worldPos;
  mat.normalNode = transformNormalToView(worldNorm);
  return mat;
}

// ---------------------------------------------------------------------------
// 2. Organ Packed Tactile Felt / Velvet Pom-Pom Dome Material (Baked Contact Occlusion!)
// ---------------------------------------------------------------------------
export function createOrganDomeMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const mat = new MeshSSSNodeMaterial();

  const posRad = attribute('posRad', 'vec4'); // xyz seated root, w unit radius
  const normAo = attribute('normalAo', 'vec4'); // xyz outward normal, w exact baked AO
  const flowMix = attribute('flowMix', 'vec4'); // xyz tangent flow, w paletteMix [0..1]
  const bentSeed = attribute('bentSeed', 'vec4'); // xyz bent normal, w personality seed

  const isCup = smoothstep(4.5, 4.9, u.archetypeIndex); // 0 = saddle disc, 1 = coral velvet cup
  const seed = bentSeed.w;
  const unfurl = staggeredUnfurl(u, seed);

  // Transform root & frame by the living (undulating) body
  const rootLocal = livingDeform(u, posRad.xyz).toConst();
  const rootWorld = u.bodyMatrix.mul(vec4(rootLocal, 1.0)).xyz.toConst();
  const outward = normalize(u.bodyMatrix.mul(vec4(normAo.xyz, 0.0)).xyz).toConst();
  const flowW = normalize(u.bodyMatrix.mul(vec4(flowMix.xyz, 0.0)).xyz);
  const sideA = normalize(flowW.sub(outward.mul(dot(flowW, outward)))).toConst();
  const sideB = cross(outward, sideA).toConst();

  // Organic micro-breathing sway along surface normal
  const energy = motionScale(u);
  const breathe = sin(u.time.mul(1.25).add(seed.mul(12.56)).add(rootWorld.x.mul(2.1)))
    .mul(0.05)
    .mul(energy);
  const unitScale = mix(float(0.72), float(1.42), clamp(u.beadSize.div(3.0), 0.0, 1.0));
  const r = posRad.w.mul(unitScale).mul(float(1.0).add(breathe)).mul(unfurl);

  // Plump felt tuft dome (1.14x aspect on saddle disc; 1.68x tufted electric-violet papillae on cup outer crown!)
  const domeAspect = mix(float(1.14), mix(float(1.15), float(1.68), flowMix.w), isCup);
  const yT = positionGeometry.y;
  const theta = yT.mul(Math.PI);
  const c = cos(theta).negate(); // -1 at buried base, +1 at proud apex
  const s = sin(theta);
  const ring = sideA.mul(positionGeometry.x).add(sideB.mul(positionGeometry.z));
  const domeOffset = ring.mul(s).add(outward.mul(c.mul(domeAspect)));
  const domeLean = wakeDrag(u, rootLocal, rootWorld, r.mul(0.35)).mul(positionGeometry.y);
  const domeCenter = rootWorld
    .add(outward.mul(r.mul(mix(float(0.88), float(1.05), isCup))))
    .add(domeLean);
  const surfNorm = normalize(ring.mul(s).add(outward.mul(c.div(domeAspect))));

  const vY = yT.toVarying();
  const vMix = flowMix.w.toVarying();
  const vBakedAO = normAo.w.toVarying();
  const vSeed = seed.toVarying();
  const vAz = atan(positionGeometry.z, positionGeometry.x).toVarying();

  // Micro-flocked radial velvet pom-pom fiber texture (Target 1 macro tufts!)
  const fiberWave = sin(vAz.mul(14.0).add(vSeed.mul(19.0)))
    .mul(0.5)
    .add(0.5)
    .mul(sin(vY.mul(18.0).add(vSeed.mul(7.0))).mul(0.5).add(0.5));
  const apexFlock = smoothstep(0.45, 0.95, vY);
  const feltMicro = mix(float(0.9), float(1.12), fiberWave.mul(apexFlock));

  // Rich two-tone biological carpet: pitch obsidian-plum recessed nodules -> powdery violet-periwinkle tufts
  const toneJitter = fract(vSeed.mul(37.13)).mul(0.22).sub(0.11);
  const darkBase = u.rootTone.mul(0.52);
  const proudColor = mix(
    u.bodyColor,
    u.secondaryAccentColor,
    clamp(vMix.mul(0.6).add(toneJitter).add(apexFlock.mul(0.16)), 0.0, 1.0),
  );
  const albedo = mix(darkBase, proudColor, smoothstep(0.18, 0.72, vMix)).mul(feltMicro);

  // Deep crevice contact occlusion: buried root drops to near-black shadow, opening cleanly on dome crown
  const baseContact = smoothstep(0.1, 0.62, vY);
  const finalAO = clamp(
    mix(vBakedAO.mul(0.24), mix(vBakedAO, float(1.0), float(0.28)), baseContact),
    0.04,
    1.0,
  );

  // Tactile powdery velvet felt surface (matte by default, gently satin when wetness is increased)
  const rough = clamp(mix(float(0.92), float(0.46), u.macroWetness), 0.35, 0.98);
  const coat = clamp(u.macroWetness.sub(0.55).mul(0.55), 0.0, 0.4);

  mat.colorNode = albedo.mul(multiBounceAO(finalAO, albedo));
  mat.aoNode = finalAO;
  mat.roughnessNode = rough;
  mat.clearcoatNode = coat;
  mat.clearcoatRoughnessNode = float(0.42);

  // Plush Charlie velvet felt sheen: soft powdery periwinkle halo at grazing angles (Target 1 & Target 6!)
  const sheenTint = mix(albedo, vec3(0.84, 0.82, 1.0), 0.52);
  mat.sheenNode = sheenTint.mul(mix(float(0.88), float(0.25), u.macroWetness)).mul(finalAO);
  mat.sheenRoughnessNode = float(0.68);

  // Subtle physical wrap-SSS (keeps felt shadows deep and saturated without washing out)
  const sssAmt = mix(float(0.15), float(0.52), u.macroTranslucency);
  mat.thicknessColorNode = albedo.mul(finalAO).mul(sssAmt);
  mat.thicknessDistortionNode = float(0.68);
  mat.thicknessPowerNode = float(3.4);
  mat.thicknessScaleNode = float(0.75);
  mat.thicknessAmbientNode = float(0.18);
  mat.thicknessAttenuationNode = float(1.45);

  mat.positionNode = domeCenter.add(domeOffset.mul(r));
  const vNorm = surfNorm.toVarying();
  mat.normalNode = transformNormalToView(vNorm);
  mat.clearcoatNormalNode = transformNormalToView(vNorm);
  return mat;
}

// ---------------------------------------------------------------------------
// 4. Organ Bumblebee Velvet-Pile Fuzz Layer (Multi-strand fine backlit bee hairs!)
//    Carpets every packed velvet dome on Coral Velvet Cup & Saddle Disc in soft,
//    glowing tactile bumblebee fur swaying with the Di-Octo / cloth-wave motion!
// ---------------------------------------------------------------------------
export function createOrganFuzzMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const mat = new MeshSSSNodeMaterial();

  const posRad = attribute('posRad', 'vec4'); // xyz seated root, w unit radius
  const normAo = attribute('normalAo', 'vec4'); // xyz outward normal, w baked AO
  const flowMix = attribute('flowMix', 'vec4'); // xyz tangent flow, w paletteMix [0..1]
  const bentSeed = attribute('bentSeed', 'vec4'); // w personality seed
  // Template encodes: position.x/z = local radial offset + splay, position.y = strand t [0..1],
  // normal = strand tangent splay direction in local (sideA, outward, sideB) frame!
  const strandDir = normalGeometry;

  const isCup = smoothstep(4.5, 4.9, u.archetypeIndex); // 1 = extra plush bee-hair on coral velvet cup!
  const seed = bentSeed.w;
  const unfurl = staggeredUnfurl(u, seed);

  const rootLocal = livingDeform(u, posRad.xyz).toConst();
  const rootWorld = u.bodyMatrix.mul(vec4(rootLocal, 1.0)).xyz.toConst();
  const outward = normalize(u.bodyMatrix.mul(vec4(normAo.xyz, 0.0)).xyz).toConst();
  const flowW = normalize(u.bodyMatrix.mul(vec4(flowMix.xyz, 0.0)).xyz);
  const sideA = normalize(flowW.sub(outward.mul(dot(flowW, outward)))).toConst();
  const sideB = cross(outward, sideA).toConst();

  const unitScale = mix(float(0.72), float(1.42), clamp(u.beadSize.div(3.0), 0.0, 1.0));
  const domeR = posRad.w.mul(unitScale).mul(unfurl);
  const domeAspect = mix(float(1.14), mix(float(1.15), float(1.68), flowMix.w), isCup);

  // Rotate each tuft azimuthally by per-dome seed so hairs fan organically in all directions
  const rotAng = seed.mul(6.2831853);
  const cR = cos(rotAng);
  const sR = sin(rotAng);
  const rx = strandDir.x.mul(cR).sub(strandDir.z.mul(sR));
  const rz = strandDir.x.mul(sR).add(strandDir.z.mul(cR));
  const hairAim = normalize(
    sideA.mul(rx).add(sideB.mul(rz)).add(outward.mul(strandDir.y)),
  );

  // Anchor hair base directly on the dome surface crown + flank
  const domeCenter = rootWorld.add(outward.mul(domeR.mul(mix(float(0.88), float(1.05), isCup))));
  const hairBase = domeCenter.add(
    sideA.mul(rx.mul(domeR.mul(0.85)))
      .add(sideB.mul(rz.mul(domeR.mul(0.85))))
      .add(outward.mul(strandDir.y.mul(domeR.mul(domeAspect).mul(0.88)))),
  );

  const t = clamp(positionGeometry.y, 0.0, 1.0); // [0..1] base to fine pointed bee-hair tip
  const hairLen = domeR.mul(mix(float(0.95), float(2.55), isCup)).mul(mix(float(0.75), float(1.32), fract(seed.mul(17.3))));
  const energy = motionScale(u);
  const cupAz = atan(rootLocal.z, rootLocal.x);
  const swayPhase = u.time.mul(2.15).sub(cupAz.mul(3.0)).add(seed.mul(6.28));
  const hairSway = sideA
    .mul(sin(swayPhase))
    .add(sideB.mul(cos(swayPhase.mul(0.85))))
    .mul(hairLen.mul(0.32))
    .mul(t.mul(t))
    .mul(energy);
  const drag = wakeDrag(u, rootLocal, rootWorld, hairLen.mul(0.45)).mul(t.mul(t));

  // Tapered fine bumblebee hair width (plump root -> silky needle tip)
  const hairHalfW = domeR.mul(mix(float(0.06), float(0.095), isCup)).mul(float(1.0).sub(t.mul(0.88)));
  const ribbonSide = normalize(cross(hairAim, outward.add(sideA.mul(0.25))));
  const pos = hairBase
    .add(hairAim.mul(t.mul(hairLen)))
    .add(hairSway)
    .add(drag)
    .add(ribbonSide.mul(positionGeometry.x.mul(hairHalfW)));

  const vT = t.toVarying();
  const vMix = flowMix.w.toVarying();
  const vBakedAO = normAo.w.toVarying();

  // Warm backlit bumblebee hair tips: deep indigo-violet root -> soft luminous periwinkle-lavender plush fuzz tip!
  const rootCol = mix(u.rootTone.mul(0.65), u.bodyColor.mul(0.75), vMix);
  const tipCol = mix(u.secondaryAccentColor, vec3(0.82, 0.78, 1.0), float(0.42));
  const albedo = mix(rootCol, tipCol, smoothstep(0.15, 0.92, vT));
  const ao = clamp(mix(vBakedAO.mul(0.45), float(1.0), smoothstep(0.0, 0.75, vT)), 0.12, 1.0);

  mat.colorNode = albedo.mul(multiBounceAO(ao, albedo));
  mat.aoNode = ao;
  mat.roughnessNode = float(0.88);
  mat.clearcoatNode = float(0.0);
  mat.sheenNode = tipCol.mul(0.95).mul(ao);
  mat.sheenRoughnessNode = float(0.55);

  // Soft backlit bee-fur glow through fine hair tips
  mat.thicknessColorNode = tipCol.mul(ao).mul(mix(float(0.25), float(0.95), vT));
  mat.thicknessDistortionNode = float(0.72);
  mat.thicknessPowerNode = float(2.8);
  mat.thicknessScaleNode = float(1.45);
  mat.thicknessAmbientNode = float(0.28);
  mat.thicknessAttenuationNode = float(1.2);

  mat.side = THREE.DoubleSide;
  mat.positionNode = pos;
  const vNorm = hairAim.toVarying();
  mat.normalNode = transformNormalToView(vNorm);
  return mat;
}

// ---------------------------------------------------------------------------
// 3. Organ Sculpted Curved Finger Material
//    - velvet_saddle_disc (Target 1/2): translucent smoky-umber -> honey-amber arching rim palisade
//    - coral_velvet_cup   (Target 6L):  dense matte velvety coral-vermilion inner curtain
// ---------------------------------------------------------------------------
export function createOrganFingerMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const mat = new MeshSSSNodeMaterial();

  const posRad = attribute('posRad', 'vec4'); // xyz seated root, w finger radius
  const normAo = attribute('normalAo', 'vec4'); // xyz outward normal, w baked contact AO
  const flowMix = attribute('flowMix', 'vec4'); // xyz arching flow tangent, w pigment variation
  const bentSeed = attribute('bentSeed', 'vec4'); // w personality seed

  const isCup = smoothstep(4.5, 4.9, u.archetypeIndex); // 0 = Target 1/2 amber comb, 1 = Target 6L coral curtain
  const seed = bentSeed.w;
  const unfurl = staggeredUnfurl(u, seed);

  const rootLocal = livingDeform(u, posRad.xyz).toConst();
  const rootWorld = u.bodyMatrix.mul(vec4(rootLocal, 1.0)).xyz.toConst();
  const outward = normalize(u.bodyMatrix.mul(vec4(normAo.xyz, 0.0)).xyz).toConst();
  const flowW = normalize(u.bodyMatrix.mul(vec4(flowMix.xyz, 0.0)).xyz);
  const flowOrtho = normalize(flowW.sub(outward.mul(dot(flowW, outward)))).toConst();
  const sideDir = normalize(cross(outward, flowOrtho)).toConst();

  const t = positionGeometry.y; // [0..1] root to rounded fingertip
  const reachScale = mix(float(0.68), float(1.38), clamp(u.forkSpread.div(1.2), 0.0, 1.0));
  const lenMult = mix(float(9.8), float(8.8), isCup);
  const fingerLen = posRad.w.mul(lenMult).mul(reachScale).mul(unfurl).toConst();
  const baseRadius = posRad.w
    .mul(mix(float(0.86), float(1.16), seed))
    .mul(float(0.25).add(unfurl.mul(0.75)));

  // Living current (pinned with toConst so evalCurve(t) & evalCurve(t+0.03) share all instance constants!)
  const energy = motionScale(u).toConst();
  const swayAmt = fingerLen.mul(float(0.3).add(u.sway.mul(0.5))).mul(energy).toConst();
  const ripple = u.time.mul(1.35).sub(rootLocal.x.mul(2.4)).sub(rootLocal.z.mul(1.3));
  const wavePhase = ripple.add(seed.mul(1.9)).toConst();
  const cupAz = atan(rootLocal.z, rootLocal.x);
  const cupR = sqrt(rootLocal.x.mul(rootLocal.x).add(rootLocal.z.mul(rootLocal.z)).add(0.0001));
  const diOctoPhase = u.time.mul(2.05).sub(cupAz.mul(3.0)).sub(cupR.mul(1.4)).toConst();

  const swaySide = mix(
    sin(wavePhase).mul(swayAmt).mul(0.55),
    sin(diOctoPhase).mul(fingerLen.mul(0.62)).mul(energy),
    isCup,
  ).toConst();
  const swayArch = mix(
    cos(wavePhase.mul(0.83).add(0.7)).mul(swayAmt).mul(0.4),
    cos(diOctoPhase).mul(fingerLen.mul(0.68)).mul(energy),
    isCup,
  ).toConst();
  const drag = wakeDrag(u, rootLocal, rootWorld, fingerLen.mul(0.45)).toConst();

  // Target 1/2: crisp hugging outward comb;
  // Target 6L: Anthony Howe Di-Octo harmonic kinetic coral petals blooming & everting radially around the rim!
  const archCurl = mix(float(0.55), float(1.2), clamp(u.stiff.oneMinus(), 0.0, 1.0));
  const evalCurve = (s: any) => {
    const cupBloomLift = float(0.34).add(sin(diOctoPhase.sub(s.mul(1.35))).mul(0.42).mul(energy));
    const outLift = mix(float(0.56), cupBloomLift, isCup);
    const cupSweepCurl = float(0.82).add(cos(diOctoPhase.sub(s.mul(1.25))).mul(0.48).mul(energy));
    const flowSweep = mix(float(0.82), cupSweepCurl, isCup);
    const outDist = sin(s.mul(Math.PI * 0.65)).mul(fingerLen.mul(outLift));
    const flowDist = pow(s, mix(float(1.28), float(1.08), isCup)).mul(
      fingerLen.mul(flowSweep).mul(archCurl),
    );
    // s^2 bend + a phase-lagged whip term so motion propagates root -> tip like a kinetic sculpture rib
    const bend = s.mul(s);
    const whip = mix(
      sin(wavePhase.sub(s.mul(1.4))).mul(swayAmt).mul(0.18),
      sin(diOctoPhase.sub(s.mul(1.8))).mul(fingerLen.mul(0.28)).mul(energy),
      isCup,
    )
      .mul(bend)
      .mul(s);
    return rootWorld
      .add(outward.mul(outDist))
      .add(flowOrtho.mul(flowDist.add(swayArch.mul(bend))))
      .add(sideDir.mul(swaySide.mul(bend).add(whip)))
      .add(drag.mul(bend));
  };

  const spinePt = evalCurve(t);
  const tangent = normalize(evalCurve(t.add(0.03)).sub(spinePt));
  const ringU = normalize(sideDir.sub(tangent.mul(dot(sideDir, tangent))));
  const ringV = cross(ringU, tangent);
  const radialDir = ringU.mul(positionGeometry.x).add(ringV.mul(positionGeometry.z));

  // Smooth plump rounded fingertip (capRound) — fleshy soft tips on matte coral cup!
  const tipSpan = float(0.18);
  const capT = clamp(t.sub(float(1.0).sub(tipSpan)).div(tipSpan), 0.0, 1.0);
  const capRound = sqrt(max(float(1.0).sub(capT.mul(capT)), 0.0001));
  const profile = mix(float(1.08), mix(float(0.78), float(0.92), isCup), t).mul(capRound);

  // Target 1 macro detail: delicate transverse joint crease band on amber rim fingers (muted on matte coral cup)
  const vT = t.toVarying();
  const vSeed = seed.toVarying();
  const vMix = flowMix.w.toVarying();
  const creasePos = mix(float(0.36), float(0.66), fract(vSeed.mul(7.31)));
  const creaseDist = vT.sub(creasePos).mul(30.0);
  const creaseBand = exp(creaseDist.mul(creaseDist).negate()).mul(isCup.oneMinus());
  const creaseSlope = creaseDist.mul(creaseBand).mul(-0.65);

  // Authentic material pigment gradient:
  // - Saddle Disc (Target 1/2): deep smoky espresso-umber curved shaft -> warm translucent honey-amber tip!
  // - Coral Cup   (Target 6L):  deep shadowed crimson-mahogany throat base -> rich matte vermilion-coral curtain!
  const rootMult = mix(float(0.46), float(0.38), isCup);
  const rootColor = u.accentColor.mul(rootMult);
  const midColor = u.accentColor;
  const tipBlend = smoothstep(0.42, 0.96, vT);
  const tipColor = mix(midColor, u.warmTone, tipBlend.mul(mix(float(0.88), float(0.45), isCup)));
  // Delicate pale amber-ring highlight along the transverse joint crease (Target 1!)
  const ringHighlight = creaseBand.mul(0.28).mul(smoothstep(0.15, 0.85, abs(creaseDist).oneMinus()));
  const albedo = mix(rootColor, tipColor, smoothstep(0.06, 0.68, vT))
    .mul(mix(float(0.86), float(1.12), vMix))
    .add(u.warmTone.mul(ringHighlight));

  // Baked neighbor contact AO + deep throat/root crevice shadowing
  const vBakedAO = normAo.w.toVarying();
  const rootAO = mix(float(0.18), float(1.0), smoothstep(0.0, 0.42, vT));
  const finalAO = clamp(
    mix(vBakedAO, float(1.0), smoothstep(0.35, 0.9, vT).mul(0.5))
      .mul(rootAO)
      .mul(creaseBand.mul(0.35).oneMinus()),
    0.05,
    1.0,
  );

  // Target 1/2 amber fingers: satin translucent horn/resin; Target 6L coral curtain: MATTE VELVETY RUBBER/FELT!
  const amberRough = clamp(mix(float(0.44), float(0.18), u.macroWetness), 0.14, 0.68);
  const cupRough = clamp(mix(float(0.86), float(0.54), u.macroWetness), 0.45, 0.94);
  const rough = mix(amberRough, cupRough, isCup);
  const coat = mix(clamp(mix(float(0.18), float(0.75), u.macroWetness), 0.0, 0.85), float(0.0), isCup);

  mat.colorNode = albedo.mul(multiBounceAO(finalAO, albedo));
  mat.aoNode = finalAO;
  mat.roughnessNode = rough;
  mat.clearcoatNode = coat;
  mat.clearcoatRoughnessNode = float(0.22);

  // Plush matte coral velvet sheen on Target 6L (zero plastic glare!)
  mat.sheenNode = mix(albedo, vec3(1.0, 0.72, 0.62), 0.35).mul(isCup.mul(0.65)).mul(finalAO);
  mat.sheenRoughnessNode = float(0.72);

  // Warm translucent honey-amber backlit SSS on tips (subtle soft scatter on matte coral cup)
  const sssTip = mix(float(0.18), mix(float(1.15), float(0.55), isCup), smoothstep(0.3, 0.96, vT)).mul(
    mix(float(0.25), float(1.0), u.macroTranslucency),
  );
  mat.thicknessColorNode = mix(albedo, u.warmTone, 0.45).mul(finalAO).mul(sssTip);
  mat.thicknessDistortionNode = float(0.72);
  mat.thicknessPowerNode = float(3.0);
  mat.thicknessScaleNode = mix(float(1.15), float(0.95), u.isLightStudio);
  mat.thicknessAmbientNode = float(0.22);
  mat.thicknessAttenuationNode = float(1.25);

  const surfNorm = normalize(
    normalize(mix(radialDir, tangent, capT.mul(capT)))
      .toVarying()
      .add(tangent.toVarying().mul(creaseSlope)),
  );

  mat.positionNode = spinePt.add(radialDir.mul(baseRadius.mul(profile)));
  mat.normalNode = transformNormalToView(surfNorm);
  mat.clearcoatNormalNode = transformNormalToView(surfNorm);
  return mat;
}
