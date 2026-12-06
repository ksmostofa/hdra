import type { CreatureGenome } from '@hydra/genome';
import * as THREE from 'three';
import { uniform } from 'three/tsl';

const _tmpColor = new THREE.Color();

function colorToVec3(hex: string, target = new THREE.Vector3()): THREE.Vector3 {
  _tmpColor.set(hex);
  return target.set(_tmpColor.r, _tmpColor.g, _tmpColor.b);
}

// Calibrated neutral cycloramas used when a preset is viewed outside its "home" studio.
const NEUTRAL_LIGHT_BACKDROP = { center: '#dfe3e8', edge: '#bcc3cc' } as const;
const NEUTRAL_DARK_BACKDROP = { center: '#1b1f23', edge: '#08090b' } as const;

function hexLuminance(hex: string): number {
  _tmpColor.set(hex);
  return 0.2126 * _tmpColor.r + 0.7152 * _tmpColor.g + 0.0722 * _tmpColor.b;
}

/**
 * Light <-> Dark is a physical backdrop swap: a preset keeps its own art-directed backdrop
 * in its home studio and falls back to a calibrated neutral cyclorama in the other one.
 */
export function resolveBackdrop(genome: CreatureGenome): { center: string; edge: string } {
  const wantsLight = genome.lightingMode === 'light_studio';
  const presetIsLight = hexLuminance(genome.tone.backdropCenter) > 0.35;
  if (wantsLight === presetIsLight) {
    return { center: genome.tone.backdropCenter, edge: genome.tone.backdropEdge };
  }
  return wantsLight ? NEUTRAL_LIGHT_BACKDROP : NEUTRAL_DARK_BACKDROP;
}

const _floatU = () => uniform(0);
const _vec3U = () => uniform(new THREE.Vector3());
const _mat4U = () => uniform(new THREE.Matrix4());

export type FloatUniform = ReturnType<typeof _floatU>;
export type Vec3Uniform = ReturnType<typeof _vec3U>;
export type Mat4Uniform = ReturnType<typeof _mat4U>;

export interface HydraUniforms {
  // Simulation & kinematics
  time: FloatUniform;
  bodyMatrix: Mat4Uniform;
  wakeMatrix: Mat4Uniform;
  isLightStudio: FloatUniform;
  radiusCompensation: FloatUniform;
  archetypeIndex: FloatUniform;
  morphProgress: FloatUniform;
  gtaoStrength: FloatUniform;

  // Interactive pointer fluid impulse
  impulsePos: Vec3Uniform;
  impulseDir: Vec3Uniform;
  impulseStrength: FloatUniform;

  // Macro multipliers
  macroTranslucency: FloatUniform;
  macroWetness: FloatUniform;
  macroIridescence: FloatUniform;
  macroMotionEnergy: FloatUniform;

  // Appendage shape uniforms (zero rebuild)
  thickness: FloatUniform;
  shaft: FloatUniform;
  stiff: FloatUniform;
  knobLength: FloatUniform;
  accentGirth: FloatUniform;
  forkSpread: FloatUniform;
  forkWeb: FloatUniform;
  cuts: FloatUniform;
  cutDepth: FloatUniform;
  beadSize: FloatUniform;
  hairLength: FloatUniform;
  hairGirth: FloatUniform;
  frillHeight: FloatUniform;
  frillWave: FloatUniform;
  scaleSize: FloatUniform;
  scaleCurl: FloatUniform;
  ocelliSize: FloatUniform;
  ocelliRimGlow: FloatUniform;

  // Surface finish
  roughness: FloatUniform;
  clearcoat: FloatUniform;
  clearcoatRoughness: FloatUniform;
  knobGloss: FloatUniform;
  accentRoughness: FloatUniform;
  accentClearcoat: FloatUniform;
  accentClearcoatRoughness: FloatUniform;
  accentKnobGloss: FloatUniform;
  beadRoughness: FloatUniform;
  beadClearcoat: FloatUniform;
  beadClearcoatRoughness: FloatUniform;
  dirt: FloatUniform;
  dirtSize: FloatUniform;
  porcelainSheen: FloatUniform;

  // Bio-Optics
  sssAmbient: FloatUniform;
  sssAttenuation: FloatUniform;
  sssScale: FloatUniform;
  sssPower: FloatUniform;
  sssDistortion: FloatUniform;
  seeThrough: FloatUniform;
  cloudiness: FloatUniform;
  knobMilk: FloatUniform;
  absorptionDepth: FloatUniform;
  opal: FloatUniform;
  iridescence: FloatUniform;
  iridescenceIOR: FloatUniform;
  iridescenceThickness: FloatUniform;
  edgeGlow: FloatUniform;
  edgePower: FloatUniform;
  innerGlow: FloatUniform;
  jellyWhite: FloatUniform;
  accentEdgeGlow: FloatUniform;
  accentEdgePower: FloatUniform;
  accentInnerGlow: FloatUniform;
  accentJellyWhite: FloatUniform;
  shadeFloor: FloatUniform;
  bedShade: FloatUniform;
  tuftShade: FloatUniform;

  // Tone & colors
  bodyColor: Vec3Uniform;
  accentColor: Vec3Uniform;
  secondaryAccentColor: Vec3Uniform;
  rootTone: Vec3Uniform;
  warmTone: Vec3Uniform;
  coolTone: Vec3Uniform;
  dirtTone: Vec3Uniform;
  backdropCenter: Vec3Uniform;
  backdropEdge: Vec3Uniform;
  toneRoot: FloatUniform;
  tonePatches: FloatUniform;
  tonePatchSize: FloatUniform;
  toneBuds: FloatUniform;
  toneOwn: FloatUniform;

  // Lighting
  topLight: FloatUniform;
  backLight: FloatUniform;
  fillLight: FloatUniform;
  reflections: FloatUniform;
  accentTopLight: FloatUniform;
  accentBackLight: FloatUniform;
  accentReflections: FloatUniform;
  backdropGradient: FloatUniform;

  // Motion
  turn: FloatUniform;
  sway: FloatUniform;
  bodyFlap: FloatUniform;
  wriggle: FloatUniform;
  wave: FloatUniform;
  waveSpeed: FloatUniform;
  wavePunch: FloatUniform;
  waveTips: FloatUniform;
  waveAccent: FloatUniform;
  waveFronts: FloatUniform;
  waveFade: FloatUniform;
  waveFrom: FloatUniform;
  waveTilt: FloatUniform;
  waveHeading: Vec3Uniform;
  waveRise: Vec3Uniform;
  waveHinge: Vec3Uniform;
  budWave: FloatUniform;
  budAxis: FloatUniform;
  beadWave: FloatUniform;
  ribbonSwim: FloatUniform;

  // Lens & Grade
  focus: FloatUniform;
  focusDistance: FloatUniform;
  focusDepth: FloatUniform;
  blur: FloatUniform;
  bloomStrength: FloatUniform;
  bloomSpread: FloatUniform;
  bloomThreshold: FloatUniform;
  exposure: FloatUniform;
  contrast: FloatUniform;
  saturation: FloatUniform;
  warmth: FloatUniform;
  tint: FloatUniform;
  shadowsColor: Vec3Uniform;
  highlightsColor: Vec3Uniform;
  grain: FloatUniform;
  vignette: FloatUniform;
}

const ARCHETYPE_INDEX: Record<CreatureGenome['archetype'], number> = {
  budding_colony: 0,
  nudibranch_ribbon: 1,
  branching_coral: 2,
  segmented_colony: 3,
  velvet_saddle_disc: 4,
  coral_velvet_cup: 5,
};

function targetGtaoStrength(genome: CreatureGenome): number {
  if (genome.archetype === 'velvet_saddle_disc' || genome.archetype === 'coral_velvet_cup') {
    return 0.78;
  }
  // Keep Theo's Abyssal Translucent Organism 100% pure (zero extra screen darkening);
  // give Light Studio / matte specimens subtle physical crevice occlusion!
  if (genome.presetId === 'abyssal-organism') return 0.0;
  return genome.lightingMode === 'light_studio' ? 0.45 : 0.25;
}

export function createHydraUniforms(
  genome: CreatureGenome,
  radiusCompensation = 1,
): HydraUniforms {
  const u: HydraUniforms = {
    time: uniform(0),
    bodyMatrix: uniform(new THREE.Matrix4()),
    wakeMatrix: uniform(new THREE.Matrix4()),
    isLightStudio: uniform(genome.lightingMode === 'light_studio' ? 1 : 0),
    radiusCompensation: uniform(radiusCompensation),
    archetypeIndex: uniform(ARCHETYPE_INDEX[genome.archetype]),
    morphProgress: uniform(1.0),
    gtaoStrength: uniform(targetGtaoStrength(genome)),

    impulsePos: uniform(new THREE.Vector3(0, 0, 0)),
    impulseDir: uniform(new THREE.Vector3(0, 0, 0)),
    impulseStrength: uniform(0),

    macroTranslucency: uniform(genome.macro.translucency),
    macroWetness: uniform(genome.macro.wetness),
    macroIridescence: uniform(genome.macro.iridescence),
    macroMotionEnergy: uniform(genome.macro.motionEnergy),

    thickness: uniform(genome.appendages.thickness),
    shaft: uniform(genome.appendages.shaft),
    stiff: uniform(genome.appendages.stiff),
    knobLength: uniform(genome.appendages.knobLength),
    accentGirth: uniform(genome.appendages.accentGirth),
    forkSpread: uniform(genome.appendages.forkSpread),
    forkWeb: uniform(genome.appendages.forkWeb),
    cuts: uniform(genome.appendages.cuts),
    cutDepth: uniform(genome.appendages.cutDepth),
    beadSize: uniform(genome.appendages.beadSize),
    hairLength: uniform(genome.appendages.hairLength),
    hairGirth: uniform(genome.appendages.hairGirth),
    frillHeight: uniform(genome.appendages.frillHeight),
    frillWave: uniform(genome.appendages.frillWave),
    scaleSize: uniform(genome.appendages.scaleSize),
    scaleCurl: uniform(genome.appendages.scaleCurl),
    ocelliSize: uniform(genome.appendages.ocelliSize),
    ocelliRimGlow: uniform(genome.appendages.ocelliRimGlow),

    roughness: uniform(genome.surface.roughness),
    clearcoat: uniform(genome.surface.clearcoat),
    clearcoatRoughness: uniform(genome.surface.clearcoatRoughness),
    knobGloss: uniform(genome.surface.knobGloss),
    accentRoughness: uniform(genome.surface.accentRoughness),
    accentClearcoat: uniform(genome.surface.accentClearcoat),
    accentClearcoatRoughness: uniform(genome.surface.accentClearcoatRoughness),
    accentKnobGloss: uniform(genome.surface.accentKnobGloss),
    beadRoughness: uniform(genome.surface.beadRoughness),
    beadClearcoat: uniform(genome.surface.beadClearcoat),
    beadClearcoatRoughness: uniform(genome.surface.beadClearcoatRoughness),
    dirt: uniform(genome.surface.dirt),
    dirtSize: uniform(genome.surface.dirtSize),
    porcelainSheen: uniform(genome.surface.porcelainSheen),

    sssAmbient: uniform(genome.optics.sssAmbient),
    sssAttenuation: uniform(genome.optics.sssAttenuation),
    sssScale: uniform(genome.optics.sssScale),
    sssPower: uniform(genome.optics.sssPower),
    sssDistortion: uniform(genome.optics.sssDistortion),
    seeThrough: uniform(genome.optics.seeThrough),
    cloudiness: uniform(genome.optics.cloudiness),
    knobMilk: uniform(genome.optics.knobMilk),
    absorptionDepth: uniform(genome.optics.absorptionDepth),
    opal: uniform(genome.optics.opal),
    iridescence: uniform(genome.optics.iridescence),
    iridescenceIOR: uniform(genome.optics.iridescenceIOR),
    iridescenceThickness: uniform(genome.optics.iridescenceThickness),
    edgeGlow: uniform(genome.optics.edgeGlow),
    edgePower: uniform(genome.optics.edgePower),
    innerGlow: uniform(genome.optics.innerGlow),
    jellyWhite: uniform(genome.optics.jellyWhite),
    accentEdgeGlow: uniform(genome.optics.accentEdgeGlow),
    accentEdgePower: uniform(genome.optics.accentEdgePower),
    accentInnerGlow: uniform(genome.optics.accentInnerGlow),
    accentJellyWhite: uniform(genome.optics.accentJellyWhite),
    shadeFloor: uniform(genome.optics.shadeFloor),
    bedShade: uniform(genome.optics.bedShade),
    tuftShade: uniform(genome.optics.tuftShade),

    bodyColor: uniform(colorToVec3(genome.tone.bodyColor)),
    accentColor: uniform(colorToVec3(genome.tone.accentColor)),
    secondaryAccentColor: uniform(colorToVec3(genome.tone.secondaryAccentColor)),
    rootTone: uniform(colorToVec3(genome.tone.rootTone)),
    warmTone: uniform(colorToVec3(genome.tone.warmTone)),
    coolTone: uniform(colorToVec3(genome.tone.coolTone)),
    dirtTone: uniform(colorToVec3(genome.tone.dirtTone)),
    backdropCenter: uniform(colorToVec3(resolveBackdrop(genome).center)),
    backdropEdge: uniform(colorToVec3(resolveBackdrop(genome).edge)),
    toneRoot: uniform(genome.tone.toneRoot),
    tonePatches: uniform(genome.tone.tonePatches),
    tonePatchSize: uniform(genome.tone.tonePatchSize),
    toneBuds: uniform(genome.tone.toneBuds),
    toneOwn: uniform(genome.tone.toneOwn),

    topLight: uniform(genome.lighting.topLight),
    backLight: uniform(genome.lighting.backLight),
    fillLight: uniform(genome.lighting.fillLight),
    reflections: uniform(genome.lighting.reflections),
    accentTopLight: uniform(genome.lighting.accentTopLight),
    accentBackLight: uniform(genome.lighting.accentBackLight),
    accentReflections: uniform(genome.lighting.accentReflections),
    backdropGradient: uniform(genome.lighting.backdropGradient),

    turn: uniform(genome.motion.turn),
    sway: uniform(genome.motion.sway),
    bodyFlap: uniform(genome.motion.flap ?? 0.5),
    wriggle: uniform(genome.motion.wriggle),
    wave: uniform(genome.motion.wave),
    waveSpeed: uniform(genome.motion.waveSpeed),
    wavePunch: uniform(genome.motion.wavePunch),
    waveTips: uniform(genome.motion.waveTips),
    waveAccent: uniform(genome.motion.waveAccent),
    waveFronts: uniform(genome.motion.waveFronts),
    waveFade: uniform(genome.motion.waveFade),
    waveFrom: uniform(genome.motion.waveFrom),
    waveTilt: uniform(genome.motion.waveTilt),
    waveHeading: uniform(new THREE.Vector3(1, 0, 0)),
    waveRise: uniform(new THREE.Vector3(0, 1, 0)),
    waveHinge: uniform(new THREE.Vector3(0, 0, -1)),
    budWave: uniform(genome.motion.budWave),
    budAxis: uniform(genome.motion.budAxis),
    beadWave: uniform(genome.motion.beadWave),
    ribbonSwim: uniform(genome.motion.ribbonSwim),

    focus: uniform(genome.lens.focus),
    focusDistance: uniform(4.5),
    focusDepth: uniform(genome.lens.focusDepth),
    blur: uniform(genome.lens.blur),
    bloomStrength: uniform(genome.lens.bloomStrength),
    bloomSpread: uniform(genome.lens.bloomSpread),
    bloomThreshold: uniform(genome.lens.bloomThreshold),
    exposure: uniform(genome.grade.exposure),
    contrast: uniform(genome.grade.contrast),
    saturation: uniform(genome.grade.saturation),
    warmth: uniform(genome.grade.warmth),
    tint: uniform(genome.grade.tint),
    shadowsColor: uniform(colorToVec3(genome.grade.shadowsColor)),
    highlightsColor: uniform(colorToVec3(genome.grade.highlightsColor)),
    grain: uniform(genome.grade.grain),
    vignette: uniform(genome.grade.vignette),
  };

  syncUniformsFromGenome(u, genome);
  return u;
}

export function syncUniformsFromGenome(u: HydraUniforms, genome: CreatureGenome): void {
  u.isLightStudio.value = genome.lightingMode === 'light_studio' ? 1 : 0;
  u.archetypeIndex.value = ARCHETYPE_INDEX[genome.archetype];
  u.gtaoStrength.value = targetGtaoStrength(genome);

  u.macroTranslucency.value = genome.macro.translucency;
  u.macroWetness.value = genome.macro.wetness;
  u.macroIridescence.value = genome.macro.iridescence;
  u.macroMotionEnergy.value = genome.macro.motionEnergy;

  u.thickness.value = genome.appendages.thickness;
  u.shaft.value = genome.appendages.shaft;
  u.stiff.value = genome.appendages.stiff;
  u.knobLength.value = genome.appendages.knobLength;
  u.accentGirth.value = genome.appendages.accentGirth;
  u.forkSpread.value = genome.appendages.forkSpread;
  u.forkWeb.value = genome.appendages.forkWeb;
  u.cuts.value = genome.appendages.cuts;
  u.cutDepth.value = genome.appendages.cutDepth;
  u.beadSize.value = genome.appendages.beadSize;
  u.hairLength.value = genome.appendages.hairLength;
  u.hairGirth.value = genome.appendages.hairGirth;
  u.frillHeight.value = genome.appendages.frillHeight;
  u.frillWave.value = genome.appendages.frillWave;
  u.scaleSize.value = genome.appendages.scaleSize;
  u.scaleCurl.value = genome.appendages.scaleCurl;
  u.ocelliSize.value = genome.appendages.ocelliSize;
  u.ocelliRimGlow.value = genome.appendages.ocelliRimGlow;

  u.roughness.value = genome.surface.roughness;
  u.clearcoat.value = genome.surface.clearcoat;
  u.clearcoatRoughness.value = genome.surface.clearcoatRoughness;
  u.knobGloss.value = genome.surface.knobGloss;
  u.accentRoughness.value = genome.surface.accentRoughness;
  u.accentClearcoat.value = genome.surface.accentClearcoat;
  u.accentClearcoatRoughness.value = genome.surface.accentClearcoatRoughness;
  u.accentKnobGloss.value = genome.surface.accentKnobGloss;
  u.beadRoughness.value = genome.surface.beadRoughness;
  u.beadClearcoat.value = genome.surface.beadClearcoat;
  u.beadClearcoatRoughness.value = genome.surface.beadClearcoatRoughness;
  u.dirt.value = genome.surface.dirt;
  u.dirtSize.value = genome.surface.dirtSize;
  u.porcelainSheen.value = genome.surface.porcelainSheen;

  u.sssAmbient.value = genome.optics.sssAmbient;
  u.sssAttenuation.value = genome.optics.sssAttenuation;
  u.sssScale.value = genome.optics.sssScale;
  u.sssPower.value = genome.optics.sssPower;
  u.sssDistortion.value = genome.optics.sssDistortion;
  u.seeThrough.value = genome.optics.seeThrough;
  u.cloudiness.value = genome.optics.cloudiness;
  u.knobMilk.value = genome.optics.knobMilk;
  u.absorptionDepth.value = genome.optics.absorptionDepth;
  u.opal.value = genome.optics.opal;
  u.iridescence.value = genome.optics.iridescence;
  u.iridescenceIOR.value = genome.optics.iridescenceIOR;
  u.iridescenceThickness.value = genome.optics.iridescenceThickness;
  u.edgeGlow.value = genome.optics.edgeGlow;
  u.edgePower.value = genome.optics.edgePower;
  u.innerGlow.value = genome.optics.innerGlow;
  u.jellyWhite.value = genome.optics.jellyWhite;
  u.accentEdgeGlow.value = genome.optics.accentEdgeGlow;
  u.accentEdgePower.value = genome.optics.accentEdgePower;
  u.accentInnerGlow.value = genome.optics.accentInnerGlow;
  u.accentJellyWhite.value = genome.optics.accentJellyWhite;
  u.shadeFloor.value = genome.optics.shadeFloor;
  u.bedShade.value = genome.optics.bedShade;
  u.tuftShade.value = genome.optics.tuftShade;

  colorToVec3(genome.tone.bodyColor, u.bodyColor.value);
  colorToVec3(genome.tone.accentColor, u.accentColor.value);
  colorToVec3(genome.tone.secondaryAccentColor, u.secondaryAccentColor.value);
  colorToVec3(genome.tone.rootTone, u.rootTone.value);
  colorToVec3(genome.tone.warmTone, u.warmTone.value);
  colorToVec3(genome.tone.coolTone, u.coolTone.value);
  colorToVec3(genome.tone.dirtTone, u.dirtTone.value);
  const backdrop = resolveBackdrop(genome);
  colorToVec3(backdrop.center, u.backdropCenter.value);
  colorToVec3(backdrop.edge, u.backdropEdge.value);
  u.toneRoot.value = genome.tone.toneRoot;
  u.tonePatches.value = genome.tone.tonePatches;
  u.tonePatchSize.value = genome.tone.tonePatchSize;
  u.toneBuds.value = genome.tone.toneBuds;
  u.toneOwn.value = genome.tone.toneOwn;

  u.topLight.value = genome.lighting.topLight;
  u.backLight.value = genome.lighting.backLight;
  u.fillLight.value = genome.lighting.fillLight;
  u.reflections.value = genome.lighting.reflections;
  u.accentTopLight.value = genome.lighting.accentTopLight;
  u.accentBackLight.value = genome.lighting.accentBackLight;
  u.accentReflections.value = genome.lighting.accentReflections;
  u.backdropGradient.value = genome.lighting.backdropGradient;

  u.turn.value = genome.motion.turn;
  u.sway.value = genome.motion.sway;
  u.bodyFlap.value = genome.motion.flap ?? 0.5;
  u.wriggle.value = genome.motion.wriggle;
  u.wave.value = genome.motion.wave;
  u.waveSpeed.value = genome.motion.waveSpeed;
  u.wavePunch.value = genome.motion.wavePunch;
  u.waveTips.value = genome.motion.waveTips;
  u.waveAccent.value = genome.motion.waveAccent;
  u.waveFronts.value = genome.motion.waveFronts;
  u.waveFade.value = genome.motion.waveFade;
  u.waveFrom.value = genome.motion.waveFrom;
  u.waveTilt.value = genome.motion.waveTilt;
  updateWaveBasis(u);
  u.budWave.value = genome.motion.budWave;
  u.budAxis.value = genome.motion.budAxis;
  u.beadWave.value = genome.motion.beadWave;
  u.ribbonSwim.value = genome.motion.ribbonSwim;

  u.focus.value = genome.lens.focus;
  u.focusDepth.value = genome.lens.focusDepth;
  u.blur.value = genome.lens.blur;
  u.bloomStrength.value = genome.lens.bloomStrength;
  u.bloomSpread.value = genome.lens.bloomSpread;
  u.bloomThreshold.value = genome.lens.bloomThreshold;
  u.exposure.value = genome.grade.exposure;
  u.contrast.value = genome.grade.contrast;
  u.saturation.value = genome.grade.saturation;
  u.warmth.value = genome.grade.warmth;
  u.tint.value = genome.grade.tint;
  colorToVec3(genome.grade.shadowsColor, u.shadowsColor.value);
  colorToVec3(genome.grade.highlightsColor, u.highlightsColor.value);
  u.grain.value = genome.grade.grain;
  u.vignette.value = genome.grade.vignette;
}

const _tmpVec = new THREE.Vector3();
const DEG2RAD = Math.PI / 180;

function updateWaveBasis(u: HydraUniforms): void {
  const az = u.waveFrom.value * DEG2RAD;
  const tilt = u.waveTilt.value * DEG2RAD;
  const ca = Math.cos(az);
  const sa = Math.sin(az);
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  u.waveHeading.value.set(ct * ca, st, ct * sa);
  u.waveRise.value.set(-st * ca, ct, -st * sa);
  u.waveHinge.value.set(sa, 0, -ca);
}

function lerpScalar(u: FloatUniform, target: number, alpha: number): void {
  const diff = target - u.value;
  u.value = Math.abs(diff) < 1e-4 ? target : u.value + diff * alpha;
}

function lerpColor(u: Vec3Uniform, hex: string, alpha: number): void {
  colorToVec3(hex, _tmpVec);
  u.value.lerp(_tmpVec, alpha);
}

/**
 * Snappy critically-damped exponential GPU spring smoother (60fps living metamorphosis!).
 * Smoothly glides all continuous colors, optics, proportions, motion, and studio lighting
 * so Mutate, Sculpt drags, and Light↔Dark toggles feel completely fluid and organic.
 */
export function stepUniformsToward(
  u: HydraUniforms,
  genome: CreatureGenome,
  dt: number,
  speed = 8.5,
): void {
  const alpha = 1 - Math.exp(-Math.max(dt, 0.001) * speed);
  u.archetypeIndex.value = ARCHETYPE_INDEX[genome.archetype];

  lerpScalar(u.isLightStudio, genome.lightingMode === 'light_studio' ? 1 : 0, alpha);
  lerpScalar(u.gtaoStrength, targetGtaoStrength(genome), alpha);

  lerpScalar(u.macroTranslucency, genome.macro.translucency, alpha);
  lerpScalar(u.macroWetness, genome.macro.wetness, alpha);
  lerpScalar(u.macroIridescence, genome.macro.iridescence, alpha);
  lerpScalar(u.macroMotionEnergy, genome.macro.motionEnergy, alpha);

  lerpScalar(u.thickness, genome.appendages.thickness, alpha);
  lerpScalar(u.shaft, genome.appendages.shaft, alpha);
  lerpScalar(u.stiff, genome.appendages.stiff, alpha);
  lerpScalar(u.knobLength, genome.appendages.knobLength, alpha);
  lerpScalar(u.accentGirth, genome.appendages.accentGirth, alpha);
  lerpScalar(u.forkSpread, genome.appendages.forkSpread, alpha);
  lerpScalar(u.forkWeb, genome.appendages.forkWeb, alpha);
  lerpScalar(u.cuts, genome.appendages.cuts, alpha);
  lerpScalar(u.cutDepth, genome.appendages.cutDepth, alpha);
  lerpScalar(u.beadSize, genome.appendages.beadSize, alpha);
  lerpScalar(u.hairLength, genome.appendages.hairLength, alpha);
  lerpScalar(u.hairGirth, genome.appendages.hairGirth, alpha);
  lerpScalar(u.frillHeight, genome.appendages.frillHeight, alpha);
  lerpScalar(u.frillWave, genome.appendages.frillWave, alpha);
  lerpScalar(u.scaleSize, genome.appendages.scaleSize, alpha);
  lerpScalar(u.scaleCurl, genome.appendages.scaleCurl, alpha);
  lerpScalar(u.ocelliSize, genome.appendages.ocelliSize, alpha);
  lerpScalar(u.ocelliRimGlow, genome.appendages.ocelliRimGlow, alpha);

  lerpScalar(u.roughness, genome.surface.roughness, alpha);
  lerpScalar(u.clearcoat, genome.surface.clearcoat, alpha);
  lerpScalar(u.clearcoatRoughness, genome.surface.clearcoatRoughness, alpha);
  lerpScalar(u.knobGloss, genome.surface.knobGloss, alpha);
  lerpScalar(u.accentRoughness, genome.surface.accentRoughness, alpha);
  lerpScalar(u.accentClearcoat, genome.surface.accentClearcoat, alpha);
  lerpScalar(u.accentClearcoatRoughness, genome.surface.accentClearcoatRoughness, alpha);
  lerpScalar(u.accentKnobGloss, genome.surface.accentKnobGloss, alpha);
  lerpScalar(u.beadRoughness, genome.surface.beadRoughness, alpha);
  lerpScalar(u.beadClearcoat, genome.surface.beadClearcoat, alpha);
  lerpScalar(u.beadClearcoatRoughness, genome.surface.beadClearcoatRoughness, alpha);
  lerpScalar(u.dirt, genome.surface.dirt, alpha);
  lerpScalar(u.dirtSize, genome.surface.dirtSize, alpha);
  lerpScalar(u.porcelainSheen, genome.surface.porcelainSheen, alpha);

  lerpScalar(u.sssAmbient, genome.optics.sssAmbient, alpha);
  lerpScalar(u.sssAttenuation, genome.optics.sssAttenuation, alpha);
  lerpScalar(u.sssScale, genome.optics.sssScale, alpha);
  lerpScalar(u.sssPower, genome.optics.sssPower, alpha);
  lerpScalar(u.sssDistortion, genome.optics.sssDistortion, alpha);
  lerpScalar(u.seeThrough, genome.optics.seeThrough, alpha);
  lerpScalar(u.cloudiness, genome.optics.cloudiness, alpha);
  lerpScalar(u.knobMilk, genome.optics.knobMilk, alpha);
  lerpScalar(u.absorptionDepth, genome.optics.absorptionDepth, alpha);
  lerpScalar(u.opal, genome.optics.opal, alpha);
  lerpScalar(u.iridescence, genome.optics.iridescence, alpha);
  lerpScalar(u.iridescenceIOR, genome.optics.iridescenceIOR, alpha);
  lerpScalar(u.iridescenceThickness, genome.optics.iridescenceThickness, alpha);
  lerpScalar(u.edgeGlow, genome.optics.edgeGlow, alpha);
  lerpScalar(u.edgePower, genome.optics.edgePower, alpha);
  lerpScalar(u.innerGlow, genome.optics.innerGlow, alpha);
  lerpScalar(u.jellyWhite, genome.optics.jellyWhite, alpha);
  lerpScalar(u.accentEdgeGlow, genome.optics.accentEdgeGlow, alpha);
  lerpScalar(u.accentEdgePower, genome.optics.accentEdgePower, alpha);
  lerpScalar(u.accentInnerGlow, genome.optics.accentInnerGlow, alpha);
  lerpScalar(u.accentJellyWhite, genome.optics.accentJellyWhite, alpha);
  lerpScalar(u.shadeFloor, genome.optics.shadeFloor, alpha);
  lerpScalar(u.bedShade, genome.optics.bedShade, alpha);
  lerpScalar(u.tuftShade, genome.optics.tuftShade, alpha);

  lerpColor(u.bodyColor, genome.tone.bodyColor, alpha);
  lerpColor(u.accentColor, genome.tone.accentColor, alpha);
  lerpColor(u.secondaryAccentColor, genome.tone.secondaryAccentColor, alpha);
  lerpColor(u.rootTone, genome.tone.rootTone, alpha);
  lerpColor(u.warmTone, genome.tone.warmTone, alpha);
  lerpColor(u.coolTone, genome.tone.coolTone, alpha);
  lerpColor(u.dirtTone, genome.tone.dirtTone, alpha);
  const backdrop = resolveBackdrop(genome);
  lerpColor(u.backdropCenter, backdrop.center, alpha);
  lerpColor(u.backdropEdge, backdrop.edge, alpha);
  lerpScalar(u.toneRoot, genome.tone.toneRoot, alpha);
  lerpScalar(u.tonePatches, genome.tone.tonePatches, alpha);
  lerpScalar(u.tonePatchSize, genome.tone.tonePatchSize, alpha);
  lerpScalar(u.toneBuds, genome.tone.toneBuds, alpha);
  lerpScalar(u.toneOwn, genome.tone.toneOwn, alpha);

  lerpScalar(u.topLight, genome.lighting.topLight, alpha);
  lerpScalar(u.backLight, genome.lighting.backLight, alpha);
  lerpScalar(u.fillLight, genome.lighting.fillLight, alpha);
  lerpScalar(u.reflections, genome.lighting.reflections, alpha);
  lerpScalar(u.accentTopLight, genome.lighting.accentTopLight, alpha);
  lerpScalar(u.accentBackLight, genome.lighting.accentBackLight, alpha);
  lerpScalar(u.accentReflections, genome.lighting.accentReflections, alpha);
  lerpScalar(u.backdropGradient, genome.lighting.backdropGradient, alpha);

  lerpScalar(u.turn, genome.motion.turn, alpha);
  lerpScalar(u.sway, genome.motion.sway, alpha);
  lerpScalar(u.bodyFlap, genome.motion.flap ?? 0.5, alpha);
  lerpScalar(u.wriggle, genome.motion.wriggle, alpha);
  lerpScalar(u.wave, genome.motion.wave, alpha);
  lerpScalar(u.waveSpeed, genome.motion.waveSpeed, alpha);
  lerpScalar(u.wavePunch, genome.motion.wavePunch, alpha);
  lerpScalar(u.waveTips, genome.motion.waveTips, alpha);
  lerpScalar(u.waveAccent, genome.motion.waveAccent, alpha);
  lerpScalar(u.waveFronts, genome.motion.waveFronts, alpha);
  lerpScalar(u.waveFade, genome.motion.waveFade, alpha);
  lerpScalar(u.waveFrom, genome.motion.waveFrom, alpha);
  lerpScalar(u.waveTilt, genome.motion.waveTilt, alpha);
  updateWaveBasis(u);
  lerpScalar(u.budWave, genome.motion.budWave, alpha);
  u.budAxis.value = genome.motion.budAxis;
  lerpScalar(u.beadWave, genome.motion.beadWave, alpha);
  lerpScalar(u.ribbonSwim, genome.motion.ribbonSwim, alpha);

  lerpScalar(u.focus, genome.lens.focus, alpha);
  lerpScalar(u.focusDepth, genome.lens.focusDepth, alpha);
  lerpScalar(u.blur, genome.lens.blur, alpha);
  lerpScalar(u.bloomStrength, genome.lens.bloomStrength, alpha);
  lerpScalar(u.bloomSpread, genome.lens.bloomSpread, alpha);
  lerpScalar(u.bloomThreshold, genome.lens.bloomThreshold, alpha);
  lerpScalar(u.exposure, genome.grade.exposure, alpha);
  lerpScalar(u.contrast, genome.grade.contrast, alpha);
  lerpScalar(u.saturation, genome.grade.saturation, alpha);
  lerpScalar(u.warmth, genome.grade.warmth, alpha);
  lerpScalar(u.tint, genome.grade.tint, alpha);
  lerpColor(u.shadowsColor, genome.grade.shadowsColor, alpha);
  lerpColor(u.highlightsColor, genome.grade.highlightsColor, alpha);
  lerpScalar(u.grain, genome.grade.grain, alpha);
  lerpScalar(u.vignette, genome.grade.vignette, alpha);
}
