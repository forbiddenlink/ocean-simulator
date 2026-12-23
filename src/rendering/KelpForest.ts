import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sampleSandHeight } from './RealisticOceanFloor';
import { CoralFormations } from './CoralFormations';
import { clearOfHero, HERO_KELP } from './heroReefLayout';

/** Blade outline: half width as a share of the widest point, from bladder to tip. */
const BLADE_PROFILE = [0.1, 0.55, 0.88, 1, 0.97, 0.84, 0.6, 0.32, 0];
const STIPE_SIDES = 4;

export type KelpDetail = 'full' | 'light';

/**
 * Light is for phones: about a quarter of the triangles, which the shadow pass draws a second
 * time. Fewer blades are drawn wider so the plants keep their mass. `profileStep` must divide
 * the last index of BLADE_PROFILE, or the blade loses its tip.
 */
const KELP_DETAIL = {
  full: { stipeSegments: 14, bladesPerMetre: 3, profileStep: 1, bladeWidth: 1, bladders: true },
  light: { stipeSegments: 8, bladesPerMetre: 2, profileStep: 2, bladeWidth: 1.25, bladders: false },
} as const;

/** Collects every stipe, blade and bladder of the forest into one vertex buffer. */
class KelpGeometryBuilder {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];
  private readonly sway: number[] = [];
  private readonly indices: number[] = [];
  private readonly color = new THREE.Color();
  private readonly detail: (typeof KELP_DETAIL)[KelpDetail];

  constructor(detail: KelpDetail) {
    this.detail = KELP_DETAIL[detail];
  }

  addStipe(base: THREE.Vector3, height: number, heading: number, sway: THREE.Vector3): void {
    const lean = 0.25 + Math.random() * 0.6;
    const wobble = Math.random() * Math.PI * 2;
    const at = (t: number): THREE.Vector3 => {
      const out = lean * Math.sqrt(t);
      return new THREE.Vector3(
        base.x + Math.cos(heading) * out + Math.sin(t * 5 + wobble) * 0.3 * t,
        base.y + t * height,
        base.z + Math.sin(heading) * out + Math.cos(t * 4 + wobble) * 0.3 * t
      );
    };

    const { stipeSegments, bladesPerMetre } = this.detail;
    const first = this.vertexCount;
    this.color.setHSL(0.12, 0.45, 0.2);
    for (let i = 0; i <= stipeSegments; i++) {
      const t = i / stipeSegments;
      const center = at(t);
      const radius = 0.024 * (1 - t * 0.6);
      for (let k = 0; k < STIPE_SIDES; k++) {
        const angle = (k / STIPE_SIDES) * Math.PI * 2;
        this.vertex(center.x + Math.cos(angle) * radius, center.y, center.z + Math.sin(angle) * radius, 0, t, sway);
        if (i === stipeSegments) continue;
        const a = first + i * STIPE_SIDES + k;
        const b = first + i * STIPE_SIDES + ((k + 1) % STIPE_SIDES);
        this.indices.push(a, a + STIPE_SIDES, b, b, a + STIPE_SIDES, b + STIPE_SIDES);
      }
    }

    // Blades spiral up the stipe, bare near the holdfast and crowded at the canopy.
    const bladeCount = Math.round(height * bladesPerMetre);
    for (let i = 0; i < bladeCount; i++) {
      const t = 0.08 + 0.92 * Math.pow((i + Math.random() * 0.6) / bladeCount, 0.85);
      this.addBlade(at(Math.min(t, 1)), Math.min(t, 1), i * 2.4 + Math.random() * 0.8, sway);
    }
  }

  private addBlade(root: THREE.Vector3, t: number, heading: number, sway: THREE.Vector3): void {
    const length = (1.0 + Math.random() * 0.8) * (1 - t * 0.35);
    const halfWidth = length * (0.05 + Math.random() * 0.025) * this.detail.bladeWidth;
    const outX = Math.cos(heading);
    const outZ = Math.sin(heading);
    const rise = 0.55 + Math.random() * 0.5;
    const droop = 0.9 + Math.random() * 1.1;
    const roll = (Math.random() - 0.5) * 1.6;
    const ruffle = Math.random() * Math.PI * 2;
    const hue = 0.09 + Math.random() * 0.045;
    const light = 0.19 + Math.random() * 0.1;

    if (this.detail.bladders) this.addBladder(root, t, outX, outZ, hue, light, sway);

    const first = this.vertexCount;
    const last = (BLADE_PROFILE.length - 1) / this.detail.profileStep;
    for (let i = 0; i <= last; i++) {
      const s = i / last;
      const reach = 0.12 + length * s * 0.85;
      const lift = 0.08 + length * (rise * s - droop * s * s);
      const half = halfWidth * BLADE_PROFILE[i * this.detail.profileStep];
      const twist = roll * (0.4 + s);
      for (let side = -1; side <= 1; side++) {
        // The edges are longer than the midrib, so they buckle into ruffles.
        const buckle = side === 0 ? 0 : Math.sin(s * 15 + ruffle + side) * halfWidth * 0.45 * Math.sin(s * Math.PI);
        const across = side * half * Math.cos(twist);
        this.color.setHSL(hue, 0.6, light * (side === 0 ? 0.72 : 1) * (0.85 + 0.3 * s));
        this.vertex(
          root.x + outX * reach - outZ * across,
          root.y + lift + side * half * Math.sin(twist) + buckle,
          root.z + outZ * reach + outX * across,
          s,
          t,
          sway
        );
      }
      if (i === last) continue;
      for (let k = 0; k < 2; k++) {
        const a = first + i * 3 + k;
        this.indices.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      }
    }
  }

  /** Gas bladder: an octahedron stretched along the blade's stalk. */
  private addBladder(
    root: THREE.Vector3,
    t: number,
    outX: number,
    outZ: number,
    hue: number,
    light: number,
    sway: THREE.Vector3
  ): void {
    const bladder = 0.045 + Math.random() * 0.02;
    const cx = root.x + outX * 0.1;
    const cy = root.y + 0.07;
    const cz = root.z + outZ * 0.1;
    this.color.setHSL(hue, 0.55, light + 0.08);
    const b = this.vertexCount;
    this.vertex(cx - outX * bladder * 1.8, cy - bladder, cz - outZ * bladder * 1.8, 0, t, sway);
    this.vertex(cx + outX * bladder * 1.8, cy + bladder, cz + outZ * bladder * 1.8, 0, t, sway);
    this.vertex(cx - outZ * bladder, cy, cz + outX * bladder, 0, t, sway);
    this.vertex(cx, cy + bladder, cz, 0, t, sway);
    this.vertex(cx + outZ * bladder, cy, cz - outX * bladder, 0, t, sway);
    this.vertex(cx, cy - bladder, cz, 0, t, sway);
    for (let k = 0; k < 4; k++) {
      const p = b + 2 + k;
      const q = b + 2 + ((k + 1) % 4);
      this.indices.push(b, q, p, b + 1, p, q);
    }
  }

  private get vertexCount(): number {
    return this.positions.length / 3;
  }

  private vertex(x: number, y: number, z: number, along: number, t: number, sway: THREE.Vector3): void {
    this.positions.push(x, y, z);
    this.uvs.push(along, t);
    this.colors.push(this.color.r, this.color.g, this.color.b);
    this.sway.push(sway.x, sway.y, sway.z);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('aKelpSway', new THREE.Float32BufferAttribute(this.sway, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Root-like haptera that arch out from the plant and grip the sand. */
function createHoldfastGeometry(): THREE.BufferGeometry {
  const roots: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * Math.PI * 2 + Math.sin(i * 5.1) * 0.25;
    const reach = 0.8 + 0.35 * Math.sin(i * 2.7);
    const point = (out: number, y: number): THREE.Vector3 =>
      new THREE.Vector3(Math.cos(angle) * out, y, Math.sin(angle) * out);
    const curve = new THREE.CatmullRomCurve3([
      point(0, 0.75), point(reach * 0.35, 0.5), point(reach * 0.75, 0.16), point(reach, -0.15),
    ]);
    roots.push(new THREE.TubeGeometry(curve, 5, 0.11, 5));
  }
  const merged = mergeGeometries(roots, false);
  for (const root of roots) root.dispose();
  return merged;
}

/**
 * Kelp forest with GPU vertex-shader sway.
 *
 * Each plant is a few stipes (stems) carrying ruffled blades, each blade held up by a gas
 * bladder. Every blade in the forest lives in ONE merged geometry drawn with ONE material. The
 * per-plant sway parameters that used to force a unique material — and therefore a unique
 * compiled shader program — per blade are now vertex attributes, so the whole forest is a
 * single draw call and a single program.
 */
export class KelpForest {
  private scene: THREE.Scene;
  private time = 0;

  private bladeMesh?: THREE.Mesh;
  private holdfastMesh?: THREE.InstancedMesh;
  private readonly timeUniform = { value: 0 };
  /** Sun strength, 1 = noon and 0 = night. */
  private readonly daylightUniform = { value: 1 };

  constructor(scene: THREE.Scene, floorY: number, count: number = 70, detail: KelpDetail = 'full') {
    this.scene = scene;
    this.createForest(floorY, count, detail);
  }

  private createForest(floorY: number, count: number, detail: KelpDetail): void {
    // Primary dense forest near origin + secondary patches near coral reefs
    const patches: Array<{ x: number; z: number; r: number }> = [
      { x: 0, z: 0, r: 32 },
      { x: -28, z: 22, r: 16 },
      { x: 30, z: -18, r: 14 },
    ];
    for (const reef of CoralFormations.lastReefPatches) {
      patches.push({ x: reef.x + 6, z: reef.z - 4, r: reef.radius * 0.7 });
    }

    const plants = new KelpGeometryBuilder(detail);
    const holdfastTransforms: THREE.Matrix4[] = [];
    const quaternion = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      let { x, z } = HERO_KELP[i] ?? { x: 0, z: 0 };
      if (i >= HERO_KELP.length) {
        const patch = patches[i % patches.length];
        const angle = Math.random() * Math.PI * 2;
        const d = Math.pow(Math.random(), 0.7) * patch.r;
        z = patch.z + Math.sin(angle) * d;
        x = clearOfHero(patch.x + Math.cos(angle) * d, z);
      }
      const y = floorY + sampleSandHeight(x, z);
      const height = 8 + Math.random() * 9;
      const phase = Math.random() * Math.PI * 2;
      const swaySpeed = 0.35 + Math.random() * 0.35;
      const swayAmount = 0.45 + Math.random() * 0.4;

      const holdfastRadius = 0.4 + Math.random() * 0.25;
      holdfastTransforms.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(x, y, z),
          quaternion.setFromAxisAngle(up, a),
          new THREE.Vector3(holdfastRadius, holdfastRadius * 0.8, holdfastRadius)
        )
      );

      const stipeCount = 4 + Math.floor(Math.random() * 4);
      for (let f = 0; f < stipeCount; f++) {
        plants.addStipe(
          new THREE.Vector3(x, y, z),
          height * (0.65 + Math.random() * 0.35),
          (f / stipeCount) * Math.PI * 2 + a,
          new THREE.Vector3(phase + f * 0.4, swaySpeed, swayAmount)
        );
      }
    }

    this.buildBlades(plants.build());
    this.buildHoldfasts(holdfastTransforms);
  }

  private buildBlades(geometry: THREE.BufferGeometry): void {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.5,
      metalness: 0.0,
    });

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uKelpTime = this.timeUniform;
      shader.uniforms.uKelpDaylight = this.daylightUniform;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
uniform float uKelpTime;
attribute vec3 aKelpSway;
varying vec2 vKelp;
varying vec3 vKelpPosition;`
      );
      // uv.x runs along a blade, uv.y is how far up the plant the blade is attached.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  float kelpPhase = aKelpSway.x;
  float kelpSpeed = aKelpSway.y;
  float kelpAmount = aKelpSway.z;
  vKelp = uv;
  vKelpPosition = position;
  float tip = uv.y * uv.y;
  float wave = sin(uKelpTime * kelpSpeed + kelpPhase + uv.y * 6.2831) * kelpAmount;
  float twist = cos(uKelpTime * kelpSpeed * 0.8 + kelpPhase) * 0.28;
  transformed.x += (wave + twist * 0.35) * tip;
  transformed.z += (twist + wave * 0.4) * tip;
  // Each blade trails and flutters around its own attachment.
  float flutter = uKelpTime * 1.1 + kelpPhase + uv.y * 47.0 - uv.x * 3.0;
  transformed += vec3(sin(flutter), 0.6 * cos(flutter * 0.8), cos(flutter)) * uv.x * uv.x * 0.12;
}`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
uniform float uKelpDaylight;
varying vec2 vKelp;
varying vec3 vKelpPosition;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // Wrinkles across the blade and mottling, faded out once they are smaller than a pixel.
  float wrinkle = vKelp.x * 70.0 + 2.0 * sin(dot(vKelpPosition, vec3(23.0, 31.0, 27.0)));
  float wrinkleKept = (1.0 - smoothstep(0.6, 2.5, fwidth(wrinkle))) * smoothstep(0.0, 0.1, vKelp.x);
  float mottle = sin(vKelpPosition.x * 9.0) * sin(vKelpPosition.y * 7.0) * sin(vKelpPosition.z * 8.0);
  diffuseColor.rgb *= 1.0 + 0.22 * sin(wrinkle) * wrinkleKept + 0.2 * mottle;
  // Sunlight passing through the thin blades, stronger near the canopy. It fades with
  // the sun.
  totalEmissiveRadiance += diffuseColor.rgb * mix(0.12, 0.5, vKelp.y) * smoothstep(0.0, 0.25, vKelp.x);
  totalEmissiveRadiance *= mix(0.06, 1.0, uKelpDaylight);
}`
      );
    };
    material.customProgramCacheKey = () => 'kelp-gpu-sway';

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'kelpBlades';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.bladeMesh = mesh;
    this.scene.add(mesh);
  }

  private buildHoldfasts(transforms: THREE.Matrix4[]): void {
    if (transforms.length === 0) return;
    const mesh = new THREE.InstancedMesh(
      createHoldfastGeometry(),
      new THREE.MeshStandardMaterial({ color: 0x6b5232, roughness: 0.9, metalness: 0.0 }),
      transforms.length
    );
    mesh.name = 'kelpHoldfasts';
    transforms.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.holdfastMesh = mesh;
    this.scene.add(mesh);
  }

  /** Sun strength, 1 = noon and 0 = night. Fades the light the blades pass through. */
  public setDaylight(strength: number): void {
    this.daylightUniform.value = THREE.MathUtils.clamp(strength, 0, 1);
  }

  public update(deltaTime: number): void {
    this.time += deltaTime;
    this.timeUniform.value = this.time;
  }

  public dispose(): void {
    for (const mesh of [this.bladeMesh, this.holdfastMesh]) {
      if (!mesh) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      const material = mesh.material;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else material?.dispose();
    }
    this.bladeMesh = undefined;
    this.holdfastMesh = undefined;
  }
}
