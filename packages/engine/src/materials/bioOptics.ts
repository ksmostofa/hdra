import * as THREE from 'three';
import { MeshSSSNodeMaterial } from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  abs,
  atan,
  attribute,
  cameraFar,
  cameraNear,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  clamp,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  length,
  luminance,
  max,
  min,
  mix,
  mx_noise_float,
  mx_noise_vec3,
  normalGeometry,
  normalView,
  normalize,
  positionGeometry,
  positionViewDirection,
  pow,
  screenUV,
  select,
  sin,
  smoothstep,
  sqrt,
  transformNormalToView,
  vec2,
  vec3,
  vec4,
  viewZToPerspectiveDepth,
  viewportMipTexture,
} from 'three/tsl';
import type { HydraUniforms } from '../uniforms.js';

const NORM_RADIUS = 1.1;

/**
 * Rodrigues' rotation around unit axis `axis` given precomputed `c = cos(angle), s = sin(angle)`.
 */
function rotateAroundAxisCS(v: any, axis: any, c: any, s: any): any {
  return v
    .mul(c)
    .add(cross(axis, v).mul(s))
    .add(axis.mul(dot(axis, v)).mul(c.oneMinus()));
}

/**
 * Fast exact rotation around Y axis (0, 1, 0) given precomputed `c = cos(angle), s = sin(angle)`.
 */
function rotateAroundYCS(v: any, c: any, s: any): any {
  return vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
}

/**
 * Multi-bounce colored ambient occlusion approximation (Jimenez et al.).
 */
function multiBounceAO(ao: any, albedo: any): any {
  const a = albedo.mul(2.0404).sub(0.3324);
  const b = albedo.mul(-4.7951).add(0.6417);
  const c = albedo.mul(2.7552).add(0.6903);
  return max(ao, a.mul(ao).add(b).mul(ao).add(c).mul(ao));
}

/**
 * Travelling fluid-wave field driving living biological undulation across all archetypes.
 */
function createWaveField(u: HydraUniforms, worldPos: any) {
  const heading = u.waveHeading;
  const rise = u.waveRise;
  const hinge = u.waveHinge;
  const progress = clamp(dot(worldPos, heading).div(NORM_RADIUS * 2.0).add(0.5), 0.0, 1.0);
  // Centered at 1.0 around macroMotionEnergy = 0.55 for exact baseline parity
  const energy = mix(float(0.12), float(1.72), u.macroMotionEnergy);
  const amp = mix(float(1.0), u.waveFade.oneMinus(), progress).mul(u.wave).mul(energy);

  return {
    heading,
    rise,
    hinge,
    knock(phaseDelay: any) {
      const cycle = u.time
        .mul(u.waveSpeed)
        .sub(progress.mul(u.waveFronts))
        .sub(phaseDelay);
      const frac = fract(cycle);
      const accent = (c: any) =>
        mix(float(1.0), u.waveAccent.oneMinus(), fract(floor(c).mul(0.5)).mul(2.0));
      const ang = frac.mul(Math.PI * 2.0);
      const smoothAlong = sin(ang);
      const alongWave = Fn(() => {
        const res = smoothAlong.toVar();
        If(u.wavePunch.greaterThan(0.001), () => {
          const punchAlong = sin(frac.mul(Math.PI * 2.0 * 1.5)).mul(exp(frac.mul(-5.0)));
          res.assign(mix(smoothAlong, punchAlong, u.wavePunch));
        });
        return res;
      })();
      return {
        along: alongWave.mul(amp).mul(accent(cycle)),
        up: cos(ang)
          .mul(u.wavePunch.oneMinus())
          .mul(amp)
          .mul(accent(cycle.sub(0.25)))
          .mul(0.35),
      };
    },
  };
}

/**
 * Per-bud / per-point kinematic wave deformation matching Theo's baseline + ribbon swim.
 * Uses uniform-coherent branching so inactive axes execute zero rotations / trig / wave evaluations.
 */
function createBodyMotion(u: HydraUniforms, worldPos: any) {
  const wf = createWaveField(u, worldPos);
  const k = wf.knock(float(0.0));
  const radial = smoothstep(NORM_RADIUS * 0.15, NORM_RADIUS, length(worldPos)).mul(u.budWave);

  const applySpin = (v: any, isPoint: boolean) =>
    Fn(() => {
      const out = v.toVar();
      If(u.budWave.greaterThan(0.0001), () => {
        If(u.budAxis.greaterThan(1.5).and(u.budAxis.lessThan(2.5)), () => {
          const rUp = k.along.mul(radial);
          out.assign(rotateAroundYCS(out, cos(rUp), sin(rUp)));
        })
          .ElseIf(u.budAxis.lessThan(0.5), () => {
            const rHinge = k.along.mul(radial);
            const rRise = k.up.mul(2.0).mul(radial);
            const tmp = rotateAroundAxisCS(out, wf.hinge, cos(rHinge), sin(rHinge));
            out.assign(rotateAroundAxisCS(tmp, wf.rise, cos(rRise), sin(rRise)));
          })
          .ElseIf(u.budAxis.lessThan(1.5), () => {
            const budCentreWorld = u.bodyMatrix.mul(vec4(attribute('budCentre', 'vec3'), 1.0)).xyz;
            const budAxisWorld = u.bodyMatrix.mul(vec4(attribute('budAxis', 'vec3'), 0.0)).xyz;
            const localSpin = createWaveField(u, budCentreWorld)
              .knock(float(0.0))
              .along.mul(u.budWave)
              .mul(2.0);
            const cL = cos(localSpin);
            const sL = sin(localSpin);
            if (isPoint) {
              out.assign(
                budCentreWorld.add(rotateAroundAxisCS(out.sub(budCentreWorld), budAxisWorld, cL, sL)),
              );
            } else {
              out.assign(rotateAroundAxisCS(out, budAxisWorld, cL, sL));
            }
          })
          .Else(() => {
            const rHead = k.along.mul(radial);
            out.assign(rotateAroundAxisCS(out, wf.heading, cos(rHead), sin(rHead)));
          });
      });
      return out;
    })();

  // Extra sinuous ribbon swim undulation when archetype is nudibranch_ribbon (1) or segmented (3)
  const swimOffset = Fn(() => {
    const off = vec3(0.0, 0.0, 0.0).toVar();
    If(u.ribbonSwim.greaterThan(0.0001), () => {
      If(u.archetypeIndex.greaterThan(0.5).and(u.archetypeIndex.lessThan(1.5)), () => {
        const budCentreX = u.bodyMatrix.mul(vec4(attribute('budCentre', 'vec3'), 1.0)).x;
        const nudiPhase = budCentreX.mul(2.45).sub(u.time.mul(2.15));
        const nudiHeave = sin(nudiPhase).mul(0.088).mul(u.ribbonSwim);
        const nudiSway = cos(nudiPhase.mul(0.85)).mul(0.046).mul(u.ribbonSwim);
        off.assign(vec3(0.0, nudiHeave, nudiSway));
      }).ElseIf(u.archetypeIndex.greaterThan(2.5).and(u.archetypeIndex.lessThan(3.5)), () => {
        const segWave = sin(worldPos.x.mul(2.8).sub(u.time.mul(1.8)))
          .mul(0.065)
          .mul(u.ribbonSwim);
        off.assign(vec3(0.0, segWave, segWave.mul(0.55)));
      });
    });
    return off;
  })();

  return {
    wf,
    k0: k,
    point(p: any) {
      return applySpin(p, true).add(swimOffset);
    },
    direction(d: any): any {
      return normalize(applySpin(d, false));
    },
  };
}

/**
 * Shared instance anchor frame for tentacles, beads, hairs, scales, ocelli, and frills.
 */
function createInstanceFrame(u: HydraUniforms) {
  const rootAttr = attribute('root', 'vec4');
  const reachAttr = attribute('reach', 'vec4');
  const rootStill = u.bodyMatrix.mul(vec4(rootAttr.xyz, 1.0)).xyz.toConst();
  const motion = createBodyMotion(u, rootStill);
  const rootNow = motion.point(rootStill).toConst();
  const rotDir = (d: any) => motion.direction(u.bodyMatrix.mul(vec4(d, 0.0)).xyz);
  const outward = rotDir(reachAttr.xyz).toConst();
  const refAxis = select(abs(reachAttr.y).lessThan(0.9), vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0));
  const rawAcross: any = rotDir(cross(reachAttr.xyz, refAxis));
  const acrossA: any = normalize(rawAcross.sub(outward.mul(dot(rawAcross, outward)))).toConst();
  const acrossB: any = cross(outward, acrossA).toConst();

  return {
    root: rootAttr,
    personality: rootAttr.w,
    length: reachAttr.w,
    rootStill,
    rootNow,
    outward,
    acrossA,
    acrossB,
    wf: motion.wf,
    k0: motion.k0,
  };
}

/**
 * Procedural warm/cool pigment patches + per-bud variation + root darkening.
 * Exact full-strength calibration for rich organic depth (plum roots, mottled patches).
 */
function computePigmentTone(
  u: HydraUniforms,
  samplePos: any,
  budCentre: any,
  rootFade: any = float(0.0),
  personality?: any,
) {
  // Scalar mx_noise_float (3x cheaper than mx_noise_vec3().x) gated by uniform u.tonePatches
  const patchNoise = Fn(() => {
    const out = float(0.0).toVar();
    If(u.tonePatches.greaterThan(0.001), () => {
      out.assign(mx_noise_float(samplePos.mul(u.tonePatchSize)).mul(1.6).mul(u.tonePatches));
    });
    return out;
  })();
  const budRand = fract(sin(dot(budCentre, vec3(12.9898, 78.233, 37.719)).add(1.7)).mul(43758.5453))
    .mul(2.0)
    .sub(1.0);
  const ownRand = personality
    ? fract(personality.mul(17.31)).mul(2.0).sub(1.0).mul(u.toneOwn)
    : float(0.0);

  const shift = clamp(
    patchNoise.add(budRand.mul(u.toneBuds)).add(ownRand),
    -1.0,
    1.0,
  ).toVarying();

  const warmCool = mix(vec3(1.0), u.warmTone, max(shift, 0.0)).mul(
    mix(vec3(1.0), u.coolTone, max(shift.negate(), 0.0)),
  );
  const rootFactor = clamp(rootFade.oneMinus(), 0.0, 1.0);
  const rootTint = mix(vec3(1.0), u.rootTone, rootFactor.mul(rootFactor).mul(u.toneRoot));
  return warmCool.mul(rootTint);
}

/**
 * Procedural cellular organic micro-dirt / pigment speckles along tentacles.
 * Uses immutable `positionGeometry` so cylinder circumference angle is never corrupted by `positionNode`.
 */
function computeMicroSpeckles(u: HydraUniforms, distAlong: any, radiusRef: any, personality: any) {
  return Fn(() => {
    const outCol = vec3(1.0).toVar();
    If(u.dirt.greaterThan(0.001), () => {
      const angleU = atan(positionGeometry.z, positionGeometry.x).div(Math.PI * 2.0);
      const layer = (cols: number, seedOffset: number) => {
        const vCoord = distAlong.div(radiusRef.mul((Math.PI * 2.0) / cols));
        const cell = vec2(angleU.mul(cols), vCoord);
        const id = floor(cell);
        const f = fract(cell);
        const h = fract(
          sin(dot(id, vec2(127.1, 311.7)).add(personality.mul(91.3)).add(seedOffset)).mul(43758.5453),
        );
        const present = select(h.lessThan(u.dirt.mul(0.3)), float(1.0), float(0.0));
        const center = vec2(fract(h.mul(1731.7)), fract(h.mul(4173.3))).mul(0.6).add(0.2);
        const stretch = vec2(
          mix(float(1.0), float(3.0), pow(fract(h.mul(733.1)), 3.0)),
          mix(float(1.0), float(3.0), pow(fract(h.mul(919.7)), 3.0)),
        );
        const rad = u.dirtSize.mul(mix(float(0.4), float(1.0), fract(h.mul(271.9))));
        const d = length(f.sub(center).mul(stretch));
        const aaFade = smoothstep(rad, rad.mul(3.0), fwidth(vCoord));
        return smoothstep(rad.mul(0.5), rad, d).oneMinus().mul(present).mul(aaFade.oneMinus());
      };
      const mask = max(layer(6, 0.0), layer(15, 57.3));
      outCol.assign(mix(vec3(1.0), u.dirtTone, mask));
    });
    return outCol;
  })();
}

function baseAlbedoFromTint(u: HydraUniforms, tintXY: any): any {
  return mix(u.bodyColor, u.accentColor, clamp(tintXY.x, 0.0, 1.0)).mul(tintXY.y);
}

function tuftAO(u: HydraUniforms, tuftDensity: any): any {
  return exp(max(tuftDensity.sub(0.25), 0.0).mul(u.tuftShade).negate());
}

/**
 * Unified Dual-Calibrated Bio-Optical Material Factory.
 * Preserves 1:1 matte velvet fidelity on bead/hair/body shells while enabling
 * physical SSS, Beer-Lambert absorption, thin-film iridescence, wet clearcoat,
 * and energy-conserving Fresnel rim glow on translucent/glossy structures.
 */
function buildBioOpticalMaterial(
  u: HydraUniforms,
  albedo: any,
  accentMask: any,
  ao: any,
  thicknessMask: any = float(1.0),
  knobMask: any = float(0.0),
  toneColor: any = vec3(1.0),
  overrides?: {
    roughness?: any;
    clearcoat?: any;
    clearcoatRoughness?: any;
    iridescence?: any;
    sheenBoost?: any;
    matteShell?: boolean;
  },
): MeshSSSNodeMaterial {
  const mat = new MeshSSSNodeMaterial();
  const byAccent = (a: any, b: any) => mix(a, b, clamp(accentMask, 0.0, 1.0));

  const baseRough = overrides?.roughness ?? byAccent(u.roughness, u.accentRoughness);
  const baseCoat = overrides?.clearcoat ?? byAccent(u.clearcoat, u.accentClearcoat);
  const baseCoatRough =
    overrides?.clearcoatRoughness ?? byAccent(u.clearcoatRoughness, u.accentClearcoatRoughness);

  if (overrides?.matteShell) {
    // Respect exact matte velvet finish (zero forced wetness gloss or disco-ball iridescence)
    mat.roughnessNode = clamp(baseRough, 0.02, 1.0);
    mat.clearcoatNode = clamp(baseCoat, 0.0, 1.0);
    mat.clearcoatRoughnessNode = clamp(baseCoatRough, 0.02, 1.0);
  } else {
    // Center macroWetness around 0.62 -> 1.0x multiplier so preset calibration stays exact
    const wetCoatMul = mix(float(0.45), float(1.34), u.macroWetness);
    const wetRoughMul = mix(float(1.31), float(0.81), u.macroWetness);
    const knob = knobMask.mul(byAccent(u.knobGloss, u.accentKnobGloss));
    mat.roughnessNode = clamp(baseRough.mul(wetRoughMul), 0.0, 1.0);
    mat.clearcoatNode = clamp(mix(baseCoat.mul(wetCoatMul), float(1.0), knob), 0.0, 1.0);
    mat.clearcoatRoughnessNode = clamp(mix(baseCoatRough, float(0.04), knob), 0.02, 1.0);
  }

  // Subtle porcelain / velvet sheen (0 when porcelainSheen == 0)
  const sheenVal = clamp(u.porcelainSheen.add(overrides?.sheenBoost ?? float(0.0)), 0.0, 1.0);
  mat.sheenNode = mix(vec3(1.0), albedo, 0.45).mul(sheenVal.mul(0.48));
  mat.sheenRoughnessNode = float(0.5);

  // Physical thin-film interference iridescence.
  // Leave iridescenceNode unset on matte shells so Three.js strips the Airy thin-film BRDF completely!
  if (!overrides?.matteShell || overrides?.iridescence !== undefined) {
    const iridAmount =
      overrides?.iridescence !== undefined
        ? clamp(overrides.iridescence, 0.0, 1.0)
        : clamp(u.iridescence.mul(mix(float(0.55), float(1.45), u.macroIridescence)), 0.0, 1.0);
    mat.iridescenceNode = iridAmount;
    mat.iridescenceIORNode = u.iridescenceIOR;
    mat.iridescenceThicknessNode = u.iridescenceThickness;
  } else {
    mat.iridescence = 0;
  }

  // Beer-Lambert volumetric absorption deepens saturated colors gracefully in Light Studio
  const beerFactor = exp(
    vec3(1.0).sub(clamp(albedo, 0.04, 0.99)).mul(u.absorptionDepth).mul(thicknessMask).mul(-0.2),
  );
  const studioColor = mix(albedo, albedo.mul(beerFactor), u.isLightStudio.mul(0.42));

  mat.colorNode = studioColor.mul(multiBounceAO(ao, studioColor));
  mat.aoNode = ao;

  // Subsurface scattering: exact 1.0x parity in Abyssal Dark, softened in Light Studio
  const sssGain = mix(float(0.35), float(1.16), u.macroTranslucency);
  mat.thicknessColorNode = studioColor.mul(ao).mul(thicknessMask).mul(sssGain);
  mat.thicknessDistortionNode = u.sssDistortion;
  mat.thicknessPowerNode = u.sssPower;
  mat.thicknessScaleNode = u.sssScale.mul(mix(float(1.0), float(0.55), u.isLightStudio));
  mat.thicknessAmbientNode = u.sssAmbient.mul(mix(float(1.0), float(0.55), u.isLightStudio));
  mat.thicknessAttenuationNode = u.sssAttenuation;

  // Dual-calibrated Fresnel rim & core translucency glow with gentle HDR knee (preserves crisp tips, never clips white!)
  const ndotv = abs(dot(normalView, positionViewDirection));
  const fresnel = pow(clamp(float(1.0).sub(ndotv), 0.0, 1.0), byAccent(u.edgePower, u.accentEdgePower));
  const rimTint = mix(studioColor, toneColor, byAccent(u.jellyWhite, u.accentJellyWhite));
  const glowEnergy = fresnel
    .mul(byAccent(u.edgeGlow, u.accentEdgeGlow))
    .add(byAccent(u.innerGlow, u.accentInnerGlow));
  const modeAttenuation = mix(float(1.0), float(0.14), u.isLightStudio);
  const rawEmissive = rimTint.mul(glowEnergy).mul(thicknessMask).mul(ao).mul(modeAttenuation);
  mat.emissiveNode = rawEmissive.div(rawEmissive.add(2.6)).mul(2.6);

  return mat;
}

// ---------------------------------------------------------------------------
// 1. Body Core Material
// ---------------------------------------------------------------------------
export function createBodyMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const tintAttr = attribute('tint', 'vec3');
  const shut = tuftAO(u, tintAttr.z);
  const tone = computePigmentTone(u, positionGeometry, attribute('budCentre', 'vec3'));

  // Nudibranch ribbon (archetypeIndex == 1) supports 4-stop biological mantle pigmentation;
  // Segmented colony (archetypeIndex == 3) supports silky gradient flying octopus-ribbons (tEdge > 0.34)!
  const isNudibranch = smoothstep(
    0.5,
    1.0,
    clamp(abs(u.archetypeIndex.sub(1.0)).oneMinus(), 0.0, 1.0),
  );
  const isSegmented = smoothstep(
    0.5,
    1.0,
    clamp(abs(u.archetypeIndex.sub(3.0)).oneMinus(), 0.0, 1.0),
  );
  const tEdge = clamp(tintAttr.x, 0.0, 1.0);
  const crestBand = smoothstep(0.16, 0.34, tEdge).mul(smoothstep(0.50, 0.62, tEdge).oneMinus());
  const skirtBand = smoothstep(0.50, 0.72, tEdge);
  const hemBand = smoothstep(0.84, 1.0, tEdge);

  const hemTint = mix(u.secondaryAccentColor, vec3(1.0, 0.68, 0.84), float(0.45));
  const skirtColor = mix(u.accentColor, hemTint, hemBand.mul(0.55));

  // Biological swimming-wing macro surface detail on nudibranch (Spanish-dancer translucent vein network + lace margin speckles!)
  // Gated so non-nudibranch species & inner body pixels execute zero 3D noise evaluations; uses scalar mx_noise_float (3x cheaper)!
  const detailedSkirt = Fn(() => {
    const outCol = skirtColor.toVar();
    If(
      u.archetypeIndex.greaterThan(0.5).and(u.archetypeIndex.lessThan(1.5)).and(tEdge.greaterThan(0.42)),
      () => {
        const wingDetailMask = smoothstep(0.42, 0.62, tEdge);
        const veinNoiseA = mx_noise_float(positionGeometry.mul(vec3(16.0, 7.0, 16.0)));
        const veinNoiseB = mx_noise_float(
          positionGeometry.mul(vec3(34.0, 14.0, 34.0)).add(vec3(17.3, 31.7, 11.1)),
        );
        const veinRidges = smoothstep(0.16, 0.0, abs(veinNoiseA.add(veinNoiseB.mul(0.42)))).mul(
          wingDetailMask,
        );
        const cellGrain = mx_noise_float(positionGeometry.mul(48.0)).mul(0.5).add(0.5);
        const marginSpots = smoothstep(
          0.62,
          0.82,
          mx_noise_float(positionGeometry.mul(24.0).add(vec3(9.4, 21.8, 43.2))).mul(0.5).add(0.5),
        )
          .mul(smoothstep(0.76, 0.96, tEdge))
          .mul(wingDetailMask);
        outCol.assign(
          mix(
            skirtColor.mul(
              mix(float(1.0), mix(float(0.86), float(1.14), cellGrain), wingDetailMask.mul(0.75)),
            ),
            u.bodyColor.mul(1.12),
            veinRidges.mul(0.38),
          ).add(vec3(1.0, 0.84, 0.92).mul(marginSpots.mul(0.28))),
        );
      },
    );
    return outCol;
  })();

  const nudiBase = mix(
    mix(u.bodyColor, u.secondaryAccentColor, crestBand),
    detailedSkirt,
    skirtBand,
  ).mul(tintAttr.y);

  // Segmented octopus-like undulating terracotta pleated collar curtains (original warm rust-mahogany palette + alive propulsion!)
  const segRibT = smoothstep(0.35, 1.0, tEdge);
  const segRibMask = isSegmented.mul(smoothstep(0.32, 0.44, tEdge));
  const standardBase = mix(
    baseAlbedoFromTint(u, tintAttr.xy),
    mix(u.bodyColor, u.accentColor, smoothstep(0.32, 0.44, tEdge)).mul(tintAttr.y),
    isSegmented,
  );
  const effectiveTone = tone;
  const albedo = mix(standardBase, nudiBase, isNudibranch).mul(effectiveTone).mul(shut);

  // Glossy liquid metallic-sheen inner ruffle crest + pearlescent translucent outer hem on nudibranch;
  // rich translucent mahogany-terracotta sheen on metameric pleated skirt curtains
  const crestIrid = max(
    isNudibranch.mul(max(crestBand.mul(1.15), hemBand.mul(0.75))).mul(u.iridescence),
    segRibMask.mul(u.iridescence).mul(0.55),
  );
  const bodyRough = mix(
    mix(u.beadRoughness, u.accentRoughness, segRibMask),
    mix(mix(u.accentRoughness, float(0.24), hemBand), float(0.14), crestBand),
    isNudibranch.mul(smoothstep(0.14, 0.36, tEdge)),
  );
  const bodyCoat = mix(
    mix(u.beadClearcoat, u.accentClearcoat, segRibMask),
    mix(mix(u.accentClearcoat, float(0.42), hemBand), float(0.82), crestBand),
    isNudibranch.mul(smoothstep(0.14, 0.36, tEdge)),
  );
  const bodyCoatRough = mix(
    mix(u.beadClearcoatRoughness, u.accentClearcoatRoughness, segRibMask),
    mix(mix(u.accentClearcoatRoughness, float(0.24), hemBand), float(0.14), crestBand),
    isNudibranch.mul(smoothstep(0.14, 0.36, tEdge)),
  );

  // AO: Theo uses `shut * 0.5` on colonies (deep dark inner core);
  // nudibranch uses full analytical pleat crevice AO; segmented terracotta skirt keeps deep velvet roots & glowing pleated hems
  const nudiAO = mix(u.shadeFloor, float(1.0), shut).clamp(0.0, 1.0);
  const segRibAO = mix(float(0.36), float(0.95), smoothstep(0.0, 0.65, segRibT));
  const bodyAO = mix(
    mix(shut.mul(0.5), segRibAO, segRibMask),
    nudiAO,
    isNudibranch,
  );

  // Thin backlit SSS on outer ruffled skirt & translucent terracotta pleated curtains
  const nudiThickness = mix(float(0.28), float(1.15), smoothstep(0.52, 0.98, tEdge));
  const segThickness = mix(float(0.32), float(0.88), segRibT);

  const mat = buildBioOpticalMaterial(
    u,
    albedo,
    tintAttr.x,
    bodyAO,
    mix(mix(float(0.4), segThickness, isSegmented), nudiThickness, isNudibranch),
    float(0.0),
    effectiveTone,
    {
      roughness: bodyRough,
      clearcoat: bodyCoat,
      clearcoatRoughness: bodyCoatRough,
      iridescence: crestIrid,
      matteShell: true,
    },
  );
  // Subtle liquid metallic luster on the iridescent violet-emerald inner ruffle crest
  mat.metalnessNode = isNudibranch.mul(crestBand).mul(0.42);

  const worldPos = u.bodyMatrix.mul(vec4(positionGeometry, 1.0)).xyz.toConst();
  const baseWorldNorm = u.bodyMatrix.mul(vec4(normalGeometry, 0.0)).xyz.toConst();

  // Branch wing/skirt flap deformation on archetype & ribbonSwim (zero Rodrigues math on static/colony bodies!)
  const flapData = Fn(() => {
    const outAngle = float(0.0).toVar();
    const outFlutter = float(0.0).toVar();
    If(u.ribbonSwim.greaterThan(0.0001), () => {
      If(u.archetypeIndex.greaterThan(0.5).and(u.archetypeIndex.lessThan(1.5)), () => {
        const budCentreX = u.bodyMatrix.mul(vec4(attribute('budCentre', 'vec3'), 1.0)).x;
        const wingFlex = smoothstep(0.18, 0.96, tEdge);
        const wingPhase = budCentreX.mul(3.15).sub(u.time.mul(2.35)).sub(wingFlex.mul(1.15));
        const rajiformWave = sin(wingPhase)
          .mul(0.42)
          .add(sin(wingPhase.mul(2.0).add(0.45)).mul(0.065).mul(wingFlex));
        outAngle.assign(rajiformWave.mul(pow(wingFlex, 1.15)).mul(u.ribbonSwim));
      }).ElseIf(u.archetypeIndex.greaterThan(2.5).and(u.archetypeIndex.lessThan(3.5)), () => {
        const budCentreX = u.bodyMatrix.mul(vec4(attribute('budCentre', 'vec3'), 1.0)).x;
        const ribSeed = tintAttr.z.mul(26.18);
        const strokePhase = u.time.mul(2.15).sub(segRibT.mul(2.8)).sub(budCentreX.mul(1.45));
        const octopusSweep = sin(strokePhase)
          .mul(0.44)
          .add(sin(strokePhase.mul(1.6).add(ribSeed)).mul(0.18).mul(segRibT));
        outAngle.assign(octopusSweep.mul(pow(segRibT, 1.15)).mul(u.ribbonSwim));
        outFlutter.assign(
          cos(strokePhase.add(ribSeed.mul(0.5)))
            .mul(0.085)
            .mul(segRibT.mul(segRibT))
            .mul(u.ribbonSwim),
        );
      });
    });
    return vec2(outAngle, outFlutter);
  })().toConst();

  const totalFlapAngle = flapData.x;
  const tipFlutter = flapData.y;
  const budCentreWorld = u.bodyMatrix.mul(vec4(attribute('budCentre', 'vec3'), 1.0)).xyz.toConst();
  const budAxisWorld = normalize(
    u.bodyMatrix.mul(vec4(attribute('budAxis', 'vec3'), 0.0)).xyz.add(vec3(1e-5, 0.0, 0.0)),
  ).toConst();
  const flapC = cos(totalFlapAngle).toConst();
  const flapS = sin(totalFlapAngle).toConst();

  const undulatedPos = Fn(() => {
    const out = worldPos.toVar();
    If(abs(totalFlapAngle).greaterThan(0.0001).or(abs(tipFlutter).greaterThan(0.0001)), () => {
      out.assign(
        budCentreWorld
          .add(rotateAroundAxisCS(worldPos.sub(budCentreWorld), budAxisWorld, flapC, flapS))
          .add(budAxisWorld.mul(tipFlutter)),
      );
    });
    return out;
  })().toConst();

  const undulatedNorm = Fn(() => {
    const out = baseWorldNorm.toVar();
    If(abs(totalFlapAngle).greaterThan(0.0001), () => {
      out.assign(rotateAroundAxisCS(baseWorldNorm, budAxisWorld, flapC, flapS));
    });
    return out;
  })();

  const motion = createBodyMotion(u, undulatedPos);
  mat.positionNode = motion.point(undulatedPos);
  const worldNorm = motion.direction(undulatedNorm).toVarying();
  mat.normalNode = transformNormalToView(worldNorm);
  mat.clearcoatNormalNode = transformNormalToView(worldNorm);
  return mat;
}

// ---------------------------------------------------------------------------
// 2. Micro-Beads & Cilia Shared Frame
// ---------------------------------------------------------------------------
/**
 * Staggered cubic ease-out unfurl envelope driven by `u.morphProgress` [0..1].
 * At morphProgress === 1.0, evaluates identically to 1.0 (zero steady-state impact).
 */
function unfurlFactor(u: HydraUniforms, personality: any): any {
  const localT = clamp(u.morphProgress.mul(1.42).sub(personality.mul(0.42)), 0.0, 1.0);
  const inv = localT.oneMinus();
  return float(1.0).sub(inv.mul(inv).mul(inv));
}

function createBeadFrame(u: HydraUniforms, needRingBasis = false) {
  const frame = createInstanceFrame(u);
  const tintAttr = attribute('tint', 'vec3');
  const tone = computePigmentTone(
    u,
    frame.root.xyz,
    attribute('budCentre', 'vec3'),
    float(0.0),
    frame.personality,
  ).toVarying();
  const shut = tuftAO(u, tintAttr.z).toVarying();
  const paint = baseAlbedoFromTint(u, tintAttr.xy).mul(tone).toVarying();
  const unfurl = unfurlFactor(u, frame.personality);
  const radius = frame.length.mul(0.5).mul(u.beadSize).mul(unfurl);
  // Reuse wave field already evaluated by createInstanceFrame
  const lean = frame.wf.heading
    .mul(frame.k0.along)
    .add(frame.wf.rise.mul(frame.k0.up))
    .mul(u.beadWave);
  const standing: any = normalize(frame.outward.add(lean));
  const ringA: any = needRingBasis
    ? normalize(frame.acrossA.sub(standing.mul(dot(frame.acrossA, standing))))
    : frame.acrossA;

  return {
    own: frame.personality,
    tint: tintAttr,
    tone,
    paint,
    radius,
    foot: frame.rootNow,
    lean,
    standing,
    ringA,
    shut,
  };
}

/**
 * Exact Camera-Facing Analytical Ray-Sphere Impostor for Micro-Beads.
 * Uses a 2-triangle (4-vertex) front-tangent billboard per bead instead of a 48-triangle (35-vertex)
 * polygon sphere: 24x fewer triangles, 8.75x fewer vertex invocations, mathematically smooth spheres
 * at any macro zoom, and exact frag depth!
 */
export function createBeadMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const b = createBeadFrame(u, false);
  const sphereCenter = b.foot.add(b.standing.mul(b.radius)).toConst();
  const toCam = normalize(cameraPosition.sub(sphereCenter)).toConst();
  const camUpWorld = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  const right = normalize(cross(camUpWorld, toCam)).toConst();
  const up = cross(toCam, right).toConst();

  const worldQuadPos = sphereCenter
    .add(toCam.mul(b.radius))
    .add(right.mul(positionGeometry.x.mul(b.radius).mul(1.02)))
    .add(up.mul(positionGeometry.y.mul(b.radius).mul(1.02)));

  const vCenter: any = sphereCenter.toVarying();
  const vRadius: any = b.radius.toVarying();
  const vStanding: any = b.standing.toVarying();
  const vWorldPos: any = worldQuadPos.toVarying();

  // Exact world-space ray-sphere intersection in fragment shader
  const rayDir = normalize(vWorldPos.sub(cameraPosition));
  const oc = cameraPosition.sub(vCenter);
  const bDot = dot(oc, rayDir);
  const cDot = dot(oc, oc).sub(vRadius.mul(vRadius));
  const disc = bDot.mul(bDot).sub(cDot);

  const hitData = Fn(() => {
    If(vRadius.lessThan(0.00001).or(disc.lessThan(0.0)), () => {
      Discard();
    });
    const tHit = bDot.negate().sub(sqrt(max(disc, 0.0)));
    const hitWorld = cameraPosition.add(rayDir.mul(tHit));
    const surfNorm = hitWorld.sub(vCenter).div(max(vRadius, 0.00001));
    const hitViewZ = cameraViewMatrix.mul(vec4(hitWorld, 1.0)).z;
    return vec4(surfNorm, hitViewZ);
  })();

  const surfNorm = hitData.xyz;
  const hitViewZ = hitData.w;
  const cosCrown = dot(surfNorm, vStanding);
  const depthFromCrown = cosCrown.oneMinus().mul(vRadius);
  const bedAO = mix(
    u.shadeFloor,
    float(1.0),
    smoothstep(0.1, 0.62, depthFromCrown.mul(9.0)).oneMinus(),
  );

  const mat = buildBioOpticalMaterial(
    u,
    b.paint.mul(b.shut),
    b.tint.x,
    bedAO.mul(b.shut),
    float(1.0),
    float(0.0),
    b.tone,
    {
      roughness: u.beadRoughness,
      clearcoat: u.beadClearcoat,
      clearcoatRoughness: u.beadClearcoatRoughness,
      matteShell: true,
    },
  );

  mat.positionNode = worldQuadPos;
  mat.depthNode = viewZToPerspectiveDepth(hitViewZ, cameraNear, cameraFar);
  mat.normalNode = transformNormalToView(surfNorm);
  mat.clearcoatNormalNode = transformNormalToView(surfNorm);
  return mat;
}

/**
 * Camera-Facing Curved Cylindrical Ribbon for Micro-Hairs / Cilia.
 * 4 triangles (6 vertices) per hair instead of 24 triangles (20 vertices): 6x fewer triangles,
 * zero sub-pixel dropout, identical cylindrical shading.
 */
export function createHairMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const b = createBeadFrame(u, true);
  const t = positionGeometry.y;
  const hLen = b.radius.mul(u.hairLength);
  const hGirth = b.radius.mul(u.hairGirth).mul(t.oneMinus());
  const curlAng = fract(b.own.mul(91.7)).mul(Math.PI * 2.0);
  const bendDir = b.ringA
    .mul(cos(curlAng))
    .add(cross(b.ringA, b.standing).mul(sin(curlAng)))
    .mul(0.45)
    .add(b.lean.mul(0.6));

  const spinePos = b.foot
    .add(b.standing.mul(b.radius.mul(1.9)))
    .add(b.standing.mul(t).add(bendDir.mul(t).mul(t)).mul(hLen));

  const hairTan: any = normalize(b.standing.add(bendDir.mul(t.mul(2.0))));
  const toCam: any = normalize(cameraPosition.sub(spinePos));
  const rawSide: any = cross(hairTan, toCam);
  const sideLenSq = dot(rawSide, rawSide);
  const side: any = select(
    sideLenSq.greaterThan(0.0001),
    rawSide.div(sqrt(max(sideLenSq, 0.0001))),
    b.ringA,
  );

  const mat = buildBioOpticalMaterial(
    u,
    b.paint.mul(b.shut),
    b.tint.x,
    b.shut,
    float(1.0),
    float(0.0),
    b.tone,
    {
      roughness: u.beadRoughness,
      clearcoat: u.beadClearcoat,
      clearcoatRoughness: u.beadClearcoatRoughness,
      matteShell: true,
    },
  );
  mat.side = THREE.DoubleSide;

  mat.positionNode = spinePos.add(side.mul(positionGeometry.x.mul(hGirth)));
  const cylNorm = normalize(side.mul(positionGeometry.x).add(toCam.mul(0.85))).toVarying();
  mat.normalNode = transformNormalToView(cylNorm);
  mat.clearcoatNormalNode = transformNormalToView(cylNorm);
  return mat;
}

// ---------------------------------------------------------------------------
// 3. Forking Translucent Tentacles / Cerata Material (Hero Layer)
// ---------------------------------------------------------------------------
export function createTentacleMaterial(
  u: HydraUniforms,
  enableBackdropTransmission = true,
): MeshSSSNodeMaterial {
  const f = createInstanceFrame(u);
  const tintAttr = attribute('tint', 'vec3');
  const forkAttr = attribute('fork', 'vec4');
  const unfurl = unfurlFactor(u, f.personality);
  const effLength = f.length.mul(unfurl);

  // Non-uniform lengthwise parameterization concentrating segments at rounded tip knob
  // Uses immutable `positionGeometry.y` so fragment stage reads exact [0..1] template coord!
  const seg = positionGeometry.y.oneMinus().mul(32.0);
  const knobLen = min(effLength.mul(0.4), u.knobLength);
  const knobT = clamp(seg.div(12.0), 0.0, 1.0);
  const shaftT = clamp(seg.sub(12.0).div(20.0), 0.0, 1.0);
  const distFromTip = pow(knobT, 1.5)
    .mul(knobLen)
    .add(effLength.sub(knobLen).mul(float(1.0).sub(pow(shaftT.oneMinus(), 1.5))));
  const distFromRoot = effLength.sub(distFromTip);
  const tAlong = distFromRoot.div(max(effLength, 0.001));

  // Fluid wake + organic turbulence sway (pin instance-constants so evalSpine(t) & evalSpine(t+0.05) never recompute)
  const wakeVel = u.wakeMatrix.mul(vec4(f.root.xyz, 1.0)).xyz.sub(f.rootStill).mul(2.0);
  const inwardDot = min(dot(wakeVel, f.outward), 0.0);
  const swirl = Fn(() => {
    const out = vec3(0.0, 0.0, 0.0).toVar();
    If(u.sway.greaterThan(0.001), () => {
      out.assign(
        mx_noise_vec3(
          f.rootNow.mul(0.3).add(vec3(0.0, u.time.mul(0.22), u.time.mul(0.1))),
        ).mul(u.sway),
      );
    });
    return out;
  })();
  const swayVec = wakeVel
    .sub(f.outward.mul(inwardDot).mul(0.85))
    .add(swirl)
    .toConst();

  const forkDir = (ang: any) => f.acrossA.mul(cos(ang)).add(f.acrossB.mul(sin(ang)));
  const dir1 = forkDir(forkAttr.y).toConst();
  const dir2 = forkDir(forkAttr.w).toConst();
  const wSpeed = u.time.mul(f.personality.mul(0.5).add(0.9)).toConst();
  const wSeed = f.personality.mul(40.0).toConst();

  const wf = f.wf;
  const phaseSpan = mix(float(0.32), float(0.12), u.wavePunch);
  const waveAt = (s: any) => {
    const k = wf.knock(s.mul(phaseSpan));
    const tipBoost = pow(s, u.waveTips.mul(2.0).add(1.0)).mul(u.waveTips.add(1.0));
    return wf.heading.mul(k.along).add(wf.rise.mul(k.up)).mul(tipBoost);
  };

  const evalSpine = Fn(([s]: [any]) => {
    const branchBias = (splitT: any) => max(s.sub(splitT), 0.0).div(max(s, 0.01));
    const forkOffset = dir1
      .mul(branchBias(forkAttr.x))
      .add(dir2.mul(branchBias(forkAttr.z)).mul(0.8));

    const wriggleVec = f.acrossA
      .mul(sin(s.mul(3.2).sub(wSpeed).add(wSeed)))
      .add(f.acrossB.mul(sin(s.mul(2.6).sub(wSpeed.mul(0.8)).add(wSeed.mul(1.7)))));

    const bend = swayVec
      .mul(s)
      .add(waveAt(s))
      .add(wriggleVec.mul(s).mul(u.wriggle));
    const aim = f.outward
      .add(bend.mul(u.stiff.oneMinus()))
      .add(forkOffset.mul(u.forkSpread));
    return f.rootNow.sub(f.outward.mul(0.01)).add(normalize(aim).mul(s.mul(effLength)));
  });

  // Spec-compliant WebGL2 + WebGPU smoothstep (edge0 < edge1)!
  const rootSpan = max(min(f.length.mul(0.35), 0.14), 0.001);
  const rootFlare = smoothstep(float(0.0), rootSpan, distFromRoot).oneMinus();
  const spinePt: any = evalSpine(tAlong);
  const stepDir: any = normalize((evalSpine(tAlong.add(0.05)) as any).sub(spinePt));
  const tangent: any = normalize(mix(stepDir, f.outward, rootFlare));
  const ringU: any = normalize(f.acrossA.sub(tangent.mul(dot(f.acrossA, tangent))));
  const ringV: any = cross(ringU, tangent);
  const radialDir = ringU.mul(positionGeometry.x).add(ringV.mul(positionGeometry.z));

  const rootBulb = rootFlare.mul(rootFlare).mul(0.35).add(1.0);
  const shaftTaper = mix(float(1.0), u.shaft, smoothstep(0.0, 0.5, tAlong));
  const forkTaper = mix(float(1.0), float(0.86), smoothstep(forkAttr.x, forkAttr.x.add(0.12), tAlong));
  // Spec-compliant knobMask: 1.0 near tip (distFromTip <= knobLen * 0.5), 0.0 below knobLen
  const knobMask = smoothstep(knobLen.mul(0.5), max(knobLen, 0.002), distFromTip).oneMinus();
  const capT = clamp(distFromTip.div(max(knobLen.mul(0.4), 0.001)).oneMinus(), 0.0, 1.0);
  const capRound = sqrt(max(float(1.0).sub(capT.mul(capT)), 0.0001));

  const radius = mix(shaftTaper.mul(forkTaper), float(1.0), knobMask)
    .mul(rootBulb)
    .mul(capRound)
    .mul(f.personality.mul(0.4).add(0.8))
    .mul(mix(float(1.0), u.accentGirth, clamp(tintAttr.x, 0.0, 1.0)))
    .mul(u.thickness)
    .mul(u.radiusCompensation)
    .mul(float(0.18).add(unfurl.mul(0.82)));

  // Smooth organic webbed fork crotches (skip pow() completely on unforked segments!)
  const forkWebbing = (splitT: any, fDir: any, scale: number) => {
    const back = fDir.negate();
    const res = Fn(() => {
      const out = vec2(0.0, 0.0).toVar();
      const sep: any = tAlong.sub(splitT);
      If(u.forkWeb.greaterThan(0.001).and(sep.greaterThan(0.0001)), () => {
        const sepDist = sep.mul(f.length).mul(u.forkSpread).mul(scale);
        const facing = max(dot(radialDir, back), 0.0);
        const webRange = radius.mul(4.0).mul(u.forkWeb).add(1e-5);
        const webFade = smoothstep(webRange.mul(0.25), webRange, sepDist).oneMinus();
        const stretchAmt = max(
          sepDist.mul(1.15).mul(pow(facing, 0.4)).sub(radius.mul(facing)),
          0.0,
        ).mul(webFade);
        out.x.assign(stretchAmt);
        out.y.assign(facing.mul(clamp(stretchAmt.div(radius.add(1e-5)), 0.0, 1.0)).mul(0.85));
      });
      return out;
    })();
    return {
      stretch: back.mul(res.x),
      flatten: back.mul(res.y),
    };
  };

  const web1 = forkWebbing(forkAttr.x, dir1, 1.0);
  const web2 = forkWebbing(forkAttr.z, dir2, 0.8);

  // Opalescent spectral tinting + micro-speckles
  const vDist = distFromRoot.toVarying();
  const vAlong = tAlong.toVarying();
  const vKnob = knobMask.toVarying();

  const tone = computePigmentTone(
    u,
    f.root.xyz,
    attribute('budCentre', 'vec3'),
    vAlong,
    f.personality,
  ).mul(computeMicroSpeckles(u, vDist, u.thickness, f.personality));

  let opalShift: any = vec3(1.0);
  let backdropColor: any = null;
  if (enableBackdropTransmission) {
    // True mipmapped viewport capture so cloudiness LODs produce silky frosted glass!
    const vp: any = viewportMipTexture(screenUV);
    const bgSample = (lodLevel: any) => vp.level(lodLevel).rgb;
    const bgLuma = smoothstep(0.03, 0.4, luminance(bgSample(float(5.0))));
    opalShift = mix(
      vec3(1.0),
      mix(vec3(0.74, 0.9, 1.14), vec3(1.1, 0.95, 0.74), bgLuma),
      u.opal,
    );
    backdropColor = bgSample(u.cloudiness);
  } else {
    opalShift = mix(vec3(1.0), vec3(0.92, 0.96, 1.06), u.opal.mul(0.5));
  }

  const finalAlbedo = baseAlbedoFromTint(u, tintAttr.xy).mul(tone).mul(opalShift);

  // Transverse organic ring cuts along shaft (skipped in fragment shader when cuts/cutDepth === 0)
  const cutResult = Fn(() => {
    const out = vec2(0.0, 0.0).toVar();
    If(u.cuts.greaterThan(0.001).and(u.cutDepth.greaterThan(0.001)), () => {
      const evalCut = (seedK: number, chanceScale: number) => {
        const r0 = fract(f.personality.mul(seedK));
        const r1 = fract(f.personality.mul(seedK * 3.7 + 1.3));
        const across = vDist
          .sub(f.length.mul(mix(float(0.18), float(0.72), r1)))
          .div(u.thickness.mul(0.1));
        const inCut = exp(across.mul(across).negate())
          .mul(u.cutDepth)
          .mul(select(r0.lessThan(u.cuts.mul(chanceScale)), float(1.0), float(0.0)));
        return { across, inCut };
      };
      const cutA = evalCut(13.7, 1.0);
      const cutB = evalCut(29.3, 0.5);
      out.x.assign(cutA.across.mul(cutA.inCut).add(cutB.across.mul(cutB.inCut)).mul(-1.6));
      out.y.assign(clamp(cutA.inCut.add(cutB.inCut), 0.0, 1.0));
    });
    return out;
  })();
  const cutSlope = cutResult.x;
  const cutShadow = cutResult.y;
  const bedAO = mix(u.shadeFloor, float(1.0), smoothstep(0.0, u.bedShade, vDist));

  const mat = buildBioOpticalMaterial(
    u,
    finalAlbedo,
    tintAttr.x,
    bedAO.mul(cutShadow.mul(0.65).oneMinus()),
    mix(float(0.6), float(1.3), vAlong),
    vKnob,
    tone,
  );

  mat.positionNode = spinePt.add(radialDir.mul(radius)).add(web1.stretch).add(web2.stretch);
  const baseNormMix: any = mix(
    mix(radialDir.sub(web1.flatten).sub(web2.flatten), f.outward, rootFlare.mul(0.85)) as any,
    tangent,
    capT.mul(capT),
  );
  const shapedNorm: any = (normalize(baseNormMix) as any)
    .toVarying()
    .add(tangent.toVarying().mul(cutSlope));
  const finalNorm: any = normalize(shapedNorm);
  mat.normalNode = transformNormalToView(finalNorm);
  mat.clearcoatNormalNode = transformNormalToView(finalNorm);

  if (enableBackdropTransmission && backdropColor) {
    mat.backdropNode = backdropColor.mul(mix(vec3(1.0), finalAlbedo, 0.5));
    // Centered at 1.0x around macroTranslucency = 0.80 for exact Theo parity
    const transMul = mix(float(0.2), float(1.2), u.macroTranslucency);
    mat.backdropAlphaNode = clamp(
      u.seeThrough.mul(transMul).mul(vKnob.mul(u.knobMilk).oneMinus()),
      0.0,
      1.0,
    );
    mat.transparent = true;
  }

  return mat;
}

// ---------------------------------------------------------------------------
// 4. Phyllotactic Porcelain Scales / Petals Material (Florian Plate 12)
// ---------------------------------------------------------------------------
export function createScaleMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const f = createInstanceFrame(u);
  const tintAttr = attribute('tint', 'vec3');
  const uCoord = positionGeometry.x; // [-0.5, 0.5] across petal width
  const vCoord = positionGeometry.y; // [0, 1] root to tip

  const tone = computePigmentTone(
    u,
    f.root.xyz,
    attribute('budCentre', 'vec3'),
    vCoord,
    f.personality,
  );

  const scaleLen = f.length.mul(u.scaleSize).mul(unfurlFactor(u, f.personality));

  // Apis dorsata honeybee shimmering wave: a crisp localized travelling ripple sweeps across the scales,
  // snapping each scale cleanly upward as the wave front passes then settling smoothly back flush!
  const waveCoord = f.rootStill.y.mul(0.55).add(f.rootStill.x.mul(0.32)).add(f.rootStill.z.mul(0.18));
  const waveCycle = fract(u.time.mul(u.waveSpeed.mul(1.85).add(0.28)).sub(waveCoord.mul(0.52)));
  const waveDelta = waveCycle.sub(0.45);
  const beeShimmer = exp(waveDelta.mul(waveDelta).mul(-72.0)).mul(0.68);
  const afterRipple = sin(waveDelta.mul(22.0)).mul(exp(waveDelta.mul(waveDelta).mul(-24.0))).mul(0.08);
  const liftWave = beeShimmer.add(afterRipple).mul(mix(float(0.35), float(1.35), u.macroMotionEnergy));

  // Sculpted fluted nacreous pangolin petal profile lifting proudly above the velvety moss under-coat!
  const widthProfile = pow(sin(clamp(vCoord, 0.0, 1.0).mul(Math.PI * 0.94)), 0.72).mul(0.76);
  const curl = pow(vCoord, 1.35).mul(u.scaleCurl.add(liftWave)).mul(scaleLen);

  // Coherent downward shingling tangent projected onto the local surface plane
  const flowRef = select(abs(f.outward.y).lessThan(0.92), vec3(0.0, -1.0, 0.0), vec3(1.0, 0.0, 0.0));
  const rawDown: any = flowRef.sub(f.outward.mul(dot(flowRef, f.outward)));
  const downDir: any = normalize(rawDown);
  const shingleDir: any = normalize(downDir.mul(0.84).add(f.outward.mul(0.54)));
  const sideDir: any = normalize(cross(f.outward, shingleDir));
  const liftDir: any = normalize(cross(shingleDir, sideDir));

  // Sculpted central keel ridge + delicate organic fluting tapering cleanly to smooth outer edge!
  const edgeSmooth = sin(clamp(vCoord, 0.0, 1.0).mul(Math.PI));
  const dome = float(0.25).sub(uCoord.mul(uCoord)).mul(0.46).mul(scaleLen);
  const keel = exp(uCoord.mul(uCoord).mul(-16.0)).mul(0.085).mul(scaleLen).mul(edgeSmooth);
  const flute = cos(uCoord.mul(Math.PI * 5.0)).mul(0.015).mul(scaleLen).mul(edgeSmooth);
  const pos = f.rootNow
    .add(f.outward.mul(0.03))
    .add(shingleDir.mul(vCoord.mul(scaleLen)))
    .add(sideDir.mul(uCoord.mul(widthProfile).mul(scaleLen).mul(2.0)))
    .add(liftDir.mul(curl.add(dome).add(keel).add(flute)));

  const fluteSlope = sin(uCoord.mul(Math.PI * 5.0)).mul(0.18).mul(edgeSmooth);
  const surfNorm = normalize(
    liftDir
      .add(sideDir.mul(uCoord.mul(0.78).add(fluteSlope)))
      .sub(shingleDir.mul(vCoord.mul(u.scaleCurl).mul(0.55))),
  );

  const vVary = vCoord.toVarying();
  const uVary = uCoord.toVarying();
  const scaleAO = mix(u.shadeFloor.mul(0.85), float(1.0), smoothstep(0.0, 0.58, vVary));
  const rimWarm = smoothstep(0.68, 1.0, vVary).mul(0.32);
  const keelHighlight = exp(uVary.mul(uVary).mul(-14.0)).mul(0.08).add(1.0);
  const albedo = mix(u.bodyColor, u.secondaryAccentColor, rimWarm).mul(tintAttr.y).mul(tone).mul(keelHighlight);

  const mat = buildBioOpticalMaterial(
    u,
    albedo,
    float(0.0),
    scaleAO,
    mix(float(0.28), float(0.95), vVary),
    smoothstep(0.75, 1.0, vVary).mul(0.25),
    tone,
    { sheenBoost: float(0.42), iridescence: u.iridescence.mul(vVary.mul(0.85).add(0.15)) },
  );
  mat.side = THREE.DoubleSide;
  mat.positionNode = pos;
  const vN = surfNorm.toVarying();
  mat.normalNode = transformNormalToView(vN);
  mat.clearcoatNormalNode = transformNormalToView(vN);
  return mat;
}

// ---------------------------------------------------------------------------
// 5. Dual-Mode Ocelli: Matte Porcelain Pearls (Plate 05) OR Concave Oil-Slick Cups (Plate 10)
// ---------------------------------------------------------------------------
export function createOcelliMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const f = createInstanceFrame(u);
  const tintAttr = attribute('tint', 'vec3');
  const radius = f.length.mul(u.ocelliSize).mul(unfurlFactor(u, f.personality));

  // Morph smoothly between smooth spherical pearl (ocelliRimGlow <= 0.4)
  // and concave iridescent oil-slick sucker cup (ocelliRimGlow >= 0.7)
  const isCup = smoothstep(0.35, 0.75, u.ocelliRimGlow);

  const theta = positionGeometry.y.mul(Math.PI);
  const c = cos(theta).negate(); // -1 at base, +1 at apex
  const s = sin(theta);
  const ring = f.acrossA.mul(positionGeometry.x).add(f.acrossB.mul(positionGeometry.z));

  // Spherical porcelain pearl sitting proudly in velvet crevices above the bead bed
  const pearlNorm = normalize(ring.mul(s).add(f.outward.mul(c)));
  const pearlCenter = f.rootNow.add(f.outward.mul(radius.mul(0.72).add(0.015)));
  const pearlPos = pearlCenter.add(pearlNorm.mul(radius));

  // Sculpted plush button-rimmed abalone-obsidian ocelli (Florian Plate 10):
  // Wide seated base tucked snugly into basalt beads -> plump rolled torus lip -> smooth shallow concave dimple!
  const cupT = positionGeometry.y; // 0=wide seated base, 0.45=plump rolled torus lip, 1.0=smooth concave center
  const outerU = clamp(cupT.div(0.46), 0.0, 1.0); // [0..1] along outer plush wall up to lip
  const bowlU = clamp(cupT.sub(0.46).div(0.54), 0.0, 1.0); // [0..1] from rolled lip into center pit
  const lipBand = smoothstep(0.28, 0.48, cupT).mul(smoothstep(0.54, 0.76, cupT).oneMinus());

  // Start WIDE (0.76*r) tucked directly into the bead bed -> swell to 1.05*r at rolled rim -> smoothly close to 0 at pit center
  const outerRad = mix(float(0.76), float(1.06), sin(outerU.mul(Math.PI * 0.5)));
  const bowlRad = float(1.06).mul(cos(bowlU.mul(Math.PI * 0.5)));
  const cupRadial = mix(outerRad, bowlRad, smoothstep(0.44, 0.50, cupT));

  const cupBaseLift = float(0.014);
  // Thick fleshy cushion height rising smoothly from base -> rounded lip -> shallow smooth concave saucer dimple (zero funnel!)
  const rimH = sin(outerU.mul(Math.PI * 0.5)).mul(0.42);
  const bowlH = float(0.22).add(float(0.20).mul(cos(bowlU.mul(Math.PI * 0.5)).pow(1.4)));
  const cupHeight = mix(rimH, bowlH, smoothstep(0.44, 0.52, cupT)).add(lipBand.mul(0.06));
  const cupPos = f.rootNow
    .add(f.outward.mul(cupBaseLift))
    .add(ring.mul(cupRadial.mul(radius)))
    .add(f.outward.mul(cupHeight.mul(radius)));
  // Smooth C1-continuous normals: plump rounded outer torus wall -> upward rolled lip -> soft concave dish -> +outward at center pole!
  const outerNorm = normalize(ring.mul(cos(outerU.mul(Math.PI * 0.48))).add(f.outward.mul(sin(outerU.mul(Math.PI * 0.48)))));
  const pitTilt = sin(bowlU.mul(Math.PI)).mul(0.42); // Strictly 0 at lip and strictly 0 at center pole!
  const pitNorm = normalize(f.outward.sub(ring.mul(pitTilt)));
  const cupNorm = normalize(mix(outerNorm, pitNorm, smoothstep(0.42, 0.56, cupT)));

  const finalPos = mix(pearlPos, cupPos, isCup);
  const finalNorm = normalize(mix(pearlNorm, cupNorm, isCup));

  const cupVary = positionGeometry.y.toVarying();
  const lipHighlight = smoothstep(0.24, 0.50, cupVary).mul(smoothstep(0.58, 0.86, cupVary).oneMinus());
  const pitDepth = smoothstep(0.60, 0.98, cupVary);

  // Organic nacre variation on crevice pearls (warm ivory / cool silver-pearl / subtle glacier-pearl)
  const pearlHue = fract(f.personality.mul(37.13));
  const nacreTint = mix(
    vec3(1.02, 0.98, 0.93),
    mix(vec3(0.86, 0.92, 1.04), vec3(0.93, 0.99, 0.96), smoothstep(0.5, 1.0, pearlHue)),
    smoothstep(0.15, 0.85, pearlHue),
  );
  const pearlAlbedo = u.accentColor.mul(nacreTint).mul(tintAttr.y);

  // Deep volcanic abalone-obsidian saucers: rich dark basalt-indigo with velvety pitch-dark pit
  const cupRimTint = mix(u.accentColor, u.secondaryAccentColor, float(0.22));
  const cupAlbedo = mix(
    mix(u.accentColor.mul(0.55), cupRimTint.mul(0.72), lipHighlight),
    u.rootTone.mul(0.32),
    pitDepth.mul(0.92),
  ).mul(tintAttr.y);
  const albedo = mix(pearlAlbedo, cupAlbedo, isCup);

  const cVary = c.toVarying();
  const ocelliAO = mix(
    mix(float(0.18), float(1.0), smoothstep(-0.25, 0.55, cVary)),
    mix(float(0.28), float(1.0), smoothstep(0.0, 0.44, cupVary)).mul(
      mix(float(1.0), float(0.14), smoothstep(0.62, 0.98, cupVary)),
    ),
    isCup,
  );

  const mat = buildBioOpticalMaterial(
    u,
    albedo,
    float(1.0),
    ocelliAO,
    mix(float(0.32), float(0.45), isCup),
    isCup.mul(lipHighlight),
    vec3(1.0),
    {
      roughness: mix(u.accentRoughness, mix(float(0.12), float(0.32), pitDepth), isCup),
      clearcoat: mix(u.accentClearcoat, float(0.92), isCup),
      clearcoatRoughness: mix(u.accentClearcoatRoughness, float(0.09), isCup),
      iridescence: mix(float(0.12), float(1.0), isCup),
      sheenBoost: mix(float(0.35), float(0.0), isCup),
      matteShell: true,
    },
  );
  // Per-ocellus thin-film thickness variation gives authentic abalone emerald / violet / copper rainbow diversity!
  const cupFilmThickness = u.iridescenceThickness.mul(
    mix(float(0.68), float(1.42), fract(f.personality.mul(53.7))),
  );
  mat.iridescenceThicknessNode = mix(u.iridescenceThickness, cupFilmThickness, isCup);
  // Controlled metallic abalone sheen (never clips white!)
  mat.metalnessNode = isCup.mul(mix(float(0.68), float(0.18), pitDepth));

  mat.positionNode = finalPos;
  const vN = finalNorm.toVarying();
  mat.normalNode = transformNormalToView(vN);
  mat.clearcoatNormalNode = transformNormalToView(vN);
  return mat;
}

// ---------------------------------------------------------------------------
// 6. Organic Scalloped Hyperbolic Petal-Frills Material (zero sharp corners!)
// ---------------------------------------------------------------------------
export function createFrillMaterial(u: HydraUniforms): MeshSSSNodeMaterial {
  const f = createInstanceFrame(u);
  const tintAttr = attribute('tint', 'vec3');
  const uCoord = positionGeometry.x; // [-0.5, 0.5]
  const vCoord = positionGeometry.y; // [0, 1]

  const h = f.length.mul(u.frillHeight).mul(0.48);
  const uAngle = uCoord.mul(Math.PI);
  const fanWidth = sin(clamp(vCoord, 0.0, 1.0).mul(Math.PI * 0.86)).mul(0.85).add(0.15);
  const radialEnv = cos(uAngle).max(0.0).pow(0.45);
  const rOut = vCoord.mul(radialEnv).mul(h);

  const wavePhase = uCoord
    .mul(10.0)
    .add(u.time.mul(u.waveSpeed.mul(3.5)))
    .add(f.personality.mul(12.56));
  const pleat = sin(wavePhase).mul(pow(vCoord, 1.6)).mul(h.mul(0.32)).mul(u.frillWave);

  const pos = f.rootNow
    .add(f.outward.mul(rOut))
    .add(f.acrossA.mul(uCoord.mul(fanWidth).mul(h.mul(1.35))))
    .add(f.acrossB.mul(pleat));

  const surfNorm: any = normalize(
    f.acrossB.add(f.acrossA.mul(cos(wavePhase).mul(pow(vCoord, 1.3)).mul(0.45))),
  );

  const vVary = vCoord.toVarying();
  const tone = computePigmentTone(
    u,
    f.root.xyz,
    attribute('budCentre', 'vec3'),
    vVary,
    f.personality,
  );
  const albedo = mix(u.accentColor, u.secondaryAccentColor, vVary.mul(0.65)).mul(tone);

  const mat = buildBioOpticalMaterial(
    u,
    albedo,
    tintAttr.x,
    mix(u.shadeFloor, float(1.0), smoothstep(0.0, 0.55, vVary)),
    mix(float(0.6), float(1.25), vVary),
    float(0.2),
    tone,
    { iridescence: clamp(u.iridescence.add(0.28), 0.0, 1.0) },
  );
  mat.side = THREE.DoubleSide;
  mat.positionNode = pos;
  const vN = surfNorm.toVarying();
  mat.normalNode = transformNormalToView(vN);
  mat.clearcoatNormalNode = transformNormalToView(vN);
  return mat;
}
