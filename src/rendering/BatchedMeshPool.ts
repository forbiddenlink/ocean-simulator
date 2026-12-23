import * as THREE from 'three';
import { query } from 'bitecs';
import { Position, Velocity, Scale } from '../components/Transform';
import { Mesh as MeshComponent, Color } from '../components/Rendering';
import { CreatureType } from '../components/Biology';
import { SchoolLeader } from '../components/Behavior';
import type { OceanWorld } from '../core/World';
import { RenderingEngine } from './RenderingEngine';
import { ProceduralFishGeometry } from '../creatures/ProceduralFishGeometry';
import { SimpleFishGeometry, FishBodyType } from '../creatures/SimpleFishGeometry';
import { SpecializedCreatureGeometry } from '../creatures/SpecializedCreatureGeometry';
import { JellyfishGeometry } from '../creatures/JellyfishGeometry';
import { TurtleGeometry } from '../creatures/TurtleGeometry';
import { BottomDwellerGeometry } from '../creatures/BottomDwellers';
import { WhaleGeometry } from '../creatures/WhaleGeometry';
import { applyBiomechanicalAnimationToMesh } from '../systems/BiomechanicalAnimationSystem';
import { isLeaping } from '../systems/DolphinLeap';
import { TargetMemory } from '../systems/HuntingSystem';
import type { CreatureModel, SwimStyle } from '../creatures/CreatureModelLoader';
import { schoolFishBody, SHOAL_PAINT } from '../creatures/SchoolFishModel';

// Debug flag - set to true for development debugging
const DEBUG = false;

/**
 * Batched rendering system using InstancedMesh for massive performance gains
 * Uses instancing for simple fish (most numerous), individual meshes for complex creatures
 */

interface InstanceData {
  eid: number;
  instanceId: number;
  bodyType: number; // Which body type mesh this instance belongs to
  matrix: THREE.Matrix4;
  color: THREE.Color;
  velocityHistory: Array<{ x: number; y: number; z: number }>;
  lastYaw?: number;
  lastQuaternion: THREE.Quaternion;
}

// Body type names for logging
const BODY_TYPE_NAMES = ['standard', 'slender', 'disc', 'chunky'];

// Maps an individual-creature CreatureType to the species key used by the optional GLTF
// model registry (see CreatureModelLoader). Only large individual creatures are eligible;
// instanced fish (type 0) stay procedural. If a model is registered for the key it replaces
// the procedural body; otherwise the procedural path runs unchanged.
const MODEL_KEY_BY_TYPE: Record<number, string> = {
  1: 'shark',
  2: 'dolphin',
  4: 'ray',
  5: 'turtle',
  9: 'whale',
};

/** Steepest climb or dive a swimming body shows (about 30 degrees). */
const MAX_SWIM_PITCH = 0.52;
/** A leaping dolphin follows its arc, nose up and then nose down. */
const MAX_LEAP_PITCH = 1.1;
/** Most a body banks into a turn (about 23 degrees). */
const MAX_SWIM_BANK = 0.4;
/** Creatures that keep their rest orientation: jellyfish drift upright, starfish and urchins sit on the floor. */
const STATIC_ORIENTATION_TYPES = new Set([3, 7, 8]);
/** Floor walkers turn to face where they go but never pitch or bank. */
const UPRIGHT_TYPES = new Set([6]);
/** Models built with the head toward +X; they are turned to the -X convention once. */
const HEAD_PLUS_X_TYPES = new Set([4, 5, 9]);

/**
 * Vertex-shader swimming for scanned models, which have no skeleton. Works in model space:
 * nose at x = -0.5, tail at x = +0.5, half-width about 0.4. Larger animals beat slower,
 * and each animal gets its own phase from its world position.
 */
function swimVertexChunk(style: SwimStyle, length: number): string {
  const rate = (5.5 / Math.sqrt(length)).toFixed(3);
  const body: Record<SwimStyle, string> = {
    // Side-to-side wave that travels to the tail and grows along the body.
    lateral: `
  float along = clamp(position.x + 0.5, 0.0, 1.0);
  float env = smoothstep(0.1, 1.0, along);
  transformed.z += sin(ph - along * 6.0) * 0.075 * env * env;
  transformed.z += sin(ph) * 0.01 * (1.0 - along);`,
    // Same wave up and down: cetacean flukes are horizontal.
    vertical: `
  float along = clamp(position.x + 0.5, 0.0, 1.0);
  float env = smoothstep(0.35, 1.0, along);
  transformed.y += sin(ph - along * 4.5) * 0.065 * env * env;`,
    // Wing tips flap with a slight lag outward; the body stays level.
    wing: `
  float span = clamp(abs(position.z) / 0.41, 0.0, 1.0);
  float w = smoothstep(0.12, 1.0, span);
  transformed.y += sin(ph * 0.6 - span * 1.4) * 0.11 * w * w;`,
    // Front flippers sweep in long strokes, rear flippers steer; the shell is rigid.
    paddle: `
  float side = smoothstep(0.5, 0.9, abs(position.z) / 0.4);
  float front = 1.0 - smoothstep(-0.12, 0.12, position.x);
  float stroke = ph * 0.4;
  transformed.y += sin(stroke) * side * mix(0.02, 0.07, front);
  transformed.x += cos(stroke) * side * front * 0.04;`,
  };
  return `{
  float ph = uCausticTime * ${rate} + dot(modelMatrix[3].xyz, vec3(0.73, 0.21, 0.57));${body[style]}
}`;
}

/** Frame-rate independent share of the remaining turn to apply this frame (0.15 at 60 fps). */
function turnBlend(dt: number): number {
  return 1 - Math.exp(-dt * 9.75);
}

export class BatchedMeshPool {
  private renderEngine: RenderingEngine;
  private frameDelta = 1 / 60;

  // Instanced meshes for fish - one per body type for visual variety
  private fishInstancedMeshes: THREE.InstancedMesh[] = [];
  private fishInstances: Map<number, InstanceData> = new Map(); // eid -> instance data
  private fishInstanceCounts: number[] = [0, 0, 0, 0]; // Count per body type
  private freeInstanceSlots: number[][] = [[], [], [], []]; // Reusable slots per body type
  private readonly MAX_FISH_PER_TYPE = 1200; // 1200 per type = 4800 total — dense bait balls

  // Individual meshes for complex creatures (sharks, dolphins, rays, jellyfish)
  private individualMeshes: Map<number, THREE.Mesh | THREE.Group> = new Map();

  // Shared resources - geometries and materials per body type
  private fishGeometries: THREE.BufferGeometry[] = [];
  private fishMaterials: THREE.Material[] = [];
  // Shared clock for animated caustic dapples on creatures — one object referenced by
  // every creature shader (fish + large bodies), advanced once per frame in updateTime.
  private causticTime = { value: 0 };
  private frameCount = 0;
  // Optional GLTF creature models keyed by species (empty = fully procedural).
  private creatureModels = new Map<string, CreatureModel>();

  /**
   * Register loaded GLTF creature models. Models load after the first creatures spawn, so
   * any existing procedural body of a modelled species is dropped and rebuilt from the
   * model on the next update.
   */
  public setCreatureModels(models: Map<string, CreatureModel>): void {
    this.creatureModels = models;
    for (const eid of [...this.individualMeshes.keys()]) {
      const key = MODEL_KEY_BY_TYPE[CreatureType.type[eid]];
      if (key && models.has(key)) this.releaseIndividualMesh(eid);
    }
  }

  /**
   * Swap procedural school-fish bodies for scanned reef fish, keyed by body type name
   * (BODY_TYPE_NAMES). Each scan replaces its type's geometry and material in place, so
   * existing instances keep their slots, matrices, colours and swim phases. Types without
   * a scan stay procedural.
   */
  public setSchoolFishModels(templates: Map<string, THREE.Group>): void {
    BODY_TYPE_NAMES.forEach((name, i) => {
      const template = templates.get(name);
      const mesh = this.fishInstancedMeshes[i];
      const body = template && mesh ? schoolFishBody(template) : null;
      if (!body) return;
      body.geometry.setAttribute('animPhase', this.animPhaseAttributes[i]);
      body.geometry.setAttribute('animSpeed', this.animSpeedAttributes[i]);
      const procedural = mesh.material as THREE.Material;
      mesh.geometry.dispose();
      procedural.dispose();
      this.fishGeometries[i] = body.geometry;
      this.fishMaterials.splice(this.fishMaterials.indexOf(procedural), 1, ...body.materials);
      mesh.geometry = body.geometry;
      mesh.material = body.materials;
      mesh.boundingSphere = null;
      mesh.boundingBox = null;
    });
  }

  /** Remove a creature's mesh from the scene and free GPU resources it owns alone. */
  private releaseIndividualMesh(eid: number): void {
    const mesh = this.individualMeshes.get(eid);
    if (!mesh) return;
    this.renderEngine.scene.remove(mesh);
    this.individualMeshes.delete(eid);
    // Model clones share geometry, materials and textures with every other clone.
    if (mesh.userData.fromModel) return;
    mesh.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry?.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of materials) m?.dispose();
    });
  }
  private tempMatrix: THREE.Matrix4 = new THREE.Matrix4();
  private tempPosition: THREE.Vector3 = new THREE.Vector3();
  private tempQuaternion: THREE.Quaternion = new THREE.Quaternion();
  private tempScale: THREE.Vector3 = new THREE.Vector3(1, 1, 1);
  private tempEuler: THREE.Euler = new THREE.Euler();
  private tempColor: THREE.Color = new THREE.Color();
  private animPhaseAttributes: THREE.InstancedBufferAttribute[] = [];
  private animSpeedAttributes: THREE.InstancedBufferAttribute[] = [];

  constructor(renderEngine: RenderingEngine) {
    this.renderEngine = renderEngine;

    // Create 4 different fish body types for visual variety
    const bodyTypes = [
      FishBodyType.STANDARD,
      FishBodyType.SLENDER,
      FishBodyType.DISC,
      FishBodyType.CHUNKY
    ];

    for (let i = 0; i < 4; i++) {
      // Create geometry for this body type
      const geometry = SimpleFishGeometry.createByType(bodyTypes[i], {
        length: 1.0,
        bodyHeight: 0.4
      });
      this.fishGeometries.push(geometry);

      // Create material with GPU swimming animation
      const material = this.createFishMaterial();
      this.fishMaterials.push(material);

      // Create instanced mesh for this body type
      const instancedMesh = new THREE.InstancedMesh(
        geometry,
        material,
        this.MAX_FISH_PER_TYPE
      );
      instancedMesh.castShadow = true;
      instancedMesh.receiveShadow = true;
      instancedMesh.count = 0;
      instancedMesh.name = `fish_${BODY_TYPE_NAMES[i]}`;

      // Swimming animation attributes (per-instance)
      const animPhaseArray = new Float32Array(this.MAX_FISH_PER_TYPE);
      const animSpeedArray = new Float32Array(this.MAX_FISH_PER_TYPE);
      const animPhaseAttr = new THREE.InstancedBufferAttribute(animPhaseArray, 1);
      const animSpeedAttr = new THREE.InstancedBufferAttribute(animSpeedArray, 1);
      instancedMesh.geometry.setAttribute('animPhase', animPhaseAttr);
      instancedMesh.geometry.setAttribute('animSpeed', animSpeedAttr);
      this.animPhaseAttributes.push(animPhaseAttr);
      this.animSpeedAttributes.push(animSpeedAttr);

      this.fishInstancedMeshes.push(instancedMesh);
      this.renderEngine.scene.add(instancedMesh);
    }

    const totalCapacity = this.MAX_FISH_PER_TYPE * 4;
    if (DEBUG) {
      console.log(`🐟 Created 4 instanced mesh pools (${BODY_TYPE_NAMES.join(', ')}) for ${totalCapacity} total fish`);
    }
  }

  /**
   * Create fish material with GPU swimming animation and procedural scale pattern
   */
  private createFishMaterial(): THREE.MeshPhysicalMaterial {
    const material = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      // Fish skin is a wet dielectric under a thin mucus layer: low metalness, a soft
      // clearcoat for the wet sheen. Full iridescence + sheen + mirror clearcoat made
      // every fish read as chrome plastic, and those three lobes were the most
      // expensive fragment shading in the frame.
      metalness: 0.06,
      roughness: 0.42,
      flatShading: false,
      side: THREE.DoubleSide,
      vertexColors: true, // Eyes, gills, countershade baked into SimpleFishGeometry
      emissive: new THREE.Color(0x1a3044),
      emissiveIntensity: 0.08,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      specularIntensity: 0.8,
    });

    // Inject GPU swimming animation + procedural scale pattern
    const causticTime = this.causticTime;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uCausticTime = causticTime;
      // === VERTEX SHADER: Swimming animation + pass varyings to fragment ===
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
attribute float animPhase;
attribute float animSpeed;
attribute float finType;
varying float vFinType;
`
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  vFinType = finType;
  // === Body undulation (carangiform wave) — amplitude grows toward tail ===
  // Amplitude kept low: real fish flex gently. High amplitude here crescents the
  // whole body into a boomerang, which is the #1 "fish look wrong" tell.
  float posAlongBody = clamp((position.x + 0.4) / 0.8, 0.0, 1.0);
  float ampEnvelope = pow(posAlongBody, 2.0);
  float bodyAmp = ampEnvelope * (0.045 + animSpeed * 0.075);
  float lateralDisp = sin(posAlongBody * 5.2 - animPhase) * bodyAmp;
  transformed.z += lateralDisp;

  // Subtle vertical lift in the tail region (porpoising)
  transformed.y += ampEnvelope * sin(animPhase * 0.5) * 0.015 * animSpeed;

  if (finType > 0.5 && finType < 1.5) {
    // Tail fin — the main propulsive sweep, but still restrained
    float tailProgress = clamp((position.x - 0.28) / 0.27, 0.0, 1.0);
    float tailAmp = tailProgress * (0.07 + animSpeed * 0.13);
    float tailWave = sin(animPhase * 1.3) * tailAmp;
    transformed.z += tailWave;
    transformed.x -= tailProgress * abs(sin(animPhase * 1.3)) * 0.025;
  }
  else if (finType > 1.5 && finType < 2.5) {
    // Dorsal / anal — gentle sway
    float finSway = sin(animPhase * 0.8 + position.y * 2.0) * (0.025 + animSpeed * 0.04);
    transformed.z += finSway;
  }
  else if (finType > 2.5 && finType < 3.5) {
    // Pectoral fin — alternating flap (the side variable creates phase offset between left/right)
    float side = sign(position.z);
    float flapPhase = animPhase * 2.0 + side * 1.57;
    float flapAmp = 0.06 + animSpeed * 0.10;
    float flapAngle = sin(flapPhase) * flapAmp;
    float cosF = cos(flapAngle);
    float sinF = sin(flapAngle);
    float newY = transformed.y * cosF - transformed.z * sinF * side;
    float newZ = transformed.y * sinF * side + transformed.z * cosF;
    transformed.y = newY;
    transformed.z = newZ;
  }
}
`
      );

      // === FRAGMENT SHADER: Procedural stripe / countershade pattern per body ===
      shader.vertexShader = shader.vertexShader.replace(
        '#include <uv_pars_vertex>',
        `#include <uv_pars_vertex>
varying vec3 vLocalPosition;
varying float vAnimPhase;
varying vec3 vFishWPos;
`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `vLocalPosition = position;
vAnimPhase = animPhase;
vFishWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#include <project_vertex>
`
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <uv_pars_fragment>',
        `#include <uv_pars_fragment>
varying vec3 vLocalPosition;
varying float vAnimPhase;
varying vec3 vFishWPos;
varying float vFinType;
uniform float uCausticTime;
`
      );

      // Procedural scale height → real normal bump (color-only lattices still look plastic).
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  if (vFinType < 3.5) {
    // Scales tile the flank, which spans local x (length) and y (height). Using z here
    // stretched every scale into a long line across the body.
    vec2 scN = vLocalPosition.xy * vec2(46.0, 52.0);
    scN.x += step(0.5, fract(scN.y * 0.5)) * 0.5;
    vec2 sfN = abs(fract(scN) - 0.5);
    // Fade out once a scale is under ~2 px, where it would only alias into moire.
    float scaleVis = 1.0 - smoothstep(0.25, 0.5, max(fwidth(scN.x), fwidth(scN.y)));
    float scaleH = (1.0 - smoothstep(0.12, 0.42, max(sfN.x * 1.2, sfN.y))) * scaleVis;
    if (vFinType > 0.5) {
      // Fin rays: longitudinal height ridges
      float ray = abs(sin(vLocalPosition.y * 48.0 + vLocalPosition.x * 6.0));
      scaleH = mix(scaleH * 0.35, ray, 0.7);
    }
    float hx = dFdx(scaleH);
    float hy = dFdy(scaleH);
    vec3 nRef = normalize(normal);
    vec3 dp1 = dFdx(vViewPosition);
    vec3 dp2 = dFdy(vViewPosition);
    vec3 r1 = cross(dp2, nRef);
    vec3 r2 = cross(nRef, dp1);
    float det = dot(dp1, r1);
    float invDet = (abs(det) > 1e-8) ? (1.0 / det) : 0.0;
    vec3 surfGrad = (r1 * hx + r2 * hy) * invDet;
    float bumpAmt = (vFinType > 0.5 && vFinType < 3.5) ? 0.4 : 0.3;
    normal = normalize(nRef - surfGrad * bumpAmt);
  }
}
`
      );

      // Roughness variation so scales catch clearcoat differently than soft belly skin
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  if (vFinType < 3.5) {
    vec2 scR = vLocalPosition.xz * vec2(38.0, 54.0);
    scR.x += step(0.5, fract(scR.y * 0.5)) * 0.5;
    vec2 sfR = abs(fract(scR) - 0.5);
    float cellR = 1.0 - smoothstep(0.15, 0.4, max(sfR.x * 1.15, sfR.y));
    float bellyR = smoothstep(-0.18, 0.18, -vLocalPosition.y);
    roughnessFactor *= mix(1.35, 0.72, cellR);
    roughnessFactor *= mix(1.15, 0.88, bellyR); // belly smoother / wetter
    if (vFinType > 0.5 && vFinType < 3.5) roughnessFactor *= 1.2;
  }
}
`
      );

      // Fresnel rim light — a cool edge glow that reads as underwater backscatter and
      // makes the stylized low-poly bodies feel lit and premium rather than flat.
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 totalEmissiveRadiance = emissive;',
        `vec3 totalEmissiveRadiance = emissive;
{
  vec3 rimV = normalize(vViewPosition);
  vec3 rimN = normalize(vNormal);
  float rim = pow(1.0 - clamp(dot(rimN, rimV), 0.0, 1.0), 2.6);
  totalEmissiveRadiance += vec3(0.16, 0.42, 0.62) * rim * 0.48;

  // Caustic dapples on the fish's upper body (same seabed light, on the school).
  float fishUp = smoothstep(-0.1, 0.25, vLocalPosition.y);
  vec2 fcuv = vFishWPos.xz * 0.16;
  float fct = uCausticTime;
  // Multi-lobe filament pattern — closer to Voronoi caustics on the floor
  float fcaus = sin(fcuv.x * 3.2 + sin(fcuv.y * 1.7 + fct) * 1.6 + fct)
              * sin(fcuv.y * 3.2 + cos(fcuv.x * 1.9 - fct * 0.8) * 1.6 + fct * 1.1);
  float fcaus2 = sin(fcuv.x * 5.8 - fct * 1.3) * sin(fcuv.y * 5.4 + fct * 0.9);
  fcaus = max(fcaus * 0.65 + 0.35, fcaus2 * 0.45);
  fcaus = smoothstep(0.18, 0.9, fcaus * 0.5 + 0.5);
  totalEmissiveRadiance += vec3(0.42, 0.58, 0.48) * fcaus * fishUp * 0.42;
}
`
      );

      // Inject pattern + countershade right after diffuseColor is established
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `vec4 diffuseColor = vec4( diffuse, opacity );

// Eyes / pupils / iris / gills keep baked vertex colors — skip body patterning
if (vFinType > 3.5) {
  // Punch contrast so eyes survive instance-color multiply at schooling distance
  float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  if (lum < 0.28) {
    diffuseColor.rgb = vec3(0.03, 0.035, 0.04); // pupil
  } else if (lum > 0.7) {
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.97, 0.98, 0.94), 0.75); // sclera
  } else if (lum > 0.4) {
    // Amber iris — keep warm hue, boost saturation
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.52, 0.12), 0.55);
  } else {
    diffuseColor.rgb *= 0.45; // gill
  }
} else {
// === Per-fish procedural pattern ===
float fishSeed = vAnimPhase;
float patternType = floor(mod(fishSeed * 13.37, 7.0)); // 0..6 — 7 distinct patterns

// Horizontal stripes along body length
float bodyStripes = sin(vLocalPosition.x * 22.0 + fishSeed * 6.28) * 0.5 + 0.5;
bodyStripes = smoothstep(0.35, 0.65, bodyStripes);

// Vertical bands across body height
float bandFreq = 8.0 + mod(fishSeed * 9.0, 12.0);
float verticalBands = sin(vLocalPosition.x * bandFreq + fishSeed) * 0.5 + 0.5;
verticalBands = smoothstep(0.4, 0.6, verticalBands);

// Spots
float spots = sin(vLocalPosition.x * 14.0 + fishSeed * 2.0) *
              sin(vLocalPosition.z * 18.0 + fishSeed * 3.0);
spots = smoothstep(0.25, 0.55, spots);

// Larger blotches (leopard pattern)
float blotches = sin(vLocalPosition.x * 5.5 + fishSeed * 1.7) *
                 sin(vLocalPosition.z * 7.0 + fishSeed * 4.3) *
                 sin(vLocalPosition.y * 9.0);
blotches = smoothstep(0.1, 0.5, blotches);

// Head-to-tail gradient
float headTail = clamp((vLocalPosition.x + 0.45) / 0.9, 0.0, 1.0);

// Countershade — lighter belly
float belly = smoothstep(-0.18, 0.18, -vLocalPosition.y);

vec3 patternDark = diffuseColor.rgb * 0.42;
vec3 patternLight = diffuseColor.rgb * 1.32;
vec3 patternAccent = mix(diffuseColor.rgb, vec3(1.0) - diffuseColor.rgb, 0.42);
vec3 patterned = diffuseColor.rgb;

if (patternType < 1.0) {
  // Striped (clownfish / clown loach)
  patterned = mix(diffuseColor.rgb, patternDark, bodyStripes * 0.72);
} else if (patternType < 2.0) {
  // Vertical bands (angelfish / sergeant major)
  patterned = mix(diffuseColor.rgb, patternDark, verticalBands * 0.68);
} else if (patternType < 3.0) {
  // Spotted (leopard wrasse)
  patterned = mix(diffuseColor.rgb, patternAccent, spots * 0.55);
} else if (patternType < 4.0) {
  // Leopard blotches (grouper)
  patterned = mix(diffuseColor.rgb, patternDark, blotches * 0.65);
} else if (patternType < 5.0) {
  // Head-to-tail gradient (mahi / parrotfish)
  patterned = mix(patternDark, patternLight, headTail);
} else if (patternType < 6.0) {
  // Two-tone (lighter belly) — surgeonfish style
  patterned = mix(patternDark, patternLight, belly);
}
// else: solid color (anthias)

// Soft underwater desat so schools feel lit by cyan water, not candy neon
patterned = mix(patterned, vec3(dot(patterned, vec3(0.299, 0.587, 0.114))), 0.06);
patterned *= vec3(0.88, 0.97, 1.05);

// Countershading on every fish: a dark, slightly green back that vanishes against the
// deep water seen from above, and a pale silvery belly that vanishes against the bright
// surface seen from below. This is the strongest "real fish" cue at schooling distance.
{
  vec3 back = patterned * vec3(0.6, 0.66, 0.64);
  vec3 flank = patterned;
  vec3 silver = mix(patterned, vec3(0.86, 0.9, 0.92), 0.55);
  float up = smoothstep(-0.02, 0.16, vLocalPosition.y);
  patterned = mix(flank, back, up);
  patterned = mix(patterned, silver, belly * 0.8);
}

// Scale lattice + lateral line: subtle, and only where a scale is big enough on screen.
{
  vec2 sc = vLocalPosition.xy * vec2(46.0, 52.0);
  sc.x += step(0.5, fract(sc.y * 0.5)) * 0.5;
  vec2 sf = abs(fract(sc) - 0.5);
  float vis = 1.0 - smoothstep(0.25, 0.5, max(fwidth(sc.x), fwidth(sc.y)));
  float cell = 1.0 - smoothstep(0.12, 0.38, max(sf.x * 1.2, sf.y));
  patterned *= mix(1.0, mix(0.9, 1.05, cell), vis);
  // Mid-body lateral line
  float lat = 1.0 - smoothstep(0.008, 0.025, abs(vLocalPosition.y - 0.02));
  patterned *= mix(1.0, 0.8, lat * vis);
}

// Fin membrane: ray striping + cooler tint
if (vFinType > 0.5 && vFinType < 3.5) {
  float rays = abs(sin(vLocalPosition.y * 52.0 + vLocalPosition.x * 8.0));
  rays = smoothstep(0.15, 0.85, rays);
  patterned = mix(patterned * vec3(0.55, 0.7, 0.82), patterned * vec3(0.85, 0.95, 1.05), rays);
  patterned = mix(patterned, patterned * vec3(0.72, 0.88, 1.05), 0.35);
}

diffuseColor.rgb = patterned;
}
`
      );
    };

    return material;
  }

  /**
   * Add a fish entity to the appropriate instanced mesh based on body type
   */
  private addFishInstance(eid: number): void {
    if (this.fishInstances.has(eid)) return;

    // Determine body type from creature variant (0-3)
    const bodyType = (CreatureType.variant[eid] ?? 0) % 4;

    // Try to reuse a free slot first, otherwise allocate new
    let instanceId: number;
    if (this.freeInstanceSlots[bodyType].length > 0) {
      instanceId = this.freeInstanceSlots[bodyType].pop()!;
    } else {
      if (this.fishInstanceCounts[bodyType] >= this.MAX_FISH_PER_TYPE) {
        console.warn(`Max fish instances reached for body type ${BODY_TYPE_NAMES[bodyType]}`);
        return;
      }
      instanceId = this.fishInstanceCounts[bodyType]++;
    }

    const color = new THREE.Color(Color.r[eid], Color.g[eid], Color.b[eid]);

    this.fishInstances.set(eid, {
      eid,
      instanceId,
      bodyType,
      matrix: new THREE.Matrix4(),
      color,
      velocityHistory: [],
      lastQuaternion: new THREE.Quaternion()
    });

    // Set instance color on the correct mesh
    const mesh = this.fishInstancedMeshes[bodyType];
    mesh.setColorAt(instanceId, color);

    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }

    // Update instance count for this body type (mesh.count tracks highest used index + 1)
    mesh.count = this.fishInstanceCounts[bodyType];
  }

  /**
   * Target rotation for a body whose head is at local -X, swimming along (vx, vy, vz).
   * Heading turns about world Y, pitch about the body's Z (nose up or down) and banking
   * about the body's own X axis, into the turn. Returns the heading for the next call.
   */
  private swimOrientation(
    vx: number,
    vy: number,
    vz: number,
    lastYaw: number | undefined,
    dt: number,
    upright: boolean,
    out: THREE.Quaternion,
    maxPitch = MAX_SWIM_PITCH
  ): number {
    // Rotating local -X by yaw about +Y gives (-cos yaw, 0, sin yaw); match (vx, vz).
    const yaw = Math.atan2(vz, -vx);
    let pitch = 0;
    let roll = 0;
    if (!upright) {
      const horizontal = Math.sqrt(vx * vx + vz * vz);
      // Positive Z rotation tips local -X downward, so climbing needs a negative angle.
      pitch = -Math.max(-maxPitch, Math.min(maxPitch, Math.atan2(vy, horizontal)));
      if (lastYaw !== undefined && dt > 0) {
        let yawDelta = yaw - lastYaw;
        while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
        while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
        // Positive X rotation lifts the left flank; a left turn (yaw increasing) banks left.
        roll = Math.max(-MAX_SWIM_BANK, Math.min(MAX_SWIM_BANK, (yawDelta / dt) * 0.18));
      }
    }
    this.tempEuler.set(roll, yaw, pitch, 'YZX');
    out.setFromEuler(this.tempEuler);
    return yaw;
  }

  /**
   * Update a fish instance's transform
   */
  private updateFishInstance(eid: number, world: OceanWorld): void {
    const instance = this.fishInstances.get(eid);
    if (!instance) return;

    const { bodyType, instanceId } = instance;
    const mesh = this.fishInstancedMeshes[bodyType];
    const animPhaseAttr = this.animPhaseAttributes[bodyType];
    const animSpeedAttr = this.animSpeedAttributes[bodyType];

    // Position
    this.tempPosition.set(Position.x[eid], Position.y[eid], Position.z[eid]);

    // Rotation based on velocity (smooth)
    const vx = Velocity.x[eid];
    const vy = Velocity.y[eid];
    const vz = Velocity.z[eid];
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);

    if (speed > 0.01) {
      instance.velocityHistory.push({ x: vx, y: vy, z: vz });
      if (instance.velocityHistory.length > 4) {
        instance.velocityHistory.shift();
      }

      let smoothVx = 0, smoothVy = 0, smoothVz = 0;
      for (const v of instance.velocityHistory) {
        smoothVx += v.x;
        smoothVy += v.y;
        smoothVz += v.z;
      }
      const count = instance.velocityHistory.length;
      smoothVx /= count;
      smoothVy /= count;
      smoothVz /= count;

      const dt = world.time.delta;
      const firstFrame = instance.lastYaw === undefined;
      instance.lastYaw = this.swimOrientation(
        smoothVx, smoothVy, smoothVz, instance.lastYaw, dt, false, this.tempQuaternion
      );
      if (firstFrame) instance.lastQuaternion.copy(this.tempQuaternion);
      else instance.lastQuaternion.slerp(this.tempQuaternion, turnBlend(dt));
    }
    // Always the fish's own heading: tempQuaternion is shared scratch and would otherwise
    // still hold the previous fish's rotation whenever this one is (nearly) stationary.
    this.tempQuaternion.copy(instance.lastQuaternion);

    this.tempScale.set(Scale.x[eid] || 1, Scale.y[eid] || 1, Scale.z[eid] || 1);
    this.tempMatrix.compose(this.tempPosition, this.tempQuaternion, this.tempScale);

    mesh.setMatrixAt(instanceId, this.tempMatrix);
    mesh.instanceMatrix.needsUpdate = true;

    // Update swimming animation attributes
    // LOD: reduce update frequency for distant fish (>30m) to save GPU bandwidth
    if (animPhaseAttr && animSpeedAttr) {
      const camPos = this.renderEngine.camera.position;
      const dx = this.tempPosition.x - camPos.x;
      const dy = this.tempPosition.y - camPos.y;
      const dz = this.tempPosition.z - camPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      // Distant fish (>30m): update every 3rd frame; very distant (>60m): every 6th
      const frameSkip = distSq > 3600 ? 6 : (distSq > 900 ? 3 : 1);
      const shouldUpdate = frameSkip === 1 || (instanceId % frameSkip === (Math.floor(world.time.elapsed * 60) % frameSkip));

      if (shouldUpdate) {
        const dt = world.time.delta * frameSkip; // Compensate for skipped frames
        const maxSpeed = 3.0;
        const raw = Math.min(1.0, speed / maxSpeed);

        // Visual animation should still read at low cruising speeds, but calmly —
        // a small baseline so fish idle-flex without looking frozen or frantic.
        const normalizedSpeed = Math.min(1.0, 0.15 + raw * 0.85);

        const currentPhase = (animPhaseAttr.array as Float32Array)[instanceId] || 0;
        const huntMode = TargetMemory.huntingMode[eid];
        const panicBoost = huntMode === 3 ? 1.55 : 1.0;
        (animPhaseAttr.array as Float32Array)[instanceId] =
          currentPhase + (1.1 + normalizedSpeed * 3.2) * dt * Math.PI * 2 * panicBoost;
        (animSpeedAttr.array as Float32Array)[instanceId] = Math.min(1.4, normalizedSpeed * panicBoost);
      }
    }

    // Color: base ECS color + panic shimmer + night biolume tint
    const huntMode = TargetMemory.huntingMode[eid];
    const night = world.timeOfDay < 0.18 || world.timeOfDay > 0.82
      ? 1.0 - Math.sin(world.timeOfDay * Math.PI)
      : 0.0;
    this.tempColor.setRGB(Color.r[eid], Color.g[eid], Color.b[eid]);
    if (huntMode === 3) {
      // Fleeing fish flash cool-cyan so the bait-ball split reads
      this.tempColor.r = Math.min(1, this.tempColor.r * 0.45 + 0.5);
      this.tempColor.g = Math.min(1, this.tempColor.g * 0.4 + 0.85);
      this.tempColor.b = Math.min(1, this.tempColor.b * 0.35 + 1.0);
    } else if (night > 0.25) {
      // Soft bio glow on schools after dark
      const g = night * 0.35;
      this.tempColor.r = Math.min(1, this.tempColor.r * (1 - g * 0.4) + 0.15 * g);
      this.tempColor.g = Math.min(1, this.tempColor.g * (1 - g * 0.2) + 0.55 * g);
      this.tempColor.b = Math.min(1, this.tempColor.b * (1 - g * 0.1) + 0.85 * g);
    }
    // Above 1 tells the scanned-fish shader to repaint the fish, not only tint it.
    if (SchoolLeader.homeRange[eid] > 0) this.tempColor.multiplyScalar(SHOAL_PAINT);
    if (!instance.color.equals(this.tempColor)) {
      instance.color.copy(this.tempColor);
      mesh.setColorAt(instanceId, this.tempColor);
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /**
   * Create PHOTOREALISTIC geometry for complex creatures
   */
  private createGeometryForCreature(eid: number): THREE.BufferGeometry | THREE.Group {
    const type = CreatureType.type[eid];
    const variant = CreatureType.variant[eid];

    // Prefer a loaded GLTF model for this species if one is registered (else procedural).
    const modelKey = MODEL_KEY_BY_TYPE[type];
    const model = modelKey ? this.creatureModels.get(modelKey) : undefined;
    if (model) {
      // The outer group takes the per-frame transform; the inner clone carries the size.
      const body = model.template.clone();
      body.scale.setScalar(model.length);
      body.traverse((o) => {
        const m = (o as THREE.Mesh).material;
        if (m) {
          this.enhanceBodyMaterial(m, {
            textured: true,
            swim: { style: model.swim, length: model.length },
          });
        }
      });
      const group = new THREE.Group();
      group.add(body);
      group.userData.fromModel = true;
      return group;
    }

    switch (type) {
      case 1: // Shark - PHOTOREALISTIC
        const sharkSpeciesMap = ['great_white', 'hammerhead', 'reef', 'generic'] as const;
        const sharkSpecies = sharkSpeciesMap[variant] || 'generic';
        return SpecializedCreatureGeometry.createShark({
          length: 2.0,
          species: sharkSpecies,
          quality: 'ultra'
        });

      case 2: // Dolphin - PHOTOREALISTIC
        const dolphinSpeciesMap = ['bottlenose', 'orca', 'generic'] as const;
        const dolphinSpecies = dolphinSpeciesMap[variant] || 'bottlenose';
        return SpecializedCreatureGeometry.createDolphin({
          length: 1.5,
          species: dolphinSpecies,
          quality: 'ultra'
        });

      case 3: // Jellyfish - Keep existing
        const jellyfishSpecies = ['moon', 'box', 'lion', 'crystal'][variant] as any;
        return JellyfishGeometry.create(0.4, jellyfishSpecies);

      case 4: // Ray - PHOTOREALISTIC
        const raySpeciesMap = ['manta', 'eagle', 'stingray', 'generic'] as const;
        const raySpecies = raySpeciesMap[variant] || 'generic';
        return SpecializedCreatureGeometry.createRay({
          length: 0.8,
          wingspan: 1.8,
          species: raySpecies,
          quality: 'ultra'
        });

      case 5: // Turtle - PHOTOREALISTIC
        const turtleSpeciesMap = ['green', 'hawksbill', 'loggerhead'] as const;
        const turtleSpecies = turtleSpeciesMap[variant] || 'green';
        return TurtleGeometry.create(1.15, turtleSpecies);

      case 6: // Crab - Bottom dweller
        return BottomDwellerGeometry.createCrab(0.2);

      case 7: // Starfish - Bottom dweller
        return BottomDwellerGeometry.createStarfish(0.3);

      case 8: // Sea Urchin - Bottom dweller
        return BottomDwellerGeometry.createSeaUrchin(0.15);

      case 9: // Whale - PHOTOREALISTIC (scaled down to not dominate scene)
        const whaleVariant = variant;
        if (whaleVariant === 1) {
          return WhaleGeometry.createBlueWhale(6.0);
        }
        return WhaleGeometry.createHumpback(5.0);

      default: // Fish - TESTING: Simple geometry
        return ProceduralFishGeometry.createFish({
          length: 0.6,
          bodyThickness: 0.3,
          species: 'medium'
        });
    }
  }

  /**
   * Create species-appropriate MeshPhysicalMaterial for a creature entity.
   * Each creature type gets unique color, roughness, metalness, and emissive
   * properties to look natural underwater.
   */
  private createCreatureMaterial(eid: number): THREE.MeshPhysicalMaterial {
    const type = CreatureType.type[eid];

    switch (type) {
      case 1: // Shark - realistic slate gray with wet dermal skin
        return new THREE.MeshPhysicalMaterial({
          color: 0x6a7a8a,
          roughness: 0.28,
          metalness: 0.14,
          vertexColors: true,
          emissive: new THREE.Color(0x1a2a3a),
          emissiveIntensity: 0.14,
          clearcoat: 0.72,
          clearcoatRoughness: 0.08,
          sheen: 0.4,
          sheenRoughness: 0.3,
          sheenColor: new THREE.Color(0x8899aa),
          iridescence: 0.22,
          iridescenceIOR: 1.33,
          iridescenceThicknessRange: [60, 220],
          specularIntensity: 1.0,
        });

      case 2: // Dolphin - smooth wet skin with subtle iridescence
        return new THREE.MeshPhysicalMaterial({
          color: 0x7a92aa,
          roughness: 0.12,
          metalness: 0.2,
          vertexColors: true,
          emissive: new THREE.Color(0x2a3a4a),
          emissiveIntensity: 0.14,
          clearcoat: 0.88,
          clearcoatRoughness: 0.04,
          iridescence: 0.55,
          iridescenceIOR: 1.35,
          iridescenceThicknessRange: [80, 280],
          sheen: 0.35,
          sheenRoughness: 0.22,
          sheenColor: new THREE.Color(0x99aabb),
          specularIntensity: 1.05,
        });

      case 3: // Jellyfish - translucent with bright bioluminescent glow
        return new THREE.MeshPhysicalMaterial({
          color: 0xaaccff,
          roughness: 0.1,
          metalness: 0.0,
          transparent: true,
          opacity: 0.45,          // Very see-through
          emissive: new THREE.Color(0x6699cc),
          emissiveIntensity: 0.9, // Soft self-glow; bloom carries it at night

          side: THREE.DoubleSide,
          depthWrite: false,      // Proper transparency sorting
          iridescence: 0.5,       // Jellyfish body iridescence
          iridescenceIOR: 1.3,
          iridescenceThicknessRange: [150, 500],
          specularIntensity: 1.0,
        });

      case 4: // Ray - smooth skin with counter-shading
        return new THREE.MeshPhysicalMaterial({
          color: 0x7a9a9a,
          roughness: 0.22,
          metalness: 0.12,
          vertexColors: true,
          emissive: new THREE.Color(0x3a5555),
          emissiveIntensity: 0.28,
          clearcoat: 0.55,
          clearcoatRoughness: 0.12,
          sheen: 0.3,
          sheenRoughness: 0.35,
          sheenColor: new THREE.Color(0x668888),
          iridescence: 0.18,
          iridescenceIOR: 1.33,
        });

      case 5: // Turtle - realistic shell with organic patterns
        return new THREE.MeshPhysicalMaterial({
          color: 0x6a8a5a,
          roughness: 0.38,
          metalness: 0.1,
          emissive: new THREE.Color(0x2a3a20),
          emissiveIntensity: 0.16,
          clearcoat: 0.7,
          clearcoatRoughness: 0.16,
          sheen: 0.3,
          sheenRoughness: 0.4,
          sheenColor: new THREE.Color(0x557744),
          specularIntensity: 0.85,
        });

      case 6: // Crab - reddish-brown
        return new THREE.MeshPhysicalMaterial({
          color: 0xdd8866,
          roughness: 0.55,
          metalness: 0.12,
          clearcoat: 0.25,
          clearcoatRoughness: 0.4,
          emissive: new THREE.Color(0x664433),
          emissiveIntensity: 0.4,
        });

      case 7: // Starfish - orange-red
        return new THREE.MeshPhysicalMaterial({
          color: 0xff9977,
          roughness: 0.48,
          metalness: 0.08,
          clearcoat: 0.2,
          clearcoatRoughness: 0.45,
          emissive: new THREE.Color(0x775533),
          emissiveIntensity: 0.45,
        });

      case 8: // Sea Urchin - dark purple (Phase 4: brighter)
        return new THREE.MeshPhysicalMaterial({
          color: 0x5a4a5a, // Brighter base
          roughness: 0.8,
          metalness: 0.1,
          emissive: new THREE.Color(0x332a35),
          emissiveIntensity: 0.35, // Increased from 0.2
        });

      case 9: // Whale - realistic massive creature with wet skin
        return new THREE.MeshPhysicalMaterial({
          color: 0x5a6a7a,
          roughness: 0.28,
          metalness: 0.12,
          emissive: new THREE.Color(0x1a2a3a),
          emissiveIntensity: 0.22,
          clearcoat: 0.55,
          clearcoatRoughness: 0.14,
          sheen: 0.32,
          sheenRoughness: 0.3,
          sheenColor: new THREE.Color(0x667788),
          iridescence: 0.12,
          iridescenceIOR: 1.33,
        });

      default: // Fallback fish material (for individual non-instanced fish)
        return new THREE.MeshPhysicalMaterial({
          color: 0xffffff,
          roughness: 0.3,
          metalness: 0.25,
          emissive: new THREE.Color(0x1a3355),
          emissiveIntensity: 0.2,
          iridescence: 0.6,       // Strong fish-scale iridescence
          iridescenceIOR: 1.3,
          iridescenceThicknessRange: [100, 400],
          clearcoat: 0.3,
          clearcoatRoughness: 0.15,
        });
    }
  }

  /**
   * Upgrade a large-creature body material so it reads as a lit animal rather than
   * a flat grey capsule. Injects two cheap-but-decisive cues via onBeforeCompile:
   *   1. Countershading — dorsal darkened, ventral brightened toward a pale belly,
   *      driven by the world-space normal.y (bounds-independent, works on any body).
   *   2. Fresnel rim — cool edge glow that reads as underwater backscatter and gives
   *      the silhouette form against the murk.
   * Idempotent + safe to call on shared materials. Skips eyes (MeshBasicMaterial)
   * and translucent bodies (jellyfish) where countershading would look wrong.
   *
   * Scanned models (`textured`) already carry real skin colour, so they skip the painted
   * countershading and denticle detail and keep only the rim and caustics. They have no
   * skeleton, so `swim` moves their vertices in the shader instead.
   */
  private enhanceBodyMaterial(
    mat: THREE.Material | THREE.Material[] | undefined,
    options: { textured?: boolean; swim?: { style: SwimStyle; length: number } } = {}
  ): void {
    if (!mat) return;
    if (Array.isArray(mat)) {
      for (const m of mat) this.enhanceBodyMaterial(m, options);
      return;
    }
    const textured = options.textured === true;
    const isLit =
      (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial === true ||
      (mat as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial === true;
    if (!isLit) return; // skip eyes / basic accents
    if ((mat as THREE.MeshStandardMaterial).transparent) return; // skip jellyfish etc.
    if (mat.userData.__bodyEnhanced) return;
    mat.userData.__bodyEnhanced = true;

    const prev = mat.onBeforeCompile;
    const causticTime = this.causticTime;
    // three.js keys compiled programs by onBeforeCompile's source text, which is the same
    // for every species; the swim chunk differs per species, so it must be in the key.
    const variant = `body:${textured ? 'scan' : 'paint'}:${options.swim ? `${options.swim.style}:${options.swim.length}` : 'still'}`;
    const prevKey = mat.customProgramCacheKey.bind(mat);
    mat.customProgramCacheKey = () => `${prevKey()}|${variant}`;
    mat.onBeforeCompile = (shader, renderer) => {
      if (prev) prev(shader, renderer);
      shader.uniforms.uCausticTime = causticTime;

      // Vertex: carry a world-space normal (countershading) + world position (caustics).
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
varying vec3 vBodyWNormal;
varying vec3 vBodyWPos;`
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
vBodyWNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );
      if (options.swim) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>
uniform float uCausticTime;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
${swimVertexChunk(options.swim.style, options.swim.length)}`);
      }
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vBodyWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

      // Fragment: declare varyings + shared caustic clock.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
varying vec3 vBodyWNormal;
varying vec3 vBodyWPos;
uniform float uCausticTime;`
      );

      // Countershading on the base diffuse color (painted bodies only).
      if (!textured) shader.fragmentShader = shader.fragmentShader.replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        `vec4 diffuseColor = vec4( diffuse, opacity );
{
  // t = 1 on the back (normal up), 0 on the belly (normal down).
  float t = clamp(vBodyWNormal.y * 0.5 + 0.5, 0.0, 1.0);
  // Dorsal darkens, ventral brightens toward a pale belly — the core "animal" read.
  diffuseColor.rgb *= mix(1.55, 0.48, t);
  // Push the belly slightly cool-pale (real countershading is near-white underneath).
  vec3 paleBelly = mix(diffuseColor.rgb, vec3(0.78, 0.86, 0.92), 0.42);
  diffuseColor.rgb = mix(paleBelly, diffuseColor.rgb, t);

  // Dermal micro-detail (shark denticles / cetacean grain) — catches clearcoat
  vec2 sc = vBodyWPos.xz * 28.0 + vBodyWPos.y * 14.0;
  sc.x += step(0.5, fract(sc.y * 0.5)) * 0.5;
  vec2 sf = abs(fract(sc) - 0.5);
  float dent = 1.0 - smoothstep(0.14, 0.38, max(sf.x, sf.y));
  diffuseColor.rgb *= mix(0.82, 1.12, dent * (0.4 + 0.6 * t));
  // Subtle longitudinal flow lines (muscle / skin stretch)
  float flow = abs(sin(vBodyWPos.x * 9.0 + vBodyWPos.y * 2.0));
  diffuseColor.rgb *= mix(0.94, 1.04, flow * (0.3 + 0.5 * t));
}`
      );

      // Denticle bump + roughness variation — plastic → textured skin
      if (!textured) shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec2 scN = vBodyWPos.xz * 28.0 + vBodyWPos.y * 14.0;
  scN.x += step(0.5, fract(scN.y * 0.5)) * 0.5;
  vec2 sfN = abs(fract(scN) - 0.5);
  float dentH = 1.0 - smoothstep(0.12, 0.4, max(sfN.x, sfN.y));
  float flowH = abs(sin(vBodyWPos.x * 9.0 + vBodyWPos.y * 2.0)) * 0.35;
  float h = dentH + flowH;
  float hx = dFdx(h);
  float hy = dFdy(h);
  vec3 nRef = normalize(normal);
  vec3 dp1 = dFdx(vViewPosition);
  vec3 dp2 = dFdy(vViewPosition);
  vec3 r1 = cross(dp2, nRef);
  vec3 r2 = cross(nRef, dp1);
  float det = dot(dp1, r1);
  float invDet = (abs(det) > 1e-8) ? (1.0 / det) : 0.0;
  vec3 surfGrad = (r1 * hx + r2 * hy) * invDet;
  float dorsal = clamp(vBodyWNormal.y * 0.5 + 0.5, 0.0, 1.0);
  normal = normalize(nRef - surfGrad * mix(0.35, 1.05, dorsal));
}
`
      );

      if (!textured) shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  vec2 scR = vBodyWPos.xz * 28.0 + vBodyWPos.y * 14.0;
  scR.x += step(0.5, fract(scR.y * 0.5)) * 0.5;
  vec2 sfR = abs(fract(scR) - 0.5);
  float dentR = 1.0 - smoothstep(0.14, 0.38, max(sfR.x, sfR.y));
  float belly = 1.0 - clamp(vBodyWNormal.y * 0.5 + 0.5, 0.0, 1.0);
  roughnessFactor *= mix(1.28, 0.78, dentR);
  roughnessFactor *= mix(1.0, 0.82, belly); // smoother wet belly
}
`
      );

      // Fresnel rim into emissive so it survives the dim ambient.
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 totalEmissiveRadiance = emissive;',
        `vec3 totalEmissiveRadiance = emissive;
{
  vec3 rimV = normalize(vViewPosition);
  vec3 rimN = normalize(vNormal);
  float rim = pow(1.0 - clamp(dot(rimN, rimV), 0.0, 1.0), 2.8);
  totalEmissiveRadiance += vec3(0.18, 0.48, 0.72) * rim * ${textured ? '0.3' : '0.55'};

  // Caustic dapples: animated refracted-sunlight patches on upward-facing surfaces,
  // tying the creature into the same light that pools on the seabed.
  float upFace = clamp(vBodyWNormal.y, 0.0, 1.0);
  vec2 cuv = vBodyWPos.xz * 0.16;
  float ct = uCausticTime;
  float caus = sin(cuv.x * 3.2 + sin(cuv.y * 1.7 + ct) * 1.6 + ct)
             * sin(cuv.y * 3.2 + cos(cuv.x * 1.9 - ct * 0.8) * 1.6 + ct * 1.1);
  float caus2 = sin(cuv.x * 5.8 - ct * 1.3) * sin(cuv.y * 5.4 + ct * 0.9);
  caus = max(caus * 0.65 + 0.35, caus2 * 0.45);
  caus = smoothstep(0.12, 0.88, caus * 0.5 + 0.5);
  totalEmissiveRadiance += vec3(0.5, 0.68, 0.52) * caus * upFace * 0.62;
}`
      );
    };
    mat.needsUpdate = true;
  }

  /**
   * Get or create individual mesh for complex creatures
   */
  private getIndividualMesh(eid: number): THREE.Mesh | THREE.Group {
    if (!this.individualMeshes.has(eid)) {
      const geometryOrGroup = this.createGeometryForCreature(eid);

      let meshOrGroup: THREE.Mesh | THREE.Group;

      if (geometryOrGroup instanceof THREE.Group) {
        meshOrGroup = geometryOrGroup;
        if (meshOrGroup.userData.fromModel) {
          // Models are prepared nose toward -X with their materials already upgraded.
        } else if (HEAD_PLUS_X_TYPES.has(CreatureType.type[eid])) {
          // The swim orientation assumes the head at -X. Turn the model inside a wrapper
          // so the per-frame rotation of the outer group does not overwrite the flip.
          const wrapper = new THREE.Group();
          meshOrGroup.rotation.y = Math.PI;
          wrapper.add(meshOrGroup);
          meshOrGroup = wrapper;
        }
        // Multi-part creatures (whale/shark/dolphin/ray/turtle) bake their materials
        // in the geometry factory — upgrade each body part so it reads as a lit animal.
        if (!meshOrGroup.userData.fromModel) {
          meshOrGroup.traverse((o) => {
            const m = (o as THREE.Mesh).material;
            if (m) this.enhanceBodyMaterial(m);
          });
        }
      } else {
        if (HEAD_PLUS_X_TYPES.has(CreatureType.type[eid])) {
          // Merged single-mesh models (the ray) also face +X; flip the geometry once.
          geometryOrGroup.rotateY(Math.PI);
        }
        // Ensure geometry has normals (tangents are computed in shader)
        if (!geometryOrGroup.attributes.normal) {
          geometryOrGroup.computeVertexNormals();
        }
        
        // Ensure geometry has UVs for texture mapping
        if (!geometryOrGroup.attributes.uv) {
          // Add UVs normalized to bounding box for correct texture mapping
          geometryOrGroup.computeBoundingBox();
          const bbox = geometryOrGroup.boundingBox!;
          const sizeX = bbox.max.x - bbox.min.x || 1;
          const sizeY = bbox.max.y - bbox.min.y || 1;
          const positions = geometryOrGroup.attributes.position;
          const uvs = new Float32Array(positions.count * 2);
          for (let i = 0; i < positions.count; i++) {
            uvs[i * 2] = (positions.getX(i) - bbox.min.x) / sizeX;
            uvs[i * 2 + 1] = (positions.getY(i) - bbox.min.y) / sizeY;
          }
          geometryOrGroup.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        }
        
        const material = this.createCreatureMaterial(eid);
        this.enhanceBodyMaterial(material);

        meshOrGroup = new THREE.Mesh(geometryOrGroup, material);
        (meshOrGroup as THREE.Mesh).castShadow = true;
        (meshOrGroup as THREE.Mesh).receiveShadow = true;
      }

      this.individualMeshes.set(eid, meshOrGroup);
      this.renderEngine.scene.add(meshOrGroup);
    }
    return this.individualMeshes.get(eid)!;
  }

  /**
   * Update individual mesh transforms
   */
  private updateIndividualMesh(eid: number, animateVertices: boolean): void {
    const mesh = this.getIndividualMesh(eid);

    // Update position
    mesh.position.set(Position.x[eid], Position.y[eid], Position.z[eid]);

    // Update rotation based on velocity (same smooth logic as original)
    const vx = Velocity.x[eid];
    const vy = Velocity.y[eid];
    const vz = Velocity.z[eid];
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);

    if (speed > 0.01) {
      if (!mesh.userData.velocityHistory) {
        mesh.userData.velocityHistory = [];
      }

      mesh.userData.velocityHistory.push({ x: vx, y: vy, z: vz });
      if (mesh.userData.velocityHistory.length > 4) {
        mesh.userData.velocityHistory.shift();
      }

      let smoothVx = 0, smoothVy = 0, smoothVz = 0;
      for (const v of mesh.userData.velocityHistory) {
        smoothVx += v.x;
        smoothVy += v.y;
        smoothVz += v.z;
      }
      const count = mesh.userData.velocityHistory.length;
      smoothVx /= count;
      smoothVy /= count;
      smoothVz /= count;

      const type = CreatureType.type[eid];
      if (!STATIC_ORIENTATION_TYPES.has(type)) {
        const dt = this.frameDelta;
        const firstFrame = mesh.userData.lastYaw === undefined;
        mesh.userData.lastYaw = this.swimOrientation(
          smoothVx, smoothVy, smoothVz, mesh.userData.lastYaw, dt,
          UPRIGHT_TYPES.has(type), this.tempQuaternion,
          isLeaping(eid) ? MAX_LEAP_PITCH : MAX_SWIM_PITCH
        );
        if (firstFrame) mesh.quaternion.copy(this.tempQuaternion);
        else mesh.quaternion.slerp(this.tempQuaternion, turnBlend(dt));
      }
    }

    // Biomechanical animation rewrites and re-uploads the whole vertex buffer, so it is
    // budgeted by the caller: only the nearest few creatures deform each frame. Everything
    // else still gets position, rotation and scale.
    const creatureType = CreatureType.type[eid];
    if (animateVertices) {
      applyBiomechanicalAnimationToMesh(mesh, eid, creatureType);
    }

    // Emit bubble trails for fast-moving sharks (1), dolphins (2), and whales (9)
    if (creatureType === 1 || creatureType === 2 || creatureType === 9) {
      const bubbles = this.renderEngine.getCreatureBubbles();
      if (bubbles && speed > 1.0 && Position.y[eid] < -0.3) {
        bubbles.emit(
          Position.x[eid], Position.y[eid], Position.z[eid],
          speed, 1.0
        );
      }
    }

    // Update scale if exists
    if (Scale.x[eid] !== undefined) {
      mesh.scale.set(Scale.x[eid], Scale.y[eid], Scale.z[eid]);
    }

    // Update visibility
    mesh.visible = MeshComponent.visible[eid] === 1;
  }

  /**
   * Update all mesh transforms and properties
   */
  /** Creatures allowed to run CPU vertex deformation in one frame. */
  private static readonly ANIMATION_BUDGET = 6;
  /** Beyond this distance the deformation is not visible enough to pay for. */
  private static readonly ANIMATION_DISTANCE = 30;
  private readonly animationCandidates: Array<{ eid: number; distanceSq: number }> = [];

  public updateMeshes(world: OceanWorld): void {
    this.frameDelta = world.time.delta;
    const entities = query(world, [Position, MeshComponent]);

    // Despawns are rare, so only reconcile mesh cleanup periodically instead of
    // allocating a Set + scanning both mesh maps every frame (this was ~a third of the
    // per-frame mesh-sync cost). The hot path is just the transform update below.
    this.frameCount++;
    const doCleanup = this.frameCount % 20 === 0;

    // Pick which individual creatures may deform this frame. Each deformation rewrites a
    // multi-thousand-vertex buffer on the CPU and re-uploads it, so the budget is what
    // keeps a crowded scene inside its frame time.
    this.animationCandidates.length = 0;
    const cameraPosition = this.renderEngine.camera.position;

    for (const eid of entities) {
      const creatureType = CreatureType.type[eid] ?? -1;

      if (creatureType === 0) {
        // Fish - use instancing
        if (!this.fishInstances.has(eid)) {
          this.addFishInstance(eid);
        }
        this.updateFishInstance(eid, world);
      } else {
        const dx = Position.x[eid] - cameraPosition.x;
        const dy = Position.y[eid] - cameraPosition.y;
        const dz = Position.z[eid] - cameraPosition.z;
        this.animationCandidates.push({
          eid,
          distanceSq: dx * dx + dy * dy + dz * dz,
        });
      }
    }

    this.animationCandidates.sort((a, b) => a.distanceSq - b.distanceSq);
    const maxDistanceSq =
      BatchedMeshPool.ANIMATION_DISTANCE * BatchedMeshPool.ANIMATION_DISTANCE;

    for (let i = 0; i < this.animationCandidates.length; i++) {
      const candidate = this.animationCandidates[i];
      const animate =
        i < BatchedMeshPool.ANIMATION_BUDGET && candidate.distanceSq < maxDistanceSq;
      this.updateIndividualMesh(candidate.eid, animate);
    }

    if (doCleanup) {
      const existingEntities = new Set<number>(entities);

      // Clean up individual meshes for entities that no longer exist
      for (const eid of [...this.individualMeshes.keys()]) {
        if (!existingEntities.has(eid)) this.releaseIndividualMesh(eid);
      }

      // Clean up fish instances (add freed slots to reuse pool)
      for (const [eid, instance] of this.fishInstances) {
        if (!existingEntities.has(eid)) {
          this.freeInstanceSlots[instance.bodyType].push(instance.instanceId);
          this.fishInstances.delete(eid);
        }
      }
    }

    // Mark animation attributes for GPU upload (once per frame, for all body types)
    for (let i = 0; i < 4; i++) {
      if (this.animPhaseAttributes[i]) this.animPhaseAttributes[i].needsUpdate = true;
      if (this.animSpeedAttributes[i]) this.animSpeedAttributes[i].needsUpdate = true;
    }
  }

  /**
   * Update shader time uniform (disabled for simple material)
   */
  public updateTime(time: number): void {
    // Advance the shared caustic clock (drives dapples on every creature shader).
    this.causticTime.value = time;
    // Update time uniforms for all fish materials
    for (const material of this.fishMaterials) {
      const shaderMat = material as THREE.ShaderMaterial;
      if (shaderMat.uniforms?.time) {
        shaderMat.uniforms.time.value = time;
      }
      if (shaderMat.uniforms?.swimPhase) {
        shaderMat.uniforms.swimPhase.value = time;
      }
    }
  }

  /**
   * Cleanup
   */
  public dispose(): void {
    // Dispose all instanced meshes
    for (const mesh of this.fishInstancedMeshes) {
      this.renderEngine.scene.remove(mesh);
      mesh.dispose();
    }

    // Dispose individual meshes, then the model resources their clones shared.
    for (const eid of [...this.individualMeshes.keys()]) this.releaseIndividualMesh(eid);
    for (const model of this.creatureModels.values()) {
      model.template.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.geometry.dispose();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of materials) {
          (m as THREE.MeshStandardMaterial).map?.dispose();
          m.dispose();
        }
      });
    }
    this.creatureModels.clear();

    // Dispose shared resources
    for (const geometry of this.fishGeometries) {
      geometry.dispose();
    }
    for (const material of this.fishMaterials) {
      // School scans own their photo texture; procedural fish have none.
      (material as THREE.MeshStandardMaterial).map?.dispose();
      material.dispose();
    }

    // Clear collections
    this.fishInstances.clear();
    this.individualMeshes.clear();
    this.fishInstancedMeshes.length = 0;
    this.fishGeometries.length = 0;
    this.fishMaterials.length = 0;
  }
}

/**
 * Create batched render system
 */
export function createBatchedRenderSystem(meshPool: BatchedMeshPool) {
  return (world: OceanWorld) => {
    meshPool.updateMeshes(world);
    meshPool.updateTime(world.time.elapsed);
    return world;
  };
}
