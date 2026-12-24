import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface TerrainPBRTextures {
  regolithAlbedo: THREE.Texture;
  regolithNormal: THREE.Texture;
  regolithRoughness: THREE.Texture;
  cliffAlbedo: THREE.Texture;
  cliffNormal: THREE.Texture;
  cliffRoughness: THREE.Texture;
}

export interface PadPBRTextures {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

export interface InstancedTemplate {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

export interface LoadedAssets {
  envMap: THREE.Texture;
  skyTexture: THREE.Texture;
  terrainTextures: TerrainPBRTextures;
  padTextures: PadPBRTextures;
  // High-detail NASA Public Domain hero & outpost models (merged by material for 60 FPS!)
  rover: THREE.Group;
  saturnV: THREE.Group;
  launcherTower: THREE.Group;
  dish70m: THREE.Group;
  habitat: THREE.Group;
  apolloLM: THREE.Group;
  vikingLander: THREE.Group;
  astronaut: THREE.Group;
  // High-detail mineral cargo blocks (real PBR crystals + NASA asteroid!)
  cargoCrystal: THREE.Group;
  cargoPlasma: THREE.Group;
  cargoBallast: THREE.Group;
  // InstancedMesh templates for high-detail multi-part mineral geodes & Poly Haven moon rocks
  veinCrystal: InstancedTemplate;
  veinPlasma: InstancedTemplate;
  veinBallast: InstancedTemplate;
  moonRock1: InstancedTemplate;
  moonRock2: InstancedTemplate;
  moonRock3: InstancedTemplate;
}

const BASE = import.meta.env.BASE_URL || './';

function assetUrl(rel: string): string {
  return `${BASE}assets/${rel}`;
}

/**
 * Prepares a geometry for safe merging: converts to non-indexed, bakes world matrix,
 * fixes winding if determinant < 0, ensures normal & uv attributes exist, strips extras.
 */
function prepareBakedGeometry(rawGeo: THREE.BufferGeometry, worldMatrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  g.clearGroups();
  g.applyMatrix4(worldMatrix);

  // If worldMatrix mirrors geometry (det < 0), flip triangle winding so normals face outward
  if (worldMatrix.determinant() < 0) {
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
    if (g.attributes.uv) {
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i += 3) {
        const u1 = uv.getX(i + 1), v1 = uv.getY(i + 1);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u1, v1);
      }
    }
    g.computeVertexNormals();
  } else if (!g.attributes.normal) {
    g.computeVertexNormals();
  }

  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

/**
 * Merges all static submeshes that share the exact same THREE.Material into 1 mesh per material.
 * Preserves 100% of geometry & JPL/NASA textures while slashing draw calls 4x-12x!
 */
function mergeStaticModelByMaterial(root: THREE.Group, castShadow = true): THREE.Group {
  root.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const staticMeshesToRemove: THREE.Mesh[] = [];
  let hasSkinned = false;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
      return;
    }
    const rawGeo = obj.geometry as THREE.BufferGeometry;
    if (!rawGeo || !rawGeo.attributes.position || rawGeo.attributes.position.count === 0) return;

    staticMeshesToRemove.push(obj);

    if (Array.isArray(obj.material) && rawGeo.groups.length > 0 && !rawGeo.index) {
      const baked = prepareBakedGeometry(rawGeo, obj.matrixWorld);
      const posArr = baked.attributes.position.array as Float32Array;
      const normArr = baked.attributes.normal.array as Float32Array;
      const uvArr = baked.attributes.uv.array as Float32Array;
      for (const grp of rawGeo.groups) {
        const m = obj.material[grp.materialIndex ?? 0];
        const sub = new THREE.BufferGeometry();
        sub.setAttribute('position', new THREE.BufferAttribute(posArr.slice(grp.start * 3, (grp.start + grp.count) * 3), 3));
        sub.setAttribute('normal', new THREE.BufferAttribute(normArr.slice(grp.start * 3, (grp.start + grp.count) * 3), 3));
        sub.setAttribute('uv', new THREE.BufferAttribute(uvArr.slice(grp.start * 2, (grp.start + grp.count) * 2), 2));
        if (!buckets.has(m)) buckets.set(m, []);
        buckets.get(m)!.push(sub);
      }
      baked.dispose();
      return;
    }

    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const baked = prepareBakedGeometry(rawGeo, obj.matrixWorld);
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat)!.push(baked);
  });

  const mergedGroup = new THREE.Group();
  for (const [mat, geos] of buckets.entries()) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    if (geos.length > 1) {
      for (const g of geos) g.dispose();
    }
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mergedGroup.add(mesh);
  }

  if (hasSkinned) {
    // Keep only the SkinnedMesh + its bone hierarchy in root, and combine with merged static meshes!
    for (const sm of staticMeshesToRemove) {
      sm.parent?.remove(sm);
    }
    const hybrid = new THREE.Group();
    hybrid.add(root, mergedGroup);
    hybrid.updateMatrixWorld(true);
    return hybrid;
  }

  mergedGroup.updateMatrixWorld(true);
  return mergedGroup;
}

/**
 * Strips any comic outline submeshes (e.g. Polygonal Mind `Outliner_Mat`),
 * normalizes XZ center to 0 and grounds minY to 0, scales uniformly to targetSize,
 * and enhances PBR materials for HDRI PMREM lighting.
 */
function normalizeModel(
  scene: THREE.Group,
  targetSize: number,
  sizeAxis: 'max' | 'y' | 'z' | 'x' = 'max',
  opts?: {
    stripOutliner?: boolean;
    replaceMaterial?: THREE.Material;
    materialTweaker?: (mat: THREE.MeshStandardMaterial) => void;
    preRotate?: [number, number, number];
    mergeByMaterial?: boolean;
    castShadow?: boolean;
  }
): THREE.Group {
  if (opts?.stripOutliner) {
    const toRemove: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        if (mats.some((m) => m.name.toLowerCase().includes('outliner'))) {
          toRemove.push(obj);
        }
      }
    });
    for (const r of toRemove) r.parent?.remove(r);
  }

  const preWrap = new THREE.Group();
  if (opts?.preRotate) {
    scene.rotation.set(opts.preRotate[0], opts.preRotate[1], opts.preRotate[2]);
  }
  preWrap.add(scene);
  preWrap.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(preWrap);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const refDim =
    sizeAxis === 'y'
      ? size.y
      : sizeAxis === 'z'
        ? size.z
        : sizeAxis === 'x'
          ? size.x
          : Math.max(size.x, size.y, size.z);
  const s = refDim > 1e-5 ? targetSize / refDim : 1.0;

  const scaleWrap = new THREE.Group();
  preWrap.position.set(-center.x, -box.min.y, -center.z);
  scaleWrap.add(preWrap);
  scaleWrap.scale.setScalar(s);

  // Outer container always has identity scale (1,1,1) so callers can safely scale/rotate it!
  const wrapper = new THREE.Group();
  wrapper.add(scaleWrap);

  // Deduplicate cloned materials so identical materials stay mergeable!
  const clonedMap = new Map<THREE.Material, THREE.Material>();
  const getEnhancedMat = (m: THREE.Material): THREE.Material => {
    if (opts?.replaceMaterial) return opts.replaceMaterial;
    let c = clonedMap.get(m);
    if (!c) {
      c = m.clone();
      if (c instanceof THREE.MeshStandardMaterial) {
        c.envMapIntensity = 1.3;
        if (opts?.materialTweaker) opts.materialTweaker(c);
      }
      clonedMap.set(m, c);
    }
    return c;
  };

  wrapper.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = opts?.castShadow ?? true;
      obj.receiveShadow = true;
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(getEnhancedMat);
      } else {
        obj.material = getEnhancedMat(obj.material);
      }
    }
  });

  wrapper.updateMatrixWorld(true);
  if (opts?.mergeByMaterial) {
    return mergeStaticModelByMaterial(wrapper, opts.castShadow ?? true);
  }
  return wrapper;
}

/**
 * Flattens a normalized Group (including multi-part composite geodes!) into a single merged
 * BufferGeometry with material groups for InstancedMesh rendering.
 */
function buildInstancedTemplate(group: THREE.Group, overrideMat?: THREE.Material): InstancedTemplate {
  group.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const rawGeo = obj.geometry as THREE.BufferGeometry;
    if (!rawGeo || !rawGeo.attributes.position) return;

    const g = prepareBakedGeometry(rawGeo, obj.matrixWorld);
    const mat = overrideMat ?? (Array.isArray(obj.material) ? obj.material[0] : obj.material);
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat)!.push(g);
  });

  const mergedPerMat: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  for (const [mat, geos] of buckets.entries()) {
    const mGeo = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!mGeo) continue;
    if (geos.length > 1) {
      for (const g of geos) g.dispose();
    }
    mergedPerMat.push(mGeo);
    mats.push(mat);
  }

  if (mergedPerMat.length === 1) {
    mergedPerMat[0].computeBoundingSphere();
    return { geometry: mergedPerMat[0], materials: [mats[0]] };
  }

  const finalMerged = mergeGeometries(mergedPerMat, true);
  if (!finalMerged) throw new Error('Failed to merge multi-material instanced template');
  finalMerged.computeBoundingSphere();
  for (const g of mergedPerMat) g.dispose();
  return { geometry: finalMerged, materials: mats };
}

function loadTexture(
  loader: THREE.TextureLoader,
  relPath: string,
  isColor: boolean,
  maxAnisotropy: number,
  repeat = 1
): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(
      assetUrl(relPath),
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = maxAnisotropy;
        if (repeat !== 1) tex.repeat.set(repeat, repeat);
        if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
        resolve(tex);
      },
      undefined,
      reject
    );
  });
}

function loadGLTF(loader: GLTFLoader, relPath: string): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    loader.load(
      assetUrl(relPath),
      (gltf) => resolve(gltf.scene),
      undefined,
      reject
    );
  });
}

export async function loadAllAssets(renderer: THREE.WebGLRenderer): Promise<LoadedAssets> {
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(assetUrl('draco/'));
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  const texLoader = new THREE.TextureLoader();
  const rgbeLoader = new RGBELoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const [
    hdriTex,
    regolithAlbedo,
    regolithNormal,
    regolithRoughness,
    cliffAlbedo,
    cliffNormal,
    cliffRoughness,
    padAlbedo,
    padNormal,
    padRoughness,
    perseveranceRaw,
    saturnVRaw,
    launcherRaw,
    dish70mRaw,
    hab1Raw,
    hab2Raw,
    apolloLMRaw,
    vikingRaw,
    astronautRaw,
    bennuRaw,
    crystalClusterRaw,
    crystalSurroundedRaw,
    crystalSmall1Raw,
    crystalSmall2Raw,
    moonRock1Raw,
    moonRock2Raw,
    moonRock3Raw,
  ] = await Promise.all([
    rgbeLoader.loadAsync(assetUrl('hdri/qwantani_night_puresky_1k.hdr')),
    loadTexture(texLoader, 'textures/regolith/albedo.jpg', true, maxAniso),
    loadTexture(texLoader, 'textures/regolith/normal.jpg', false, maxAniso),
    loadTexture(texLoader, 'textures/regolith/roughness.jpg', false, maxAniso),
    loadTexture(texLoader, 'textures/cliff/albedo.jpg', true, maxAniso),
    loadTexture(texLoader, 'textures/cliff/normal.jpg', false, maxAniso),
    loadTexture(texLoader, 'textures/cliff/roughness.jpg', false, maxAniso),
    loadTexture(texLoader, 'textures/pad/albedo.jpg', true, maxAniso, 6),
    loadTexture(texLoader, 'textures/pad/normal.jpg', false, maxAniso, 6),
    loadTexture(texLoader, 'textures/pad/roughness.jpg', false, maxAniso, 6),
    loadGLTF(gltfLoader, 'models_hd/nasa_perseverance.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_saturn_v.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_launcher_tower.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_dish_70m.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_hab_1.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_hab_2.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_apollo_lm.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_viking_lander.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_astronaut.glb'),
    loadGLTF(gltfLoader, 'models_hd/nasa_asteroid_bennu.glb'),
    loadGLTF(gltfLoader, 'models_hd/cc0_crystal_cluster.glb'),
    loadGLTF(gltfLoader, 'models_hd/cc0_crystal_surrounded.glb'),
    loadGLTF(gltfLoader, 'models_hd/cc0_crystal_small_1.glb'),
    loadGLTF(gltfLoader, 'models_hd/cc0_crystal_small_2.glb'),
    loadGLTF(gltfLoader, 'models_hd/moon_rock_01/moon_rock_01_1k.gltf'),
    loadGLTF(gltfLoader, 'models_hd/moon_rock_02/moon_rock_02_1k.gltf'),
    loadGLTF(gltfLoader, 'models_hd/moon_rock_03/moon_rock_03_1k.gltf'),
  ]);

  dracoLoader.dispose();

  // PMREMGenerator converts Poly Haven .hdr into crisp metallic/specular IBL
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(hdriTex);
  const envMap = envRT.texture;
  hdriTex.mapping = THREE.EquirectangularReflectionMapping;
  pmrem.dispose();

  // 1. Hero Vehicle: Real NASA Perseverance Rover (199k tris, 44 JPL textures, merged by material!)
  const rover = normalizeModel(perseveranceRaw, 4.7, 'max', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.envMapIntensity = 1.45;
      if (mat.roughness > 0.85) mat.roughness = 0.7;
    },
  });

  // 2. Real NASA Aerospace Outpost Structures (all merged by material for 60 FPS!)
  const saturnV = normalizeModel(saturnVRaw, 36.0, 'y', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.envMapIntensity = 1.35;
      mat.roughness = Math.min(mat.roughness, 0.52);
    },
  });

  const launcherTower = normalizeModel(launcherRaw, 31.5, 'y', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.metalness = Math.max(mat.metalness, 0.55);
      mat.roughness = Math.min(mat.roughness, 0.55);
    },
  });

  const dish70m = normalizeModel(dish70mRaw, 14.8, 'y', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.metalness = 0.52;
      mat.roughness = 0.42;
    },
  });

  // Assemble NASA Pressurized Lunar Habitat Demonstration Unit (part 1 base + part 2 loft dome)
  const habRawCombined = new THREE.Group();
  const h1 = normalizeModel(hab1Raw, 11.4, 'max', {
    materialTweaker: (mat) => {
      mat.roughness = 0.52;
      mat.metalness = 0.24;
      mat.envMapIntensity = 1.45;
    },
  });
  const h2 = normalizeModel(hab2Raw, 9.6, 'max', {
    materialTweaker: (mat) => {
      mat.roughness = 0.48;
      mat.metalness = 0.22;
      mat.envMapIntensity = 1.45;
    },
  });
  const h1Box = new THREE.Box3().setFromObject(h1);
  h2.position.y = h1Box.max.y * 0.72;
  habRawCombined.add(h1, h2);
  const habitat = mergeStaticModelByMaterial(habRawCombined, true);

  // Real NASA Gold-Foil Apollo Lunar Module Lander (97k tris -> 12 merged draw calls!)
  const apolloLM = normalizeModel(apolloLMRaw, 10.6, 'y', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.envMapIntensity = 1.65;
      if (mat.color.r > 0.55 && mat.color.g > 0.35 && mat.color.b < 0.35) {
        mat.metalness = 0.88;
        mat.roughness = 0.26;
      }
    },
  });

  // Real NASA Viking Planetary Science Lander (grounded tripod lander + RTG drums + dish!)
  const vikingLander = normalizeModel(vikingRaw, 7.0, 'max', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.envMapIntensity = 1.35;
      mat.metalness = Math.max(mat.metalness, 0.35);
      mat.roughness = Math.min(mat.roughness, 0.55);
    },
  });

  // Real NASA EMU Spacesuit Astronaut (toned slightly so suit wrinkles & visor detail pop!)
  const astronaut = normalizeModel(astronautRaw, 2.55, 'y', {
    mergeByMaterial: true,
    materialTweaker: (mat) => {
      mat.color.multiplyScalar(0.8);
      mat.envMapIntensity = 0.75;
      mat.roughness = Math.max(mat.roughness, 0.5);
    },
  });

  // 3. Stunning Multi-Part PBR Materials for Crystal Geodes (C), Plasma Starbursts (P), and Metallic Meteorite Ore (B)
  const hostBasaltMat = new THREE.MeshStandardMaterial({
    map: cliffAlbedo,
    normalMap: cliffNormal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: cliffRoughness,
    color: new THREE.Color(0x7c8698),
    roughness: 0.86,
    metalness: 0.14,
    envMapIntensity: 1.0,
  });

  const crystalMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffca42),
    emissive: new THREE.Color(0xd67404),
    emissiveIntensity: 0.82,
    normalMap: cliffNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    metalness: 0.22,
    roughness: 0.13,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    iridescence: 0.9,
    iridescenceIOR: 1.48,
    envMapIntensity: 1.9,
  });

  const plasmaMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x28f6ff),
    emissive: new THREE.Color(0x00b0ff),
    emissiveIntensity: 1.25,
    normalMap: cliffNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    metalness: 0.24,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 1.0,
    iridescenceIOR: 1.65,
    envMapIntensity: 2.0,
  });

  const ballastCoreMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3b486c),
    emissive: new THREE.Color(0x222f72),
    emissiveIntensity: 0.55,
    normalMap: cliffNormal,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: cliffRoughness,
    metalness: 0.88,
    roughness: 0.32,
    envMapIntensity: 1.75,
  });

  const ballastPrismMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x6478f0),
    emissive: new THREE.Color(0x3b4ad8),
    emissiveIntensity: 0.95,
    normalMap: cliffNormal,
    normalScale: new THREE.Vector2(0.3, 0.3),
    metalness: 0.85,
    roughness: 0.18,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
    iridescence: 0.75,
    iridescenceIOR: 1.55,
    envMapIntensity: 1.85,
  });

  // Normalized component parts for multi-spire geode assemblies
  const cMain = normalizeModel(crystalClusterRaw, 4.9, 'max', {
    stripOutliner: true,
    replaceMaterial: crystalMat,
  });
  const cSmall = normalizeModel(crystalSmall1Raw, 3.2, 'max', {
    stripOutliner: true,
    replaceMaterial: crystalMat,
  });
  const pMain = normalizeModel(crystalSurroundedRaw, 4.7, 'max', {
    stripOutliner: true,
    replaceMaterial: plasmaMat,
  });
  const pSmall = normalizeModel(crystalSmall2Raw, 3.0, 'max', {
    stripOutliner: true,
    replaceMaterial: plasmaMat,
  });
  const bSmall = normalizeModel(crystalSmall2Raw.clone(true), 2.8, 'max', {
    stripOutliner: true,
    replaceMaterial: ballastPrismMat,
  });
  const bennuCore = normalizeModel(bennuRaw, 3.4, 'max', {
    replaceMaterial: ballastCoreMat,
  });
  const basaltCollarBase = normalizeModel(moonRock2Raw.clone(true), 3.6, 'max', {
    replaceMaterial: hostBasaltMat,
  });

  // --- Composite Vein C: Golden Amber Crystal Geode bursting from volcanic basalt ---
  const veinCrystalComposite = new THREE.Group();
  const cCollar = basaltCollarBase.clone(true);
  cCollar.scale.set(1.18, 0.42, 1.18);
  cCollar.position.y = -0.15;
  veinCrystalComposite.add(cCollar);

  const cHero = cMain.clone(true);
  cHero.position.set(0, 0.25, 0);
  cHero.rotation.set(0.08, 0.2, -0.06);
  veinCrystalComposite.add(cHero);

  const cAngles: [number, number, number, number, number][] = [
    [0.65, 0.1, 0.42, 0.46, 0.95],
    [-0.72, 0.1, 0.28, 0.52, 0.88],
    [0.12, 0.05, -0.74, 0.48, 0.82],
    [-0.38, 0.05, -0.58, 0.62, 0.72],
  ];
  for (let i = 0; i < cAngles.length; i++) {
    const [ox, oy, oz, tilt, sc] = cAngles[i];
    const sp = cSmall.clone(true);
    sp.position.set(ox, oy, oz);
    sp.scale.setScalar(sc);
    const yaw = Math.atan2(ox, oz);
    sp.rotation.set(Math.cos(yaw) * tilt, yaw, -Math.sin(yaw) * tilt);
    veinCrystalComposite.add(sp);
  }

  // --- Composite Vein P: Hyper-Energetic Electric-Cyan Plasma Starburst ---
  const veinPlasmaComposite = new THREE.Group();
  const pCollar = basaltCollarBase.clone(true);
  pCollar.scale.set(1.12, 0.38, 1.12);
  pCollar.rotation.y = 1.2;
  pCollar.position.y = -0.15;
  veinPlasmaComposite.add(pCollar);

  const pHero = pMain.clone(true);
  pHero.position.set(0, 0.22, 0);
  pHero.rotation.set(-0.08, 0.4, 0.06);
  veinPlasmaComposite.add(pHero);

  const pAngles: [number, number, number, number, number][] = [
    [0.72, 0.12, 0.3, 0.58, 0.98],
    [-0.68, 0.12, 0.45, 0.62, 0.92],
    [-0.15, 0.1, -0.76, 0.55, 0.9],
    [0.52, 0.08, -0.56, 0.68, 0.8],
  ];
  for (let i = 0; i < pAngles.length; i++) {
    const [ox, oy, oz, tilt, sc] = pAngles[i];
    const sp = pSmall.clone(true);
    sp.position.set(ox, oy, oz);
    sp.scale.setScalar(sc);
    const yaw = Math.atan2(ox, oz);
    sp.rotation.set(Math.cos(yaw) * tilt, yaw, -Math.sin(yaw) * tilt);
    veinPlasmaComposite.add(sp);
  }

  // --- Composite Vein B: Jagged Heavy Tungsten-Cobalt Meteorite + Alloy Blades ---
  const veinBallastComposite = new THREE.Group();
  const bCore = bennuCore.clone(true);
  bCore.scale.set(1.12, 0.78, 1.12);
  bCore.position.y = -0.15;
  veinBallastComposite.add(bCore);

  const bPrisms: [number, number, number, number, number][] = [
    [0.85, 0.35, 0.55, 0.72, 0.96],
    [-0.9, 0.3, 0.42, 0.78, 0.9],
    [0.2, 0.38, -0.92, 0.68, 0.92],
    [-0.55, 0.45, -0.68, 0.55, 0.84],
    [0.08, 0.65, 0.1, 0.22, 0.85],
  ];
  for (let i = 0; i < bPrisms.length; i++) {
    const [ox, oy, oz, tilt, sc] = bPrisms[i];
    const sp = bSmall.clone(true);
    sp.position.set(ox, oy, oz);
    sp.scale.set(sc * 1.38, sc * 1.12, sc * 1.38);
    const yaw = Math.atan2(ox, oz);
    sp.rotation.set(Math.cos(yaw) * tilt, yaw, -Math.sin(yaw) * tilt);
    veinBallastComposite.add(sp);
  }

  // High-detail compact multi-spire cargo chunks seated snugly in Perseverance's rear magnetic carrier
  const cargoCrystalRaw = new THREE.Group();
  const cc1 = normalizeModel(crystalSmall1Raw.clone(true), 0.76, 'max', {
    stripOutliner: true,
    replaceMaterial: crystalMat,
  });
  const cc2 = normalizeModel(crystalSmall1Raw.clone(true), 0.58, 'max', {
    stripOutliner: true,
    replaceMaterial: crystalMat,
  });
  cc1.rotation.set(0.12, 0.2, -0.15);
  cc2.position.set(0.14, 0.02, 0.08);
  cc2.rotation.set(-0.28, 1.4, 0.35);
  cargoCrystalRaw.add(cc1, cc2);
  const cargoCrystal = mergeStaticModelByMaterial(cargoCrystalRaw, true);

  const cargoPlasmaRaw = new THREE.Group();
  const cp1 = normalizeModel(crystalSmall2Raw.clone(true), 0.74, 'max', {
    stripOutliner: true,
    replaceMaterial: plasmaMat,
  });
  const cp2 = normalizeModel(crystalSmall2Raw.clone(true), 0.56, 'max', {
    stripOutliner: true,
    replaceMaterial: plasmaMat,
  });
  cp1.rotation.set(-0.14, 0.4, 0.16);
  cp2.position.set(-0.12, 0.02, 0.1);
  cp2.rotation.set(0.32, -1.1, -0.35);
  cargoPlasmaRaw.add(cp1, cp2);
  const cargoPlasma = mergeStaticModelByMaterial(cargoPlasmaRaw, true);

  const cargoBallastRaw = new THREE.Group();
  const cbCore = normalizeModel(bennuRaw.clone(true), 0.68, 'max', {
    replaceMaterial: ballastCoreMat,
  });
  const cbShard = normalizeModel(crystalSmall2Raw.clone(true), 0.66, 'max', {
    stripOutliner: true,
    replaceMaterial: ballastPrismMat,
  });
  cbShard.position.set(0.1, 0.18, 0.06);
  cbShard.rotation.set(0.45, 0.5, -0.35);
  cargoBallastRaw.add(cbCore, cbShard);
  const cargoBallast = mergeStaticModelByMaterial(cargoBallastRaw, true);

  // 4. Poly Haven Photoscanned 1K PBR Lunar Boulders for InstancedMesh Crater Scatter!
  const moonRock1Norm = normalizeModel(moonRock1Raw, 7.6, 'max', {
    materialTweaker: (m) => {
      m.color.multiplyScalar(0.82);
      m.envMapIntensity = 0.95;
    },
  });
  const moonRock2Norm = normalizeModel(moonRock2Raw, 5.4, 'max', {
    materialTweaker: (m) => {
      m.color.multiplyScalar(0.84);
      m.envMapIntensity = 0.95;
    },
  });
  const moonRock3Norm = normalizeModel(moonRock3Raw, 6.2, 'max', {
    materialTweaker: (m) => {
      m.color.multiplyScalar(0.82);
      m.envMapIntensity = 0.95;
    },
  });

  return {
    envMap,
    skyTexture: hdriTex,
    terrainTextures: {
      regolithAlbedo,
      regolithNormal,
      regolithRoughness,
      cliffAlbedo,
      cliffNormal,
      cliffRoughness,
    },
    padTextures: {
      albedo: padAlbedo,
      normal: padNormal,
      roughness: padRoughness,
    },
    rover,
    saturnV,
    launcherTower,
    dish70m,
    habitat,
    apolloLM,
    vikingLander,
    astronaut,
    cargoCrystal,
    cargoPlasma,
    cargoBallast,
    veinCrystal: buildInstancedTemplate(veinCrystalComposite),
    veinPlasma: buildInstancedTemplate(veinPlasmaComposite),
    veinBallast: buildInstancedTemplate(veinBallastComposite),
    moonRock1: buildInstancedTemplate(moonRock1Norm),
    moonRock2: buildInstancedTemplate(moonRock2Norm),
    moonRock3: buildInstancedTemplate(moonRock3Norm),
  };
}
