import * as THREE from 'three';
import { MultiScaleWaves } from './MultiScaleWaves';
import { TilingPrevention } from './TilingPrevention';
import { OceanCascade } from './OceanCascade';
import { OceanWaveWorker } from './OceanWaveWorker';

/**
 * Dual-cascade Tessendorf FFT ocean.
 *
 * Large cascade  — low-frequency swell over the full patch
 * Detail cascade — high-frequency chop over a smaller tiling domain
 * Gerstner+noise — mid/micro scales in the vertex shader
 *
 * Mesh density is decoupled from FFT resolution so we can keep verts moderate
 * while textures carry more spectral detail.
 */
const SAMPLE_SMOOTH = `
      // Cubic B-spline over two-texel cells, read in four bilinear taps. The shortest waves in
      // the maps are one texel wide and line up with the grid, so from below they read as
      // bricks; this removes them, and the ripples below take their place.
      vec3 sampleSmooth(sampler2D map, vec2 uv) {
        vec2 size = vec2(textureSize(map, 0)) * 0.5;
        vec2 st = uv * size - 0.5;
        vec2 f = fract(st);
        vec2 base = floor(st);
        vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
        vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
        vec2 w3 = f * f * f / 6.0;
        vec2 w2 = 1.0 - w0 - w1 - w3;
        vec2 g0 = w0 + w1;
        vec2 g1 = w2 + w3;
        vec2 t0 = (base - 0.5 + w1 / g0) / size;
        vec2 t1 = (base + 1.5 + w3 / g1) / size;
        return (texture2D(map, t0).rgb * g0.x + texture2D(map, vec2(t1.x, t0.y)).rgb * g1.x) * g0.y
             + (texture2D(map, vec2(t0.x, t1.y)).rgb * g0.x + texture2D(map, t1).rgb * g1.x) * g1.y;
      }
`;

/**
 * Share of the open-ocean wave height that reaches the reef. At full height the troughs fall
 * below the depth the animals keep to and leave them hanging in the air.
 */
export const SHELTERED_HEIGHT = 0.35;

/** Share of an even spacing that the mesh points keep at the middle, where visitors swim. */
const CENTRE_SPACING = 0.12;

/**
 * A flat sea patch whose points crowd toward the middle. An even grid puts them metres apart,
 * and from close above the waves showed its straight edges.
 */
export function createSeaPatch(size: number, segments: number): THREE.PlaneGeometry {
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  const spread = (t: number): number => t * (CENTRE_SPACING + (1 - CENTRE_SPACING) * t * t);
  for (let i = 0; i < position.count; i++) {
    const x = spread(position.getX(i) / (size / 2));
    const z = spread(position.getZ(i) / (size / 2));
    position.setX(i, (x * size) / 2);
    position.setZ(i, (z * size) / 2);
    uv.setXY(i, 0.5 + x / 2, 0.5 - z / 2);
  }
  return geometry;
}

export class FFTOcean {
  public mesh: THREE.Mesh;

  private large: OceanCascade;
  private detail: OceanCascade;
  private waves: OceanWaveWorker | null = null;
  private multiScaleWaves: MultiScaleWaves;
  private tilingPrevention: TilingPrevention;
  private geometry: THREE.PlaneGeometry;
  private material: THREE.ShaderMaterial;

  private resolution: number;
  private size: number;
  private meshSegments: number;
  private choppiness: number = 1.85;
  private enableMultiScale: boolean = true;
  private time: number = 0;
  private windDirection: THREE.Vector2;

  constructor(
    resolution: number = 256,
    size: number = 1000,
    windSpeed: number = 20,
    windDirection: THREE.Vector2 = new THREE.Vector2(1, 0.5),
    waveAmplitude: number = 2.0
  ) {
    this.resolution = resolution;
    this.size = size;
    this.windDirection = windDirection.clone().normalize();
    // Dense enough mesh for close-up silhouette without matching 512² verts
    this.meshSegments = Math.min(384, Math.max(192, resolution));

    this.large = new OceanCascade(
      resolution,
      size,
      windSpeed,
      this.windDirection,
      waveAmplitude,
      this.choppiness,
      0.0008
    );

    // High-frequency cascade: ~1/10 patch size, milder amp, less small-wave suppression
    const detailRes = Math.max(64, resolution >> 1);
    this.detail = new OceanCascade(
      detailRes,
      size / 9,
      windSpeed * 0.85,
      new THREE.Vector2(this.windDirection.x + 0.35, this.windDirection.y - 0.2).normalize(),
      waveAmplitude * 0.22,
      this.choppiness * 1.15,
      0.00005
    );

    this.multiScaleWaves = new MultiScaleWaves();
    this.tilingPrevention = new TilingPrevention(resolution);

    this.geometry = createSeaPatch(size, this.meshSegments);

    this.material = this.createOceanMaterial();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.position.y = 0;

    this.waves = this.startWaveWorker();
    if (!this.waves) {
      this.large.update(0);
      this.detail.update(0);
    }
  }

  /** Null where workers are unavailable (tests, old browsers): waves then run inline. */
  private startWaveWorker(): OceanWaveWorker | null {
    if (typeof Worker === 'undefined') return null;
    try {
      return new OceanWaveWorker([this.large, this.detail]);
    } catch (error) {
      console.warn('Ocean wave worker unavailable; computing waves on the main thread.', error);
      return null;
    }
  }

  /** The spectrum changed (wind, amplitude, resolution): rebuild it and recompute. */
  private regenerateWaves(): void {
    if (this.waves && !this.waves.failed) {
      this.waves.reset([this.large, this.detail]);
    } else {
      this.large.update(this.time);
      this.detail.update(this.time);
    }
  }

  private createOceanMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        heightMap: { value: this.large.getHeightTexture() },
        normalMap: { value: this.large.getNormalTexture() },
        displacementMap: { value: this.large.getDisplacementTexture() },
        heightMapDetail: { value: this.detail.getHeightTexture() },
        normalMapDetail: { value: this.detail.getNormalTexture() },
        displacementMapDetail: { value: this.detail.getDisplacementTexture() },
        detailOceanSize: { value: this.detail.size },
        detailBlend: { value: 1.0 },

        deepColor: { value: new THREE.Color(0x002233) },
        shallowColor: { value: new THREE.Color(0x1a8fa5) },
        waterColor: { value: new THREE.Color(0x0a6f8d) },

        fresnelBias: { value: 0.02 },
        fresnelScale: { value: 1.0 },
        fresnelPower: { value: 5.0 },

        sunDirection: { value: new THREE.Vector3(0.5, 1.0, 0.3).normalize() },
        sunColor: { value: new THREE.Color(0xffffff) },
        sunIntensity: { value: 1.5 },

        envMap: { value: null },
        envMapIntensity: { value: 1.15 },
        // 1 = noon, 0 = night. Scales the light that reaches the underside from the sky.
        daylight: { value: 1 },

        oceanSize: { value: this.size },
        choppiness: { value: this.choppiness },
        enableMultiScale: { value: this.enableMultiScale ? 1.0 : 0.0 },
        fftResolution: { value: this.resolution },

        noiseTexture: { value: this.tilingPrevention.getNoiseTexture() },
        tilingOffset1: { value: new THREE.Vector2(0, 0) },
        tilingOffset2: { value: new THREE.Vector2(0, 0) },
      },
      vertexShader: this.getVertexShader(),
      fragmentShader: this.getFragmentShader(),
      side: THREE.DoubleSide,
      transparent: true,
    });
  }

  private getVertexShader(): string {
    const gerstnerCode = this.multiScaleWaves.getGerstnerShaderCode();
    const rippleCode = this.multiScaleWaves.getRippleNoiseShaderCode();

    return `
      uniform float time;
      uniform sampler2D heightMap;
      uniform sampler2D displacementMap;
      uniform sampler2D heightMapDetail;
      uniform sampler2D displacementMapDetail;
      uniform float oceanSize;
      uniform float detailOceanSize;
      uniform float detailBlend;
      uniform float choppiness;
      uniform float enableMultiScale;

      varying vec3 vWorldPosition;
      varying vec2 vUv;
      varying float vHeight;
      varying float vFoam;

      ${gerstnerCode}
      ${rippleCode}

      ${SAMPLE_SMOOTH}

      void main() {
        vUv = uv;

        // Large swell cascade (world UV)
        vec2 largeSample = sampleSmooth(heightMap, uv).rg;
        float height = largeSample.r;
        float foam = largeSample.g;
        vec3 displacement = sampleSmooth(displacementMap, uv);

        // Detail cascade — tiles at higher spatial frequency
        vec2 detailUv = vec2(position.x, -position.z) / max(detailOceanSize, 1.0);
        vec2 detailSample = sampleSmooth(heightMapDetail, detailUv).rg;
        float heightD = detailSample.r;
        float foamD = detailSample.g;
        vec3 displacementD = sampleSmooth(displacementMapDetail, detailUv);

        float h = height + heightD * detailBlend;
        float f = max(foam, foamD * detailBlend * 0.85);
        vec3 disp = displacement + displacementD * detailBlend;

        vec3 displacedPosition = position;
        displacedPosition.y += h;
        displacedPosition.x += disp.x * choppiness;
        displacedPosition.z += disp.z * choppiness;

        if (enableMultiScale > 0.5) {
          vec3 gerstnerOffset = applyGerstnerWaves(displacedPosition, time);
          displacedPosition += gerstnerOffset;
          displacedPosition.y += applyRippleNoise(displacedPosition, time);
        }

        displacedPosition.y *= ${SHELTERED_HEIGHT.toFixed(2)};

        vec4 worldPosition = modelMatrix * vec4(displacedPosition, 1.0);
        vWorldPosition = worldPosition.xyz;
        vHeight = displacedPosition.y;
        vFoam = f;

        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `;
  }

  private getFragmentShader(): string {
    return `
      uniform vec3 deepColor;
      uniform vec3 shallowColor;
      uniform vec3 waterColor;
      uniform vec3 sunDirection;
      uniform vec3 sunColor;
      uniform float sunIntensity;
      uniform float fresnelBias;
      uniform float fresnelScale;
      uniform float fresnelPower;
      uniform float time;
      uniform float envMapIntensity;
      uniform float daylight;
      uniform sampler2D heightMap;
      uniform sampler2D displacementMap;
      uniform sampler2D normalMap;
      uniform sampler2D normalMapDetail;
      uniform float detailOceanSize;
      uniform float detailBlend;
      uniform float choppiness;
      uniform float fftResolution;

      varying vec3 vWorldPosition;
      varying vec2 vUv;
      varying float vHeight;
      varying float vFoam;

      const float IOR_WATER = 1.333;
      const float IOR_AIR = 1.0;
      const vec3 ABSORPTION_COEFF = vec3(0.45, 0.15, 0.05);

      vec3 sampleSky(vec3 dir) {
        vec3 d = normalize(dir);
        float elev = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 zenith = vec3(0.28, 0.52, 0.92);
        vec3 horizon = vec3(0.55, 0.72, 0.88);
        vec3 nadir = vec3(0.08, 0.18, 0.28);
        vec3 sky = elev > 0.5
          ? mix(horizon, zenith, (elev - 0.5) * 2.0)
          : mix(nadir, horizon, elev * 2.0);
        float sunDot = max(dot(d, normalize(sunDirection)), 0.0);
        sky += sunColor * pow(sunDot, 256.0) * sunIntensity * 2.4;
        sky += sunColor * pow(sunDot, 16.0) * 0.35 * sunIntensity;
        sky = mix(sky, vec3(0.7, 0.78, 0.9), pow(1.0 - abs(d.y), 4.0) * 0.25);
        return sky * envMapIntensity * 0.75;
      }

      float waveJacobian(vec2 uv) {
        float texel = 1.0 / max(fftResolution, 1.0);
        vec3 dxR = texture2D(displacementMap, uv + vec2(texel, 0.0)).rgb;
        vec3 dxL = texture2D(displacementMap, uv - vec2(texel, 0.0)).rgb;
        vec3 dzU = texture2D(displacementMap, uv + vec2(0.0, texel)).rgb;
        vec3 dzD = texture2D(displacementMap, uv - vec2(0.0, texel)).rgb;
        float dDx_dx = (dxR.x - dxL.x) * 0.5 * choppiness;
        float dDz_dz = (dzU.z - dzD.z) * 0.5 * choppiness;
        float dDx_dz = (dzU.x - dzD.x) * 0.5 * choppiness;
        float dDz_dx = (dxR.z - dxL.z) * 0.5 * choppiness;
        return (1.0 + dDx_dx) * (1.0 + dDz_dz) - dDx_dz * dDz_dx;
      }

      float fresnelSchlick(float cosTheta, float F0) {
        return F0 + (1.0 - F0) * pow(1.0 - cosTheta, 5.0);
      }

      float fresnelWater(vec3 viewDir, vec3 normal) {
        float F0 = pow((IOR_AIR - IOR_WATER) / (IOR_AIR + IOR_WATER), 2.0);
        float cosTheta = max(dot(viewDir, normal), 0.0);
        return fresnelSchlick(cosTheta, F0);
      }

      float distributionGGX(vec3 N, vec3 H, float roughness) {
        float a = roughness * roughness;
        float a2 = a * a;
        float NdotH = max(dot(N, H), 0.0);
        float NdotH2 = NdotH * NdotH;
        float nom = a2;
        float denom = (NdotH2 * (a2 - 1.0) + 1.0);
        denom = 3.14159265 * denom * denom;
        return nom / max(denom, 0.0001);
      }

      float geometrySchlickGGX(float NdotV, float roughness) {
        float r = (roughness + 1.0);
        float k = (r * r) / 8.0;
        return NdotV / (NdotV * (1.0 - k) + k);
      }

      float geometrySmith(vec3 N, vec3 V, vec3 L, float roughness) {
        float NdotV = max(dot(N, V), 0.0);
        float NdotL = max(dot(N, L), 0.0);
        return geometrySchlickGGX(NdotV, roughness) * geometrySchlickGGX(NdotL, roughness);
      }

      vec3 subsurfaceScattering(vec3 lightDir, vec3 viewDir, vec3 normal, vec3 color) {
        float forwardScatter = pow(max(0.0, dot(viewDir, -lightDir)), 6.0);
        float backScatter = pow(max(0.0, dot(normal, lightDir)), 3.0) * 0.3;
        vec3 scatterColor = color * vec3(0.6, 0.85, 1.0);
        return scatterColor * (forwardScatter * 0.6 + backScatter);
      }

      vec3 applyAbsorption(vec3 color, float depth) {
        depth = max(depth, 0.0);
        return color * exp(-ABSORPTION_COEFF * depth);
      }

      ${SAMPLE_SMOOTH}

      // World-space surface slope (dh/dx, dh/dz). The plane's v axis runs along -z.
      vec2 slopeFromMap(sampler2D map, vec2 uv) {
        vec3 n = sampleSmooth(map, uv) * 2.0 - 1.0;
        return vec2(-n.x, n.z) / max(n.y, 0.25);
      }

      // Unpolarized Fresnel reflectance for light leaving water into air.
      float fresnelWaterToAir(float cosI) {
        float eta = IOR_WATER / IOR_AIR;
        float sin2T = eta * eta * (1.0 - cosI * cosI);
        if (sin2T >= 1.0) return 1.0;
        float cosT = sqrt(1.0 - sin2T);
        float rs = (eta * cosI - cosT) / (eta * cosI + cosT);
        float rp = (cosI - eta * cosT) / (cosI + eta * cosT);
        return 0.5 * (rs * rs + rp * rp);
      }

      float skyHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float skyNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), f.x),
                   mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }

      // Swell and chop from the wave maps, plus the ripples they are too coarse to hold. Each
      // ripple train comes and goes in patches and bends with the swell, so the trains never
      // settle into a lattice. Waves smaller than a pixel are dropped and returned as lost
      // slope instead of aliasing.
      vec2 surfaceSlope(vec2 uv, vec2 p, out float lostSlope) {
        float footprint = max(length(dFdx(p)), length(dFdy(p)));
        float detailKept = detailBlend * (1.0 - smoothstep(1.5, 6.0, footprint));
        vec2 slope = slopeFromMap(normalMap, uv);
        if (detailKept > 0.0) {
          slope += slopeFromMap(normalMapDetail, vec2(p.x, -p.y) / max(detailOceanSize, 1.0)) * detailKept;
        }

        // Bent gently: a strong bend squeezes the crests into contour lines.
        vec2 bent = p + (vec2(skyNoise(p * 0.11), skyNoise(p * 0.11 + 19.7)) - 0.5) * 3.0;
        float lost = 0.0;
        float wavelength = 6.5;
        for (int i = 0; i < 11; i++) {
          float n = float(i);
          float angle = 0.6 + (fract(n * 0.618 + 0.3) - 0.5) * 4.4;
          vec2 dir = vec2(cos(angle), sin(angle));
          float k = 6.2831853 / wavelength;
          float kept = 1.0 - smoothstep(0.2, 0.5, footprint / wavelength);
          if (kept > 0.0) {
            float patchy = skyNoise(p * 0.45 / wavelength + n * 7.31);
            float wave = cos(dot(bent, dir) * k + time * sqrt(9.81 * k) + n * 1.7);
            slope += dir * wave * 0.13 * patchy * patchy * kept;
          }
          lost += (1.0 - kept) * 0.0017;
          wavelength *= 0.76;
        }
        lostSlope = sqrt(lost);
        return slope;
      }

      // The sky seen through the window: broken cloud and a sun that the waves shatter.
      vec3 skyFromBelow(vec3 dir, vec3 sun) {
        float up = max(dir.y, 0.0);
        vec3 sky = mix(vec3(0.50, 0.70, 0.84), vec3(0.16, 0.40, 0.72), sqrt(up));
        vec2 q = dir.xz / (up + 0.22) * 1.5 + time * 0.004;
        float cloud = skyNoise(q) * 0.55 + skyNoise(q * 2.3 + 7.1) * 0.28 + skyNoise(q * 5.1 + 3.4) * 0.17;
        sky = mix(sky, vec3(0.92, 0.95, 0.97), smoothstep(0.48, 0.74, cloud) * 0.75);
        float sunDot = max(dot(dir, sun), 0.0);
        sky += sunColor * sunIntensity * (pow(sunDot, 900.0) * 14.0 + pow(sunDot, 60.0) * 1.1 + pow(sunDot, 8.0) * 0.22);
        return sky * envMapIntensity;
      }

      // Light scattered back up by the water below, brighter toward the horizon and the sun.
      vec3 waterColumn(vec3 dir, vec3 sun) {
        float level = 1.0 - clamp(-dir.y, 0.0, 1.0);
        vec3 water = mix(vec3(0.012, 0.055, 0.085), vec3(0.045, 0.17, 0.23), level * level);
        return water * (1.0 + 0.6 * pow(max(dot(dir, normalize(vec3(sun.x, -0.2, sun.z))), 0.0), 4.0));
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPosition);
        vec3 L = normalize(sunDirection);
        vec3 H = normalize(V + L);

        // Per-pixel world slope. The mesh is too coarse to carry normals: on either side
        // they drew its grid on the surface.
        float lostSlope;

        if (!gl_FrontFacing) {
          vec2 slope = surfaceSlope(vUv, vWorldPosition.xz, lostSlope);
          vec3 Nb = normalize(vec3(slope.x, -1.0, slope.y));
          float cosView = clamp(dot(V, Nb), 0.0, 1.0);

          // Snell's window: the exact Fresnel term climbs to total reflection at 48.6 degrees.
          // Averaging over the slopes a pixel cannot resolve keeps far waves from sparkling.
          float reflectance = (fresnelWaterToAir(cosView)
            + fresnelWaterToAir(clamp(cosView - lostSlope, 0.0, 1.0))
            + fresnelWaterToAir(clamp(cosView + lostSlope, 0.0, 1.0))) / 3.0;

          vec3 transmitted = vec3(0.0);
          vec3 refractedDir = refract(-V, Nb, IOR_WATER / IOR_AIR);
          if (dot(refractedDir, refractedDir) > 0.5) transmitted = skyFromBelow(refractedDir, L);

          // Outside the window the surface mirrors the water column under it.
          vec3 mirrored = waterColumn(reflect(-V, Nb), L);
          vec3 belowColor = mix(transmitted, mirrored, reflectance);
          // Every term above is skylight through or reflected under the surface, so it
          // fades with the sun like the water column below it. The floor stands in for
          // moonlight.
          belowColor *= mix(0.03, 1.0, daylight);

          gl_FragColor = vec4(belowColor, 1.0);
          return;
        }

        vec2 slope = surfaceSlope(vUv, vWorldPosition.xz, lostSlope);
        vec3 N = normalize(vec3(-slope.x * 0.6, 1.0, -slope.y * 0.6));

        // Waves too small for a pixel widen the sun's glitter instead of sparkling.
        float waveRoughness = clamp(0.12 + lostSlope * 1.5, 0.12, 0.4);

        float fresnel = fresnelWater(V, N);
        float NDF = distributionGGX(N, H, waveRoughness);
        float G = geometrySmith(N, V, L, waveRoughness);

        vec3 nominator = vec3(NDF * G * fresnel);
        float denominator = 4.0 * max(dot(N, V), 0.0) * max(dot(N, L), 0.0);
        vec3 specular = nominator / max(denominator, 0.001);

        float NdotL = max(dot(N, L), 0.0);
        float depth = abs(vHeight) + 2.0;
        vec3 baseColor = mix(shallowColor, deepColor, smoothstep(0.0, 8.0, depth));
        vec3 absorbedColor = applyAbsorption(baseColor, depth);

        float ao = smoothstep(-1.5, 0.5, vHeight);
        vec3 diffuse = absorbedColor * waterColor * (0.15 + 0.85 * NdotL) * (0.7 + 0.3 * ao);

        float crestFactor = smoothstep(0.0, 1.5, vHeight);
        vec3 sss = subsurfaceScattering(L, V, N, shallowColor) * (0.35 + crestFactor * 0.4);
        vec3 specColor = sunColor * specular * sunIntensity * 1.2;

        float J = waveJacobian(vUv);
        float foamFromFold = 1.0 - smoothstep(0.0, 0.45, J);
        float foamFromHeight = smoothstep(0.85, 1.9, vHeight);
        float steepness = 1.0 - clamp(N.y, 0.0, 1.0);
        float foamNoise = fract(sin(dot(vWorldPosition.xz * 4.2, vec2(12.9898, 78.233))) * 43758.5453);
        float foamDetail = fract(sin(dot(vWorldPosition.xz * 18.0 + time * 0.4, vec2(39.7, 71.3))) * 23421.6);
        float foamAmount = max(max(foamFromFold * 0.85, foamFromHeight * 0.7), vFoam);
        foamAmount = foamAmount * (0.55 + 0.45 * foamNoise) * (0.7 + 0.3 * steepness);
        foamAmount *= mix(0.85, 1.15, foamDetail);
        foamAmount = clamp(foamAmount, 0.0, 1.0);
        vec3 foamColor = vec3(0.88, 0.94, 0.97) * foamAmount * 0.75;

        // A wave that faces away reflects its neighbour, which reflects the sky in turn.
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 skyReflection = sampleSky(R);
        vec3 reflection = skyReflection * fresnel;

        vec3 finalColor = diffuse + specColor + sss + reflection * 0.72 + foamColor;

        // Aerial haze: far water fades into the sky at the horizon behind it.
        float distance = length(vWorldPosition - cameraPosition);
        float fogFactor = exp(-distance * 0.0012);
        vec3 fogColor = sampleSky(normalize(vec3(-V.x, 0.02, -V.z)));
        finalColor = mix(fogColor, finalColor, fogFactor);

        // Sky reflection and lit water both come from daylight; moonlight is the floor.
        finalColor *= mix(0.04, 1.0, daylight);

        // Opaque: the sea here is 30 m deep, too deep to see the floor through.
        gl_FragColor = vec4(finalColor, 1.0);
      }
    `;
  }

  public update(deltaTime: number): void {
    this.time += deltaTime;
    this.multiScaleWaves.update(deltaTime);

    const offsets = this.tilingPrevention.getAnimatedOffsets(this.time);
    this.material.uniforms.tilingOffset1.value.copy(offsets.offset1);
    this.material.uniforms.tilingOffset2.value.copy(offsets.offset2);

    if (this.waves && !this.waves.failed) {
      // Off the main thread: request the next frame as soon as the last one lands.
      this.waves.request(this.time);
    } else if (Math.floor(this.time * 28) !== Math.floor((this.time - deltaTime) * 28)) {
      // Inline fallback at ~28 Hz: enough for fluid motion, cheap enough for dual IFFT.
      this.large.update(this.time);
      this.detail.update(this.time);
    }

    this.material.uniforms.time.value = this.time;
  }

  public setChoppiness(choppiness: number): void {
    this.choppiness = choppiness;
    this.material.uniforms.choppiness.value = choppiness;
    this.large.setChoppiness(choppiness);
    this.detail.setChoppiness(choppiness * 1.15);
    this.waves?.setChoppiness([choppiness, choppiness * 1.15]);
  }

  public updateSunDirection(direction: THREE.Vector3): void {
    this.material.uniforms.sunDirection.value.copy(direction).normalize();
  }

  /** Height field for caustics / foam — RG texture (R=height, G=foam). */
  public getHeightTexture(): THREE.DataTexture {
    return this.large.getHeightTexture();
  }

  public getDisplacementTexture(): THREE.DataTexture {
    return this.large.getDisplacementTexture();
  }

  public getOceanSize(): number {
    return this.size;
  }

  /** Sun strength, 1 = noon and 0 = night. Dims the underside seen from below. */
  public setDaylight(strength: number): void {
    this.material.uniforms.daylight.value = THREE.MathUtils.clamp(strength, 0, 1);
  }

  public setEnvMapIntensity(intensity: number): void {
    this.material.uniforms.envMapIntensity.value = intensity;
  }

  public sampleHeight(worldX: number, worldZ: number): number {
    return this.large.sampleHeight(worldX, worldZ) + this.detail.sampleHeight(worldX, worldZ);
  }

  public setWind(speed: number, direction: THREE.Vector2): void {
    this.windDirection.copy(direction).normalize();
    this.large.setWind(speed, this.windDirection);
    this.detail.setWind(
      speed * 0.85,
      new THREE.Vector2(this.windDirection.x + 0.35, this.windDirection.y - 0.2).normalize()
    );
    this.regenerateWaves();
  }

  public setWindSpeed(speed: number): void {
    this.setWind(speed, this.windDirection);
  }

  public setSize(newSize: number): void {
    this.size = newSize;
    this.material.uniforms.oceanSize.value = newSize;
    this.material.uniforms.detailOceanSize.value = newSize / 9;
  }

  public setResolution(newResolution: number): void {
    // Rebuild cascades at new resolution (rare — GUI/debug path)
    this.resolution = newResolution;
    this.meshSegments = Math.min(384, Math.max(192, newResolution));
    this.material.uniforms.fftResolution.value = newResolution;

    const windSpeed = 28;
    const amp = 2.5;
    this.large.dispose();
    this.detail.dispose();

    this.large = new OceanCascade(
      newResolution,
      this.size,
      windSpeed,
      this.windDirection,
      amp,
      this.choppiness,
      0.0008
    );
    const detailRes = Math.max(64, newResolution >> 1);
    this.detail = new OceanCascade(
      detailRes,
      this.size / 9,
      windSpeed * 0.85,
      new THREE.Vector2(this.windDirection.x + 0.35, this.windDirection.y - 0.2).normalize(),
      amp * 0.22,
      this.choppiness * 1.15,
      0.00005
    );

    this.geometry.dispose();
    this.geometry = createSeaPatch(this.size, this.meshSegments);
    this.mesh.geometry = this.geometry;

    this.material.uniforms.heightMap.value = this.large.getHeightTexture();
    this.material.uniforms.normalMap.value = this.large.getNormalTexture();
    this.material.uniforms.displacementMap.value = this.large.getDisplacementTexture();
    this.material.uniforms.heightMapDetail.value = this.detail.getHeightTexture();
    this.material.uniforms.normalMapDetail.value = this.detail.getNormalTexture();
    this.material.uniforms.displacementMapDetail.value = this.detail.getDisplacementTexture();
    this.material.uniforms.detailOceanSize.value = this.detail.size;

    this.tilingPrevention.setResolution(newResolution);
    this.regenerateWaves();
  }

  public setAmplitude(amplitude: number): void {
    this.large.setWaveAmplitude(amplitude);
    this.detail.setWaveAmplitude(amplitude * 0.22);
    this.regenerateWaves();
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.large.dispose();
    this.detail.dispose();
    this.waves?.dispose();
  }
}
