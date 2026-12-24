import * as THREE from 'three';
import type { LoadedAssets, InstancedTemplate } from './assets';
import type { GameSimulation } from './physics';
import { MineralClass, mulberry32 } from './types';
import type { UpgradeId } from './upgrades';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

export const UPGRADE_DOCK_POS = { x: 11.5, z: 11.5, radius: 5.0 };

const MAX_PARTICLES = 560;
const MAX_VISUAL_SLOTS = 7;

// Positioned snugly above the rear RTG / equipment deck of the NASA Perseverance Rover
const SLOT_OFFSETS: [number, number, number][] = [
  [-0.58, 1.66, -0.58], // 0: rear-left
  [0.58, 1.66, -0.58],  // 1: rear-right
  [-0.58, 1.66, -1.36], // 2: aft-left
  [0.58, 1.66, -1.36],  // 3: aft-right
  [0.0, 2.26, -0.98],   // 4: top fragile crystal apex
  [-1.18, 1.48, -0.98], // 5: outboard magnetic pod L (rover_rack Lvl 1+)
  [1.18, 1.48, -0.98],  // 6: outboard magnetic pod R (rover_rack Lvl 2+)
];

function createInstanced(template: InstancedTemplate, count: number, castShadow = true): THREE.InstancedMesh {
  const mat = template.materials.length === 1 ? template.materials[0] : template.materials;
  const im = new THREE.InstancedMesh(template.geometry, mat, count);
  im.castShadow = castShadow;
  im.receiveShadow = true;
  im.frustumCulled = false;
  return im;
}

/**
 * Generates a soft circular radial-glow sprite texture so particles look like glowing embers/stardust
 * instead of harsh square pixels.
 */
function createSoftParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.28, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.62, 'rgba(255,255,255,0.22)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a clean holographic vertical-fade material for the glowing 3D Drive-In Upgrade Dock.
 */
function createDockHoloMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(0x22f2d4) },
      uOpacity: { value: 0.42 },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float fade = pow(1.0 - vUv.y, 2.1);
        float scan = 0.72 + 0.28 * sin(vUv.y * 38.0 - uTime * 5.2);
        float rim = smoothstep(0.14, 0.0, vUv.y) * 0.45;
        float alpha = (fade * scan + rim) * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

export class WorldScene {
  public readonly roverRoot = new THREE.Group();
  public readonly cargoPivot = new THREE.Group();
  private readonly cargoSlotNodes: THREE.Group[] = [];
  private readonly cargoMeshesBySlot: Record<MineralClass, THREE.Group>[] = [];

  private readonly outpostGroup = new THREE.Group();
  private readonly envGroup = new THREE.Group();
  private readonly droppedPool: Record<MineralClass, THREE.Group[]> = { C: [], P: [], B: [] };

  // InstancedMeshes for all 54 high-detail multi-part mineral geodes & metallic ore outcrops
  private readonly veinIM: Record<MineralClass, THREE.InstancedMesh>;
  private readonly veinIndexMap: Map<number, { cls: MineralClass; idx: number }> = new Map();

  // Diegetic rover visual attachments
  private readonly scoopArc: THREE.Mesh;
  private readonly plasmaPlumeL: THREE.Mesh;
  private readonly plasmaPlumeR: THREE.Mesh;
  private readonly rollWarningLight: THREE.PointLight;
  private readonly beaconLight: THREE.PointLight;
  private readonly beaconRing: THREE.Mesh;

  // High-detail NASA Outpost progressive modules & Saturn V Launch Rig
  public readonly rocketGroup = new THREE.Group();
  private readonly rocketMeshWrapper = new THREE.Group();
  private readonly rocketFlame: THREE.Mesh;
  private readonly rocketEngineLight: THREE.PointLight;
  private readonly launchBeam: THREE.Mesh;
  private readonly baseLauncherTower = new THREE.Group();
  private readonly baseCatapultBeacons = new THREE.Group();
  private readonly baseHabitat = new THREE.Group();
  private readonly baseApolloLM = new THREE.Group();
  private readonly baseVikingLander = new THREE.Group();
  private readonly baseAstro2 = new THREE.Group();
  private readonly baseDish2 = new THREE.Group();
  private readonly baseDish3 = new THREE.Group();

  // Glowing 3D Drive-In Upgrade Dock on the Base Plateau
  private readonly upgradeDockGroup = new THREE.Group();
  private readonly dockOuterRing: THREE.Mesh;
  private readonly dockInnerRing: THREE.Mesh;
  private readonly dockHoloMat: THREE.ShaderMaterial;
  private readonly dockLight: THREE.PointLight;

  public launchActive = false;
  public launchTime = 0;

  // Soft-sprite additive particle system
  private readonly particles: Particle[] = [];
  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particlePos: Float32Array;
  private readonly particleCol: Float32Array;
  private readonly particlePoints: THREE.Points;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpLeft = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();

  private assets: LoadedAssets;

  constructor(scene: THREE.Scene, assets: LoadedAssets) {
    this.assets = assets;

    // 1. Hero Vehicle: Real NASA Perseverance Rover (199k tris, 44 JPL textures, merged by material!)
    // Use assets.rover directly (only 1 rover exists) so any internal robotic-arm SkinnedMesh stays bound cleanly.
    const roverModel = assets.rover;
    roverModel.rotation.y = 0;
    this.roverRoot.add(roverModel);

    // Open rear magnetic cargo carrier pivot — tilts physically with roll pendulum phi!
    this.cargoPivot.position.set(0, 0.25, 0);
    this.roverRoot.add(this.cargoPivot);

    for (let s = 0; s < MAX_VISUAL_SLOTS; s++) {
      const slot = new THREE.Group();
      const [ox, oy, oz] = SLOT_OFFSETS[s];
      slot.position.set(ox, oy, oz);
      const cMesh = assets.cargoCrystal.clone(true);
      const pMesh = assets.cargoPlasma.clone(true);
      const bMesh = assets.cargoBallast.clone(true);
      cMesh.visible = false;
      pMesh.visible = false;
      bMesh.visible = false;
      slot.add(cMesh, pMesh, bMesh);
      this.cargoPivot.add(slot);
      this.cargoSlotNodes.push(slot);
      this.cargoMeshesBySlot.push({ C: cMesh, P: pMesh, B: bMesh });
    }

    // Diegetic kinetic scoop field arc strictly in front (+Z) of rover bumper
    const scoopGeo = new THREE.RingGeometry(2.5, 4.9, 36, 1, -Math.PI * 0.34, Math.PI * 0.68);
    scoopGeo.rotateX(-Math.PI / 2);
    scoopGeo.rotateY(-Math.PI / 2);
    const scoopMat = new THREE.MeshBasicMaterial({
      color: 0x35e8ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.scoopArc = new THREE.Mesh(scoopGeo, scoopMat);
    this.scoopArc.position.set(0, 0.55, 1.3);
    this.roverRoot.add(this.scoopArc);

    // Diegetic Plasma thruster exhaust plumes behind rear RTG deck (-Z)
    const plumeGeo = new THREE.ConeGeometry(0.32, 2.5, 12, 1, true);
    plumeGeo.rotateX(-Math.PI / 2);
    plumeGeo.translate(0, 0, -1.25);
    const plumeMat = new THREE.MeshBasicMaterial({
      color: 0x2df4ff,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.plasmaPlumeL = new THREE.Mesh(plumeGeo, plumeMat);
    this.plasmaPlumeL.position.set(-0.78, 1.1, -2.1);
    this.plasmaPlumeL.visible = false;
    this.plasmaPlumeR = new THREE.Mesh(plumeGeo, plumeMat);
    this.plasmaPlumeR.position.set(0.78, 1.1, -2.1);
    this.plasmaPlumeR.visible = false;
    this.roverRoot.add(this.plasmaPlumeL, this.plasmaPlumeR);

    // Rover forward headlights + roll-warning glow
    const headLight = new THREE.SpotLight(0xfff1d6, 115, 65, Math.PI * 0.28, 0.5, 1.35);
    headLight.position.set(0, 2.5, 1.65);
    headLight.target.position.set(0, 0.2, 22.0);
    this.roverRoot.add(headLight, headLight.target);

    this.rollWarningLight = new THREE.PointLight(0xff4422, 0, 12, 2);
    this.rollWarningLight.position.set(0, 3.6, -1.3);
    this.roverRoot.add(this.rollWarningLight);

    scene.add(this.roverRoot);

    // 2. Central NASA Evacuation Outpost + Saturn V + Glowing Upgrade Dock
    const {
      beaconLight,
      beaconRing,
      launchBeam,
      rocketFlame,
      rocketEngineLight,
      dockOuterRing,
      dockInnerRing,
      dockHoloMat,
      dockLight,
    } = this.buildEvacuationOutpost();
    this.beaconLight = beaconLight;
    this.beaconRing = beaconRing;
    this.launchBeam = launchBeam;
    this.rocketFlame = rocketFlame;
    this.rocketEngineLight = rocketEngineLight;
    this.dockOuterRing = dockOuterRing;
    this.dockInnerRing = dockInnerRing;
    this.dockHoloMat = dockHoloMat;
    this.dockLight = dockLight;
    scene.add(this.outpostGroup);

    // 3. InstancedMeshes for all 54 high-detail multi-part PBR mineral geodes
    this.veinIM = {
      C: createInstanced(assets.veinCrystal, 24),
      P: createInstanced(assets.veinPlasma, 24),
      B: createInstanced(assets.veinBallast, 24),
    };
    scene.add(this.veinIM.C, this.veinIM.P, this.veinIM.B);

    // 4. Pool of high-detail mineral GLBs for physically tumbling spilled/ejected cargo
    for (const cls of ['C', 'P', 'B'] as MineralClass[]) {
      const src =
        cls === 'C'
          ? assets.cargoCrystal
          : cls === 'P'
            ? assets.cargoPlasma
            : assets.cargoBallast;
      for (let i = 0; i < 8; i++) {
        const m = src.clone(true);
        m.visible = false;
        scene.add(m);
        this.droppedPool[cls].push(m);
      }
    }

    // 5. Soft radial-glow additive particle system (NO harsh square pixels!)
    this.particlePos = new Float32Array(MAX_PARTICLES * 3);
    this.particleCol = new Float32Array(MAX_PARTICLES * 3);
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePos, 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(this.particleCol, 3));
    const pMat = new THREE.PointsMaterial({
      size: 1.05,
      map: createSoftParticleTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      alphaTest: 0.01,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.particlePoints = new THREE.Points(this.particleGeo, pMat);
    this.particlePoints.frustumCulled = false;
    scene.add(this.particlePoints);
    scene.add(this.envGroup);
  }

  private buildEvacuationOutpost(): {
    beaconLight: THREE.PointLight;
    beaconRing: THREE.Mesh;
    launchBeam: THREE.Mesh;
    rocketFlame: THREE.Mesh;
    rocketEngineLight: THREE.PointLight;
    dockOuterRing: THREE.Mesh;
    dockInnerRing: THREE.Mesh;
    dockHoloMat: THREE.ShaderMaterial;
    dockLight: THREE.PointLight;
  } {
    const a = this.assets;

    // Industrial 16-sided metallic PBR landing pad deck (Poly Haven 1K metal_plate!)
    const padGeo = new THREE.CylinderGeometry(17.5, 19.6, 0.52, 16);
    const padMat = new THREE.MeshStandardMaterial({
      map: a.padTextures.albedo,
      normalMap: a.padTextures.normal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: a.padTextures.roughness,
      color: new THREE.Color(0x9ea8ba),
      metalness: 0.78,
      roughness: 0.44,
      envMapIntensity: 1.35,
    });
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.position.set(0, -0.14, 0);
    padMesh.receiveShadow = true;
    this.outpostGroup.add(padMesh);

    // Subtle dark brushed rim ring framing the metallic landing pad
    const rimGeo = new THREE.TorusGeometry(17.6, 0.32, 10, 32);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x3b4456,
      metalness: 0.85,
      roughness: 0.35,
    });
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.position.y = 0.14;
    this.outpostGroup.add(rimMesh);

    // NASA Mobile Launcher Gantry Tower (always present at Lvl 0 as launch scaffold!)
    this.baseLauncherTower.add(a.launcherTower.clone(true));
    this.baseLauncherTower.position.set(-20.5, 0, -15.4);
    this.baseLauncherTower.rotation.y = Math.PI * 0.25;
    this.outpostGroup.add(this.baseLauncherTower);

    // Real NASA Saturn V Moon Rocket standing right inside the launch tower!
    // Progressively builds as base_reactor goes 0 -> 1 -> 2 -> 3, then LAUNCHES into orbit!
    this.rocketMeshWrapper.add(a.saturnV.clone(true));
    this.rocketGroup.add(this.rocketMeshWrapper);

    // Rocket launch exhaust plume + intense fiery PointLight
    const rFlameGeo = new THREE.ConeGeometry(3.8, 28, 20, 1, true);
    rFlameGeo.rotateX(Math.PI);
    rFlameGeo.translate(0, -14, 0);
    const rFlameMat = new THREE.MeshBasicMaterial({
      color: 0xffb838,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rocketFlame = new THREE.Mesh(rFlameGeo, rFlameMat);
    rocketFlame.position.y = 0.8;
    rocketFlame.visible = false;
    this.rocketGroup.add(rocketFlame);

    const rocketEngineLight = new THREE.PointLight(0xff9c28, 0, 160, 1.2);
    rocketEngineLight.position.set(0, -1.5, 0);
    this.rocketGroup.add(rocketEngineLight);

    this.rocketGroup.position.set(-16.2, 0, -11.8);
    this.outpostGroup.add(this.rocketGroup);

    // Base Catapult Lvl 1+: sleek low-profile open-air electromagnetic launch pylons on pad edge
    // (NEVER obscures the camera!) + NASA Gold-Foil Apollo Lunar Module Lander on SW flank!
    const pylonBodyGeo = new THREE.CylinderGeometry(0.32, 0.56, 3.6, 8);
    const pylonBodyMat = new THREE.MeshStandardMaterial({
      color: 0x455066,
      metalness: 0.85,
      roughness: 0.3,
    });
    const pylonGlowGeo = new THREE.TorusGeometry(0.54, 0.08, 8, 20);
    pylonGlowGeo.rotateX(Math.PI / 2);
    const pylonGlowMat = new THREE.MeshBasicMaterial({ color: 0x32f4ff });
    const pylonCoords: [number, number][] = [
      [-15.8, -4.5],
      [-15.8, 4.5],
      [15.8, -4.5],
      [15.8, 4.5],
    ];
    for (const [px, pz] of pylonCoords) {
      const pGrp = new THREE.Group();
      const body = new THREE.Mesh(pylonBodyGeo, pylonBodyMat);
      body.position.y = 1.8;
      body.castShadow = true;
      const ring1 = new THREE.Mesh(pylonGlowGeo, pylonGlowMat);
      ring1.position.y = 2.6;
      const ring2 = new THREE.Mesh(pylonGlowGeo, pylonGlowMat);
      ring2.position.y = 3.2;
      pGrp.add(body, ring1, ring2);
      pGrp.position.set(px, 0.1, pz);
      this.baseCatapultBeacons.add(pGrp);
    }
    this.outpostGroup.add(this.baseCatapultBeacons);

    // Base Catapult Lvl 1+: Real NASA Gold-Foil Apollo Lunar Module Lander (SW pad flank!)
    this.baseApolloLM.add(a.apolloLM.clone(true));
    this.baseApolloLM.position.set(-18.5, 0, 14.0);
    this.baseApolloLM.rotation.y = Math.PI * 0.22;
    this.outpostGroup.add(this.baseApolloLM);

    // Base Catapult Lvl 2+: Real NASA Viking Planetary Science Lander (SE pad flank!)
    this.baseVikingLander.add(a.vikingLander.clone(true));
    this.baseVikingLander.position.set(21.2, 0, 8.2);
    this.baseVikingLander.rotation.y = -Math.PI * 0.45;
    this.outpostGroup.add(this.baseVikingLander);

    // Base Reactor Lvl 1+: Real NASA Pressurized Lunar Habitat Module (East-NE pad edge, unobstructed!)
    this.baseHabitat.add(a.habitat.clone(true));
    this.baseHabitat.position.set(19.5, 0, -8.5);
    this.baseHabitat.rotation.y = -Math.PI * 0.32;
    this.outpostGroup.add(this.baseHabitat);

    // Primary NASA 70-Meter Deep Space Network Dish (Lvl 0) + Extra Dishes (base_radar Lvl 1 & 2)
    const dish1 = a.dish70m.clone(true);
    dish1.position.set(-23.0, 0, 1.0);
    dish1.rotation.y = Math.PI * 0.35;
    this.outpostGroup.add(dish1);

    this.baseDish2.add(a.dish70m.clone(true));
    this.baseDish2.position.set(2.0, 0, -23.5);
    this.baseDish2.rotation.y = -Math.PI * 0.12;
    this.baseDish2.scale.setScalar(0.84);
    this.outpostGroup.add(this.baseDish2);

    this.baseDish3.add(a.dish70m.clone(true));
    this.baseDish3.position.set(17.5, 0, -22.0);
    this.baseDish3.rotation.y = -Math.PI * 0.45;
    this.baseDish3.scale.setScalar(0.76);
    this.outpostGroup.add(this.baseDish3);

    // Real NASA EMU Spacesuit Astronauts (Astronaut 1 stands beside the glowing Upgrade Dock!)
    const astro1 = a.astronaut.clone(true);
    astro1.position.set(15.8, 0.08, 9.6);
    astro1.rotation.y = -Math.PI * 0.68;
    this.outpostGroup.add(astro1);

    this.baseAstro2.add(a.astronaut.clone(true));
    this.baseAstro2.position.set(13.2, 0.08, -9.8);
    this.baseAstro2.rotation.y = -Math.PI * 0.72;
    this.outpostGroup.add(this.baseAstro2);

    // === GLOWING 3D DRIVE-IN UPGRADE DOCK ON BASE PLATEAU ===
    this.upgradeDockGroup.position.set(UPGRADE_DOCK_POS.x, 0.14, UPGRADE_DOCK_POS.z);

    const outerGeo = new THREE.TorusGeometry(UPGRADE_DOCK_POS.radius, 0.22, 14, 56);
    outerGeo.rotateX(Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x26f7d0,
      transparent: true,
      opacity: 0.92,
    });
    const dockOuterRing = new THREE.Mesh(outerGeo, outerMat);
    dockOuterRing.position.y = 0.2;
    this.upgradeDockGroup.add(dockOuterRing);

    const innerGeo = new THREE.TorusGeometry(UPGRADE_DOCK_POS.radius * 0.64, 0.13, 10, 6);
    innerGeo.rotateX(Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0x7affea,
      transparent: true,
      opacity: 0.85,
    });
    const dockInnerRing = new THREE.Mesh(innerGeo, innerMat);
    dockInnerRing.position.y = 0.3;
    this.upgradeDockGroup.add(dockInnerRing);

    // Crisp vertical-fade holographic energy curtain with scanlines!
    const wallGeo = new THREE.CylinderGeometry(
      UPGRADE_DOCK_POS.radius * 0.96,
      UPGRADE_DOCK_POS.radius,
      3.8,
      36,
      1,
      true
    );
    const dockHoloMat = createDockHoloMaterial();
    const dockHoloWall = new THREE.Mesh(wallGeo, dockHoloMat);
    dockHoloWall.position.y = 1.9;
    this.upgradeDockGroup.add(dockHoloWall);

    const discGeo = new THREE.CircleGeometry(UPGRADE_DOCK_POS.radius * 0.94, 36);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x14d4b8,
      transparent: true,
      opacity: 0.13,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const dockDisc = new THREE.Mesh(discGeo, discMat);
    dockDisc.position.y = 0.12;
    this.upgradeDockGroup.add(dockDisc);

    const dockLight = new THREE.PointLight(0x28ffd8, 62, 24, 1.5);
    dockLight.position.set(0, 3.2, 0);
    this.upgradeDockGroup.add(dockLight);

    this.outpostGroup.add(this.upgradeDockGroup);

    // Warm golden outpost floodlight + scalable ground dropoff ring
    const beaconLight = new THREE.PointLight(0xffbe55, 340, 145, 1.35);
    beaconLight.position.set(0, 22, 0);
    this.outpostGroup.add(beaconLight);

    const ringGeo = new THREE.TorusGeometry(15.6, 0.24, 12, 64);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffc857,
      transparent: true,
      opacity: 0.84,
    });
    const beaconRing = new THREE.Mesh(ringGeo, ringMat);
    beaconRing.position.y = 0.28;
    this.outpostGroup.add(beaconRing);

    // Tall vertical skyline guide beam over Saturn V pad (visible from 200m!)
    const beamGeo = new THREE.CylinderGeometry(0.55, 2.4, 120, 16, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffc24d,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const launchBeam = new THREE.Mesh(beamGeo, beamMat);
    launchBeam.position.set(-16.2, 60.0, -11.8);
    this.outpostGroup.add(launchBeam);

    return {
      beaconLight,
      beaconRing,
      launchBeam,
      rocketFlame,
      rocketEngineLight,
      dockOuterRing,
      dockInnerRing,
      dockHoloMat,
      dockLight,
    };
  }

  /**
   * Synchronizes the high-detail 3D NASA modules on the Outpost with purchased Base Upgrades!
   */
  public syncOutpostUpgrades(
    levels: Record<UpgradeId, number>,
    rampRadius: number,
    celebrateId?: UpgradeId
  ): void {
    const radar = levels.base_radar ?? 0;
    const cat = levels.base_catapult ?? 0;
    const react = levels.base_reactor ?? 0;

    this.baseDish2.visible = radar >= 1;
    this.baseDish3.visible = radar >= 2;

    this.baseCatapultBeacons.visible = cat >= 1;
    this.baseApolloLM.visible = cat >= 1;
    this.baseVikingLander.visible = cat >= 2;

    // Saturn V progressively emerges/builds on the launchpad from Lvl 0 -> 1 -> 2 -> 3!
    this.rocketMeshWrapper.visible = react >= 1;
    if (react === 1) {
      this.rocketMeshWrapper.scale.set(0.85, 0.48, 0.85);
    } else if (react === 2) {
      this.rocketMeshWrapper.scale.set(0.95, 0.78, 0.95);
    } else if (react >= 3) {
      this.rocketMeshWrapper.scale.set(1.0, 1.0, 1.0);
    }

    this.baseHabitat.visible = react >= 1;
    this.baseAstro2.visible = react >= 2;

    const ringScale = rampRadius / 16.0;
    this.beaconRing.scale.set(ringScale, 1, ringScale);

    const beamMat = this.launchBeam.material as THREE.MeshBasicMaterial;
    beamMat.opacity = react >= 3 ? 0.24 : 0.09;

    if (celebrateId) {
      if (celebrateId === 'base_reactor') {
        this.spawnBurst(-16.2, 12 + react * 6, -11.8, 55, 16, [1.0, 0.84, 0.28]);
      } else if (celebrateId === 'base_catapult') {
        this.spawnBurst(-18.5, 5, 14, 34, 12, [0.25, 0.94, 1.0]);
        this.spawnBurst(15.8, 4, 0, 28, 10, [1.0, 0.85, 0.25]);
      } else if (celebrateId === 'base_radar') {
        this.spawnBurst(4.5, 6, -23, 36, 12, [0.35, 0.9, 1.0]);
      } else {
        this.spawnBurst(
          this.roverRoot.position.x,
          this.roverRoot.position.y + 2.4,
          this.roverRoot.position.z,
          30,
          10,
          [1.0, 0.85, 0.32]
        );
      }
    }
  }

  public startRocketLaunch(): void {
    this.launchActive = true;
    this.launchTime = 0;
    this.rocketMeshWrapper.visible = true;
    this.rocketMeshWrapper.scale.set(1, 1, 1);
    this.rocketGroup.position.set(-16.2, 0, -11.8);
    this.rocketFlame.visible = true;
    this.rocketEngineLight.intensity = 700;
    this.launchBeam.visible = false;
    this.spawnBurst(-16.2, 1.5, -11.8, 90, 26, [1.0, 0.72, 0.18]);
  }

  public resetRocketPose(): void {
    this.launchActive = false;
    this.launchTime = 0;
    this.rocketGroup.position.set(-16.2, 0, -11.8);
    this.rocketGroup.rotation.set(0, 0, 0);
    this.rocketFlame.visible = false;
    this.rocketEngineLight.intensity = 0;
    this.launchBeam.visible = true;
  }

  public updateRocketLaunch(dt: number, camera: THREE.PerspectiveCamera): boolean {
    if (!this.launchActive) return false;
    this.launchTime += dt;
    const t = this.launchTime;

    const liftT = Math.max(0, t - 1.1);
    const altitude = 2.8 * liftT * liftT + 0.95 * liftT * liftT * liftT;
    const padJitter = t < 2.2 ? (Math.random() - 0.5) * 0.25 : 0;

    this.rocketGroup.position.set(-16.2 + padJitter, altitude, -11.8 + padJitter);

    const flameLen = 0.85 + Math.min(2.6, t * 0.72) + 0.3 * Math.sin(t * 48);
    this.rocketFlame.scale.set(
      1.0 + 0.12 * Math.sin(t * 36),
      flameLen,
      1.0 + 0.12 * Math.cos(t * 36)
    );
    this.rocketEngineLight.intensity = 580 + 240 * Math.sin(t * 30);

    if (altitude < 170) {
      for (let k = 0; k < 5; k++) {
        this.spawnParticle(
          -16.2 + (Math.random() - 0.5) * 4.0,
          Math.max(0.6, altitude + 0.5),
          -11.8 + (Math.random() - 0.5) * 4.0,
          (Math.random() - 0.5) * (altitude < 16 ? 26 : 9),
          altitude < 16 ? 2 + Math.random() * 6 : -15 - Math.random() * 8,
          (Math.random() - 0.5) * (altitude < 16 ? 26 : 9),
          1.0 + Math.random() * 0.55,
          k === 0 ? [1.0, 0.94, 0.6] : [1.0, 0.48, 0.14]
        );
      }
    }

    const camAng = 0.55 + t * 0.12;
    const camR = 54 + Math.min(30, liftT * 4.5);
    const shake = t < 3.6 ? (Math.random() - 0.5) * 0.45 * Math.max(0, 1 - liftT / 3.0) : 0;
    camera.position.set(
      -16.2 + Math.sin(camAng) * camR + shake,
      9.0 + Math.min(26, altitude * 0.18) + shake,
      -11.8 + Math.cos(camAng) * camR
    );
    camera.lookAt(-16.2, Math.min(185, altitude + 14.0), -11.8);

    this.updateParticles(Math.min(dt, 0.05));
    return t >= 6.2;
  }

  /**
   * Scatters real Poly Haven photoscanned 1K PBR Lunar Boulders via InstancedMesh!
   */
  public rebuildEnvironment(sim: GameSimulation): void {
    while (this.envGroup.children.length > 0) {
      const child = this.envGroup.children.pop()!;
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
    }

    const rng = mulberry32(sim.seed * 4999 + 97);
    const layers: {
      tpl: InstancedTemplate;
      count: number;
      minR: number;
      maxR: number;
      sMin: number;
      sMax: number;
      sink: number;
      castShadow: boolean;
    }[] = [
      // Real Poly Haven photoscanned volcanic moon boulders (varied scale tiers, no blocky craters!)
      { tpl: this.assets.moonRock2, count: 95, minR: 36, maxR: 212, sMin: 0.55, sMax: 1.85, sink: 0.45, castShadow: true },
      { tpl: this.assets.moonRock3, count: 75, minR: 38, maxR: 212, sMin: 0.55, sMax: 1.75, sink: 0.45, castShadow: true },
      { tpl: this.assets.moonRock1, count: 20, minR: 54, maxR: 215, sMin: 0.95, sMax: 2.15, sink: 0.6, castShadow: true },
      // Fine lunar scree scatter (cheap non-shadowing small volcanic rocks)
      { tpl: this.assets.moonRock2, count: 65, minR: 34, maxR: 185, sMin: 0.22, sMax: 0.48, sink: 0.25, castShadow: false },
    ];

    const upVec = new THREE.Vector3(0, 1, 0);
    const norm = new THREE.Vector3();
    const qAlign = new THREE.Quaternion();
    const qSpin = new THREE.Quaternion();

    for (const layer of layers) {
      const im = createInstanced(layer.tpl, layer.count, layer.castShadow);
      let placed = 0;
      let attempts = 0;
      while (placed < layer.count && attempts < layer.count * 6) {
        attempts++;
        const ang = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * (layer.maxR - layer.minR) + layer.minR;
        const x = r * Math.cos(ang);
        const z = r * Math.sin(ang);

        let tooClose = false;
        for (let i = 0; i < sim.veins.length; i++) {
          const v = sim.veins[i];
          if (Math.hypot(v.x - x, v.z - z) < 10.0) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        const { h, gx, gz } = sim.terrain.sample(x, z);
        norm.set(-gx, 1, -gz).normalize();
        qAlign.setFromUnitVectors(upVec, norm);
        qSpin.setFromAxisAngle(upVec, rng() * Math.PI * 2);

        const s = layer.sMin + rng() * (layer.sMax - layer.sMin);
        this.dummy.position.set(x, h - layer.sink * s, z);
        this.dummy.quaternion.copy(qAlign).multiply(qSpin);
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        im.setMatrixAt(placed, this.dummy.matrix);
        placed++;
      }
      im.count = placed;
      im.instanceMatrix.needsUpdate = true;
      this.envGroup.add(im);
    }

    this.veinIndexMap.clear();
    const counters: Record<MineralClass, number> = { C: 0, P: 0, B: 0 };
    for (const v of sim.veins) {
      const idx = counters[v.cls]++;
      this.veinIndexMap.set(v.id, { cls: v.cls, idx });
    }
    this.veinIM.C.count = counters.C;
    this.veinIM.P.count = counters.P;
    this.veinIM.B.count = counters.B;
  }

  public sync(sim: GameSimulation, frameDt: number, canUpgrade = false, clockSec?: number): void {
    // 1. Align NASA Perseverance chassis 100.00% accurately to physics yaw & sloped terrain tangent
    const { gx, gz } = sim.terrain.sample(sim.x, sim.z);
    this.tmpUp.set(-gx, 1, -gz).normalize();
    const rawFwdX = Math.sin(sim.yaw);
    const rawFwdZ = Math.cos(sim.yaw);
    this.tmpFwd.set(rawFwdX, gx * rawFwdX + gz * rawFwdZ, rawFwdZ).normalize();
    this.tmpLeft.crossVectors(this.tmpUp, this.tmpFwd).normalize();

    this.tmpMat.makeBasis(this.tmpLeft, this.tmpUp, this.tmpFwd);
    this.tmpQuat.setFromRotationMatrix(this.tmpMat);

    const nB = sim.countClass('B');
    const nP = sim.countClass('P');
    const suspDrop = Math.min(0.24, nB * 0.08);
    this.roverRoot.position.set(sim.x, sim.y - suspDrop, sim.z);
    this.roverRoot.quaternion.copy(this.tmpQuat);

    // 2. Diegetic roll pendulum tilt on the open rear cargo rack + vibration warning
    const absPhi = Math.abs(sim.phi);
    const jitter = absPhi > 0.65 ? Math.sin(sim.simTime * 42) * (absPhi - 0.65) * 0.16 : 0;
    this.cargoPivot.rotation.z = -sim.phi * 0.42 + jitter;

    for (let s = 0; s < MAX_VISUAL_SLOTS; s++) {
      const item = sim.cargo[s];
      const set = this.cargoMeshesBySlot[s];
      set.C.visible = item?.cls === 'C';
      set.P.visible = item?.cls === 'P';
      set.B.visible = item?.cls === 'B';
      if (item) {
        const pulse = item.cls === 'P' ? 1.0 + 0.08 * Math.sin(sim.simTime * 11 + s) : 1.0;
        this.cargoSlotNodes[s].scale.setScalar(pulse);
      }
    }

    if (absPhi > 0.62 && sim.countClass('C') > 0) {
      const warn = Math.min(1, (absPhi - 0.62) / 0.35);
      this.rollWarningLight.intensity = warn * (24 + 14 * Math.sin(sim.simTime * 24));
    } else {
      this.rollWarningLight.intensity = 0;
    }

    // Diegetic Plasma exhaust plumes
    const showPlume = (nP > 0 || sim.catapultTimer > 0) && sim.speed > 2.5;
    this.plasmaPlumeL.visible = showPlume;
    this.plasmaPlumeR.visible = showPlume;
    if (showPlume) {
      const len =
        (0.75 + nP * 0.45 + (sim.shiftTimer > 0 ? 0.65 : 0) + (sim.catapultTimer > 0 ? 1.1 : 0)) *
        (0.85 + 0.25 * Math.sin(sim.simTime * 35));
      this.plasmaPlumeL.scale.set(1, 1, len);
      this.plasmaPlumeR.scale.set(1, 1, len);
    }

    // Diegetic Shift kinetic scoop field arc
    const scoopMat = this.scoopArc.material as THREE.MeshBasicMaterial;
    if (sim.shiftTimer > 0) {
      const t = sim.shiftTimer / 0.85;
      scoopMat.opacity = 0.28 * Math.sin(t * Math.PI);
      this.scoopArc.scale.setScalar(0.92 + (1 - t) * 0.24);
    } else {
      scoopMat.opacity = 0;
    }

    // Central beacon & glowing holographic 3D Upgrade Dock animations
    const animT = clockSec ?? sim.simTime;
    this.beaconLight.intensity = 290 + 65 * Math.sin(animT * 3.2);
    const ringBase = sim.mods.rampRadius / 16.0;
    const ringPulse = ringBase * (1.0 + 0.015 * Math.sin(animT * 4.0));
    this.beaconRing.scale.set(ringPulse, 1, ringPulse);

    const dockPulse = 0.5 + 0.5 * Math.sin(animT * (canUpgrade ? 6.5 : 3.0));
    this.dockInnerRing.rotation.y = animT * (canUpgrade ? 1.5 : 0.65);
    this.dockOuterRing.scale.setScalar(1.0 + 0.03 * dockPulse);
    this.dockHoloMat.uniforms.uTime.value = animT;
    const oMat = this.dockOuterRing.material as THREE.MeshBasicMaterial;
    const iMat = this.dockInnerRing.material as THREE.MeshBasicMaterial;
    if (canUpgrade) {
      oMat.color.setHex(0x4dff9e);
      iMat.color.setHex(0xffe066);
      (this.dockHoloMat.uniforms.uColor.value as THREE.Color).setHex(0x38ffaa);
      this.dockHoloMat.uniforms.uOpacity.value = 0.44 + 0.16 * dockPulse;
      this.dockLight.color.setHex(0x4dff9e);
      this.dockLight.intensity = 82 + 45 * dockPulse;
      if (Math.random() < 0.24) {
        const a = Math.random() * Math.PI * 2;
        const r = UPGRADE_DOCK_POS.radius * (0.68 + Math.random() * 0.3);
        this.spawnParticle(
          UPGRADE_DOCK_POS.x + Math.cos(a) * r,
          0.35,
          UPGRADE_DOCK_POS.z + Math.sin(a) * r,
          0,
          3.4 + Math.random() * 2.2,
          0,
          0.9,
          [0.35, 1.0, 0.72]
        );
      }
    } else {
      oMat.color.setHex(0x26f7d0);
      iMat.color.setHex(0x7affea);
      (this.dockHoloMat.uniforms.uColor.value as THREE.Color).setHex(0x22e8d0);
      this.dockHoloMat.uniforms.uOpacity.value = 0.28 + 0.08 * dockPulse;
      this.dockLight.color.setHex(0x28ffd8);
      this.dockLight.intensity = 52 + 18 * dockPulse;
    }

    // 3. Update 54 high-detail multi-part instanced mineral geodes
    const upAxis = new THREE.Vector3(0, 1, 0);
    const vNorm = new THREE.Vector3();
    const qAlign = new THREE.Quaternion();
    const qSpin = new THREE.Quaternion();

    for (let i = 0; i < sim.veins.length; i++) {
      const v = sim.veins[i];
      const slot = this.veinIndexMap.get(v.id);
      if (!slot) continue;

      if (v.respawn > 0) {
        this.dummy.position.set(v.x, v.y - 25, v.z);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.veinIM[slot.cls].setMatrixAt(slot.idx, this.dummy.matrix);
        continue;
      }

      const { gx: vgx, gz: vgz } = sim.terrain.sample(v.x, v.z);
      vNorm.set(-vgx, 1, -vgz).normalize();
      qAlign.setFromUnitVectors(upAxis, vNorm);
      qSpin.setFromAxisAngle(upAxis, v.yaw);

      // Keep multi-spire crystal clusters proudly emerging out of their volcanic collars
      const emerge = 0.56 + 0.48 * v.revealStrength;
      const shake = v.extractProgress > 0 ? Math.sin(sim.simTime * 55) * 0.25 * v.extractProgress : 0;
      const sinkY = (1.0 - emerge) * 0.72;
      const sc = v.scale * (0.76 + 0.34 * emerge);

      this.dummy.position.set(v.x + shake, v.y - sinkY, v.z + shake);
      this.dummy.quaternion.copy(qAlign).multiply(qSpin);
      this.dummy.scale.setScalar(sc);
      this.dummy.updateMatrix();
      this.veinIM[slot.cls].setMatrixAt(slot.idx, this.dummy.matrix);
    }
    this.veinIM.C.instanceMatrix.needsUpdate = true;
    this.veinIM.P.instanceMatrix.needsUpdate = true;
    this.veinIM.B.instanceMatrix.needsUpdate = true;

    // 4. Sync physically tumbling dropped/ejected cargo chunks
    const usedCount: Record<MineralClass, number> = { C: 0, P: 0, B: 0 };
    for (let i = 0; i < sim.dropped.length; i++) {
      const d = sim.dropped[i];
      const pool = this.droppedPool[d.cls];
      const idx = usedCount[d.cls]++;
      if (idx < pool.length) {
        const node = pool[idx];
        node.visible = true;
        node.position.set(d.x, d.y, d.z);
        node.rotation.set(d.rotX, 0, d.rotZ);
        const fade = Math.min(1, d.life);
        node.scale.setScalar(1.35 * fade);
      }
    }
    for (const cls of ['C', 'P', 'B'] as MineralClass[]) {
      const pool = this.droppedPool[cls];
      for (let i = usedCount[cls]; i < pool.length; i++) {
        pool[i].visible = false;
      }
    }

    // 5. Consume simulation events -> soft luminous particle bursts
    while (sim.events.length > 0) {
      const ev = sim.events.pop()!;
      if (ev.type === 'shatter' || ev.type === 'pickup') {
        const col =
          ev.cls === 'C'
            ? [1.0, 0.82, 0.22]
            : ev.cls === 'P'
              ? [0.18, 0.96, 1.0]
              : [0.55, 0.65, 1.0];
        this.spawnBurst(ev.x, ev.y + 1.4, ev.z, ev.type === 'shatter' ? 32 : 18, 12, col);
      } else if (ev.type === 'spill' || ev.type === 'eject') {
        const col = ev.type === 'eject' ? [0.2, 0.95, 1.0] : [1.0, 0.35, 0.15];
        this.spawnBurst(ev.x, ev.y + 2.2, ev.z, 24, 12, col);
      } else if (ev.type === 'deliver') {
        this.spawnBurst(ev.x, ev.y + 2.5, ev.z, ev.hotDrop ? 48 : 30, 16, [1.0, 0.85, 0.3]);
      }
    }

    if (sim.speed > 5.0 && Math.random() < 0.65) {
      const fx = Math.sin(sim.yaw);
      const fz = Math.cos(sim.yaw);
      const col = nP > 0 ? [0.25, 0.92, 1.0] : [0.62, 0.58, 0.55];
      this.spawnParticle(
        sim.x - fx * 2.1 + (Math.random() - 0.5) * 1.6,
        sim.y + 0.45,
        sim.z - fz * 2.1 + (Math.random() - 0.5) * 1.6,
        -fx * 3 + (Math.random() - 0.5) * 2.5,
        1.8 + Math.random() * 2.2,
        -fz * 3 + (Math.random() - 0.5) * 2.5,
        0.55,
        col
      );
    }

    this.updateParticles(Math.min(frameDt, 0.05));
  }

  private spawnBurst(x: number, y: number, z: number, count: number, speed: number, col: number[]): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.35 + Math.random() * 0.75) * speed;
      this.spawnParticle(
        x,
        y,
        z,
        Math.cos(ang) * spd,
        3.5 + Math.random() * speed * 0.75,
        Math.sin(ang) * spd,
        0.6 + Math.random() * 0.55,
        col
      );
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    col: number[]
  ): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      life,
      maxLife: life,
      size: 1,
      r: col[0],
      g: col[1],
      b: col[2],
    });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= 14.0 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      const o = i * 3;
      if (p) {
        const a = Math.max(0, p.life / p.maxLife);
        this.particlePos[o] = p.x;
        this.particlePos[o + 1] = p.y;
        this.particlePos[o + 2] = p.z;
        this.particleCol[o] = p.r * a;
        this.particleCol[o + 1] = p.g * a;
        this.particleCol[o + 2] = p.b * a;
      } else {
        this.particlePos[o] = 0;
        this.particlePos[o + 1] = -9999;
        this.particlePos[o + 2] = 0;
        this.particleCol[o] = 0;
        this.particleCol[o + 1] = 0;
        this.particleCol[o + 2] = 0;
      }
    }
    (this.particleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
}
