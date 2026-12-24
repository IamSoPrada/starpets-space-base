import * as THREE from 'three';
import { SIM_CONFIG, VeinState, mulberry32 } from './types';
import type { TerrainPBRTextures } from './assets';

interface WaveComponent {
  kx: number;
  kz: number;
  amp: number;
  phase: number;
}

export interface HeightGrad {
  h: number;
  gx: number;
  gz: number;
}

const WORLD_SPAN = 460; // [-230, +230] covers R=200 arena + crater rim skirt
const VEIN_TEX_SIZE = 256;

export class TerrainField {
  private waves: WaveComponent[] = [];
  private bowlK = 0.00075;
  public seed = 100;

  constructor(seed: number) {
    this.reseed(seed);
  }

  public reseed(seed: number): void {
    this.seed = seed;
    const rng = mulberry32(seed);
    this.waves = [];
    const freqs = [0.020, 0.027, 0.035, 0.044, 0.056, 0.068];
    const amps = [6.3, 5.0, 4.0, 2.9, 2.0, 1.3];
    for (let i = 0; i < freqs.length; i++) {
      const ang = rng() * Math.PI * 2;
      this.waves.push({
        kx: freqs[i] * Math.cos(ang),
        kz: freqs[i] * Math.sin(ang),
        amp: amps[i],
        phase: rng() * Math.PI * 2,
      });
    }
  }

  private padBlend(r: number): [number, number] {
    if (r <= 26) return [0, 0];
    if (r >= 46) return [1, 0];
    const u = (r - 26) / 20;
    const s = u * u * (3 - 2 * u);
    const dsDr = (6 * u * (1 - u)) / 20;
    return [s, dsDr];
  }

  public sample(x: number, z: number): HeightGrad {
    const r = Math.hypot(x, z);
    let wH = 0;
    let wGx = 0;
    let wGz = 0;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      const p = w.kx * x + w.kz * z + w.phase;
      const s = Math.sin(p);
      const c = Math.cos(p);
      wH += w.amp * s;
      wGx += w.amp * w.kx * c;
      wGz += w.amp * w.kz * c;
    }

    // Subtle outer crater rim framing outside R=198m while keeping the starry HDRI sky open!
    const rimExtra = r > 198 ? 0.0028 * (r - 198) * (r - 198) : 0;
    const rimGrad = r > 198 ? 0.0056 * (r - 198) : 0;

    const rawH = wH + this.bowlK * r * r + rimExtra;
    const rawGx = wGx + 2 * this.bowlK * x + (r > 1e-5 ? (rimGrad * x) / r : 0);
    const rawGz = wGz + 2 * this.bowlK * z + (r > 1e-5 ? (rimGrad * z) / r : 0);

    const [b, dbDr] = this.padBlend(r);
    const h = b * rawH;
    let gx = 0;
    let gz = 0;
    if (r > 1e-5) {
      gx = b * rawGx + dbDr * (x / r) * rawH;
      gz = b * rawGz + dbDr * (z / r) * rawH;
    }
    return { h, gx, gz };
  }

  public normalAt(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const { gx, gz } = this.sample(x, z);
    return out.set(-gx, 1, -gz).normalize();
  }
}

export interface ScanUniforms {
  uTime: { value: number };
  uScanOrigin: { value: THREE.Vector2 };
  uScanRadius: { value: number };
  uScanActive: { value: number };
  uRoverPos: { value: THREE.Vector2 };
  uVeinTex: { value: THREE.DataTexture };
  uCliffMap: { value: THREE.Texture };
  uCliffNormal: { value: THREE.Texture };
  uCliffRough: { value: THREE.Texture };
  uArenaRadius: { value: number };
}

export class AlienTerrainMesh {
  public readonly mesh: THREE.Mesh;
  public readonly geometry: THREE.PlaneGeometry;
  public readonly veinData: Uint8Array;
  public readonly veinTexture: THREE.DataTexture;
  public readonly uniforms: ScanUniforms;
  private field: TerrainField;

  constructor(field: TerrainField, textures: TerrainPBRTextures) {
    this.field = field;
    this.geometry = new THREE.PlaneGeometry(WORLD_SPAN, WORLD_SPAN, 144, 144);
    this.geometry.rotateX(-Math.PI / 2);

    this.veinData = new Uint8Array(VEIN_TEX_SIZE * VEIN_TEX_SIZE * 4);
    this.veinTexture = new THREE.DataTexture(
      this.veinData,
      VEIN_TEX_SIZE,
      VEIN_TEX_SIZE,
      THREE.RGBAFormat
    );
    this.veinTexture.minFilter = THREE.LinearFilter;
    this.veinTexture.magFilter = THREE.LinearFilter;
    this.veinTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.veinTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.veinTexture.needsUpdate = true;

    this.uniforms = {
      uTime: { value: 0 },
      uScanOrigin: { value: new THREE.Vector2(0, 0) },
      uScanRadius: { value: 0 },
      uScanActive: { value: 0 },
      uRoverPos: { value: new THREE.Vector2(0, 12) },
      uVeinTex: { value: this.veinTexture },
      uCliffMap: { value: textures.cliffAlbedo },
      uCliffNormal: { value: textures.cliffNormal },
      uCliffRough: { value: textures.cliffRoughness },
      uArenaRadius: { value: SIM_CONFIG.arenaRadius },
    };

    const material = new THREE.MeshStandardMaterial({
      map: textures.regolithAlbedo,
      normalMap: textures.regolithNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: textures.regolithRoughness,
      roughness: 0.92,
      metalness: 0.06,
      color: new THREE.Color(0x9ea3ad),
    });

    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWorldPos;
          varying vec3 vWorldNorm;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 wpCustom = modelMatrix * vec4(transformed, 1.0);
          vWorldPos = wpCustom.xyz;
          vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vWorldPos;
          varying vec3 vWorldNorm;
          uniform float uTime;
          uniform vec2 uScanOrigin;
          uniform float uScanRadius;
          uniform float uScanActive;
          uniform vec2 uRoverPos;
          uniform sampler2D uVeinTex;
          uniform sampler2D uCliffMap;
          uniform sampler2D uCliffNormal;
          uniform sampler2D uCliffRough;
          uniform float uArenaRadius;`
        )
        // Multi-layer slope-blended PBR (Poly Haven regolith + Poly Haven dark volcanic cliff rock)
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 cliffUv = vWorldPos.xz * 0.055;
          vec3 cliffTex = texture2D(uCliffMap, cliffUv).rgb;
          float slopeFactor = smoothstep(0.14, 0.36, 1.0 - clamp(vWorldNorm.y, 0.0, 1.0));
          // Macro alien mineral tint variation (no single flat stretched color)
          float macroVar = 0.5 + 0.5 * sin(vWorldPos.x * 0.023) * cos(vWorldPos.z * 0.027);
          vec3 regolithTint = mix(vec3(0.68, 0.64, 0.60), vec3(0.50, 0.53, 0.60), macroVar);
          vec3 cliffTint = cliffTex * vec3(0.55, 0.58, 0.66);
          diffuseColor.rgb = mix(diffuseColor.rgb * regolithTint, cliffTint, slopeFactor);

          // Central induction pad landing markings (diegetic world-space ring at r <= 16m)
          float rCenter = length(vWorldPos.xz);
          float padRing = smoothstep(16.6, 16.0, rCenter) * smoothstep(14.6, 15.2, rCenter);
          float padInner = smoothstep(15.2, 14.4, rCenter);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18, 0.22, 0.28), padInner * 0.65);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.72, 0.25), padRing * 0.75);

          // Subtle topographic contour lines on steep hills (>16 deg) for 100% mute-safe slope reading
          float contour = smoothstep(0.90, 0.98, abs(sin(vWorldPos.y * 1.55)));
          float steepContour = smoothstep(0.18, 0.35, 1.0 - vWorldNorm.y) * contour;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + vec3(0.05, 0.06, 0.09), steepContour * 0.35);

          // Outer crater rim warning band near R=200m
          float rimLine = smoothstep(uArenaRadius - 2.0, uArenaRadius + 2.5, rCenter);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.14, 0.12), rimLine * 0.55);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float cliffR = texture2D(uCliffRough, vWorldPos.xz * 0.055).g;
          float sRough = smoothstep(0.14, 0.36, 1.0 - clamp(vWorldNorm.y, 0.0, 1.0));
          roughnessFactor = mix(roughnessFactor, clamp(cliffR * 0.95, 0.35, 1.0), sRough);`
        )
        // O(1) World-Space Seismic Wave + 3 Distinct Flat Mute-Safe Ground Signatures (0 per-pixel loops, 0 3D pillars!)
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 scanGlow = vec3(0.0);

          // 1. Expanding world-space seismic wave ring from Space scan
          if (uScanActive > 0.01) {
            float dScan = length(vWorldPos.xz - uScanOrigin);
            float distToFront = dScan - uScanRadius;
            float ringMain = exp(-pow(distToFront / 4.2, 2.0));
            float ringTrail = smoothstep(-24.0, 0.0, distToFront) * step(distToFront, 0.0) * 0.24;
            float ridgeAccent = 1.0 + 1.4 * (1.0 - clamp(vWorldNorm.y, 0.0, 1.0));
            float waveMask = (ringMain + ringTrail) * uScanActive * ridgeAccent;
            scanGlow += vec3(0.28, 0.78, 1.0) * waveMask * 1.15;
          }

          // 2. Single O(1) texture lookup for flat ground physical responses of C / P / B veins!
          vec2 veinUv = (vWorldPos.xz + ${WORLD_SPAN * 0.5}.0) / ${WORLD_SPAN}.0;
          vec4 vSample = texture2D(uVeinTex, clamp(veinUv, 0.0, 1.0));

          // C (Red channel): Golden concentric fracture rings (Crystal Core)
          if (vSample.r > 0.02) {
            float cPulse = 0.65 + 0.35 * sin(uTime * 5.0 - vSample.r * 18.0);
            float cRing = smoothstep(0.15, 0.55, sin(vSample.r * 22.0 - uTime * 3.0) * 0.5 + 0.5);
            float cFracture = smoothstep(0.35, 0.85, abs(sin((vWorldPos.x + vWorldPos.z) * 1.15)));
            scanGlow += vec3(1.0, 0.76, 0.16) * vSample.r * (0.9 + 0.9 * cRing + 0.5 * cFracture) * cPulse * 1.45;
          }

          // P (Green channel): High-frequency electric cyan-orange plasma arcs (Plasma Conduit)
          if (vSample.g > 0.02) {
            float pWave = 0.5 + 0.5 * sin(vWorldPos.x * 2.2 - uTime * 12.0) * cos(vWorldPos.z * 2.2 + uTime * 10.0);
            float pFlicker = 0.7 + 0.3 * sin(uTime * 18.0);
            vec3 pCol = mix(vec3(0.10, 0.92, 1.0), vec3(1.0, 0.42, 0.10), pWave);
            scanGlow += pCol * vSample.g * (0.85 + 1.3 * pWave) * pFlicker * 1.55;
          }

          // B (Blue channel): Deep indigo-silver heavy gravity subsidence ripples (Dense Ballast)
          if (vSample.b > 0.02) {
            float bRipple = smoothstep(0.4, 0.95, cos(vSample.b * 26.0 + uTime * 2.2) * 0.5 + 0.5);
            scanGlow += vec3(0.48, 0.56, 1.0) * vSample.b * (0.55 + 1.1 * bRipple) * 1.25;
          }

          // 3. Central drive-through evacuation ring glow (visible from afar on ground)
          float rBase = length(vWorldPos.xz);
          float baseGlow = exp(-pow((rBase - 15.8) / 1.1, 2.0)) * (0.75 + 0.25 * sin(uTime * 3.5));
          scanGlow += vec3(1.0, 0.74, 0.22) * baseGlow * 1.2;

          totalEmissiveRadiance += scanGlow;`
        );
    };

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.receiveShadow = true;
    this.rebuildGeometry();
  }

  public rebuildGeometry(): void {
    const pos = this.geometry.attributes.position as THREE.BufferAttribute;
    const uv = this.geometry.attributes.uv as THREE.BufferAttribute;
    const norm = this.geometry.attributes.normal as THREE.BufferAttribute;
    const tmp = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const { h, gx, gz } = this.field.sample(x, z);
      pos.setY(i, h);
      // Tiled world-space UV for crisp Poly Haven PBR regolith detail
      uv.setXY(i, x * 0.09, z * 0.09);
      tmp.set(-gx, 1, -gz).normalize();
      norm.setXYZ(i, tmp.x, tmp.y, tmp.z);
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    norm.needsUpdate = true;
    this.geometry.computeBoundingSphere();
  }

  /**
   * Paint revealed veins into the 256x256 world-space DataTexture (O(1) shader lookup!).
   * Only active/revealed veins paint into R(C), G(P), B(B) channels so the fragment shader
   * does zero per-pixel loops over all 54 veins.
   */
  public updateVeinTexture(veins: VeinState[], simTime: number, roverX: number, roverZ: number): void {
    this.veinData.fill(0);
    const half = WORLD_SPAN * 0.5;
    const scale = VEIN_TEX_SIZE / WORLD_SPAN;

    for (let i = 0; i < veins.length; i++) {
      const v = veins[i];
      if (v.respawn > 0) continue;

      const distToRover = Math.hypot(v.x - roverX, v.z - roverZ);
      const localReveal = distToRover < 34 ? Math.max(0, 1 - (distToRover - 14) / 20) * 0.85 : 0;
      const scanFade = v.revealedUntil > simTime
        ? Math.min(1, (v.revealedUntil - simTime) / 1.5)
        : 0;
      const intensity = Math.max(localReveal, scanFade);
      v.revealStrength = intensity;

      if (intensity <= 0.02) continue;

      const cx = (v.x + half) * scale;
      const cz = (v.z + half) * scale;
      // Macro footprint (~10m radius on ground -> clearly readable from 200m without pillars!)
      const radPx = v.cls === 'C' ? 7 : v.cls === 'P' ? 6 : 6;
      const ch = v.cls === 'C' ? 0 : v.cls === 'P' ? 1 : 2;

      const minX = Math.max(0, Math.floor(cx - radPx));
      const maxX = Math.min(VEIN_TEX_SIZE - 1, Math.ceil(cx + radPx));
      const minZ = Math.max(0, Math.floor(cz - radPx));
      const maxZ = Math.min(VEIN_TEX_SIZE - 1, Math.ceil(cz + radPx));

      for (let pz = minZ; pz <= maxZ; pz++) {
        for (let px = minX; px <= maxX; px++) {
          const d = Math.hypot(px + 0.5 - cx, pz + 0.5 - cz) / radPx;
          if (d >= 1.0) continue;
          const falloff = (1.0 - d) * (1.0 - d * 0.35) * intensity;
          const byteVal = Math.min(255, Math.round(falloff * 255));
          const idx = (pz * VEIN_TEX_SIZE + px) * 4 + ch;
          if (byteVal > this.veinData[idx]) {
            this.veinData[idx] = byteVal;
          }
        }
      }
    }
    this.veinTexture.needsUpdate = true;
  }
}
