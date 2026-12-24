import * as THREE from 'three';
import './style.css';
import { loadAllAssets } from './assets';
import { AlienTerrainMesh } from './terrain';
import { GameSimulation, TelemetryEvent } from './physics';
import { UPGRADE_DOCK_POS, WorldScene } from './world';
import { SpaceAudioEngine, type MusicMood } from './audio';
import { ICONS, getUpgradeIconSvg } from './icons';
import type { InputState } from './types';
import {
  UPGRADE_DEFS,
  UpgradeCategory,
  UpgradeId,
  buyUpgrade,
  canAfford,
  defaultProgression,
  hasAnyAffordableUpgrade,
  isRocketReady,
  loadProgression,
  saveProgression,
} from './upgrades';

declare global {
  interface Window {
    __LUNAR_ROVER__?: {
      sim: GameSimulation;
      world: WorldScene;
      terrain: AlienTerrainMesh;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      startGame: () => void;
      toggleMenu: (open?: boolean) => void;
      selectTab: (tab: UpgradeCategory) => void;
      grantResources: (c: number, p: number, b: number) => void;
      buyUpgrade: (id: UpgradeId) => boolean;
      launchRocket: () => void;
      finishShiftNow: () => void;
      toggleMute: () => boolean;
      triggerScan: () => void;
      triggerShift: () => void;
      setTestPose: (x: number, z: number, yawRad: number) => void;
      getStats: () => Record<string, unknown>;
    };
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('app') as HTMLCanvasElement;
  const loaderEl = document.getElementById('loader')!;
  const hudEl = document.getElementById('hud')!;
  const menuOverlayEl = document.getElementById('menu-overlay')!;

  const menuRunPillEl = document.getElementById('menu-run-pill')!;
  const missionDotsEl = document.getElementById('mission-dots')!;
  const bankCEl = document.getElementById('bank-c')!;
  const bankPEl = document.getElementById('bank-p')!;
  const bankBEl = document.getElementById('bank-b')!;
  const tabBaseEl = document.getElementById('tab-base')!;
  const tabRoverEl = document.getElementById('tab-rover')!;
  const upgradeListEl = document.getElementById('upgrade-list')!;
  const btnLaunch = document.getElementById('btn-launch')!;
  const btnPlay = document.getElementById('btn-play')!;
  const btnMenuRestart = document.getElementById('btn-menu-restart')!;
  const btnMenu = document.getElementById('btn-menu')!;
  const btnMuteHud = document.getElementById('btn-mute-hud')!;
  const btnMuteMenu = document.getElementById('btn-mute-menu')!;

  const timerEl = document.getElementById('hud-timer')!;
  const timerFillEl = document.getElementById('hud-timer-fill')!;
  const shiftLabelEl = document.getElementById('hud-shift-label')!;
  const timerChipEl = document.getElementById('timer-chip')!;
  const scoreEl = document.getElementById('hud-score')!;
  const goalMiniEl = document.getElementById('hud-goal-mini')!;
  const hudBankMiniEl = document.getElementById('hud-bank-mini')!;
  const cargoSlotsEl = document.getElementById('hud-cargo-slots')!;
  const perksEl = document.getElementById('hud-perks')!;
  const rollNeedleEl = document.getElementById('hud-roll-needle')!;
  const baseArrowEl = document.getElementById('hud-base-arrow')!;
  const baseDistEl = document.getElementById('hud-base-dist')!;
  const toastFeedEl = document.getElementById('toast-feed')!;

  const keyWasdEl = document.getElementById('key-wasd')!;
  const keySpaceEl = document.getElementById('key-space')!;
  const keyShiftEl = document.getElementById('key-shift')!;
  const keyEjectEl = document.getElementById('key-eject')!;

  const endOverlayEl = document.getElementById('end-overlay')!;
  const endShiftBadgeEl = document.getElementById('end-shift-badge')!;
  const endMinedEl = document.getElementById('end-mined')!;
  const endLostEl = document.getElementById('end-lost')!;
  const endMissionDotsEl = document.getElementById('end-mission-dots')!;
  const endCalloutEl = document.getElementById('end-callout')!;
  const endStatsEl = document.getElementById('end-stats')!;
  const btnEndHangar = document.getElementById('btn-end-hangar')!;
  const btnRestart = document.getElementById('btn-restart')!;

  const victoryOverlayEl = document.getElementById('victory-overlay')!;
  const victoryMinedEl = document.getElementById('victory-mined')!;
  const victoryStatsEl = document.getElementById('victory-stats')!;
  const btnVictoryContinue = document.getElementById('btn-victory-continue')!;
  const btnVictoryReset = document.getElementById('btn-victory-reset')!;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0b101d, 0.0028);

  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / window.innerHeight,
    0.5,
    650
  );

  // Real Public Domain NASA + Poly Haven CC0 360-deg night sky HDRI + PBR textures + HD GLB models
  const assets = await loadAllAssets(renderer);
  scene.environment = assets.envMap;
  scene.background = assets.skyTexture;
  scene.backgroundBlurriness = 0;
  scene.backgroundIntensity = 0.35;

  const sunLight = new THREE.DirectionalLight(0xdce8ff, 2.75);
  sunLight.position.set(140, 42, -90);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 360;
  const shadowSpan = 110;
  sunLight.shadow.camera.left = -shadowSpan;
  sunLight.shadow.camera.right = shadowSpan;
  sunLight.shadow.camera.top = shadowSpan;
  sunLight.shadow.camera.bottom = -shadowSpan;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight, sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x4b6899, 0x1a1c28, 0.65);
  scene.add(hemiLight);

  // Persistent progression (Outpost stockpile C/P/B + Base & Rover upgrades)
  const progression = loadProgression();
  const sim = new GameSimulation(101, progression);
  const terrainMesh = new AlienTerrainMesh(sim.terrain, assets.terrainTextures);
  scene.add(terrainMesh.mesh);

  const world = new WorldScene(scene, assets);
  world.rebuildEnvironment(sim);
  world.syncOutpostUpgrades(progression.levels, sim.mods.rampRadius);
  world.sync(sim, 1 / 60);

  // Inject crisp aerospace SVG brand emblem & mineral vault glyphs
  document.getElementById('brand-emblem')!.innerHTML = ICONS.brand;
  document.getElementById('res-icon-c')!.innerHTML = ICONS.crystal;
  document.getElementById('res-icon-p')!.innerHTML = ICONS.plasma;
  document.getElementById('res-icon-b')!.innerHTML = ICONS.ballast;
  document.getElementById('launch-btn-ico')!.innerHTML = ICONS.rocket;

  // Generative Cosmic Exploration Music + Adaptive Audio Engine (auto-unlocks on first gesture)
  const audio = new SpaceAudioEngine();
  function syncMuteButtons(): void {
    const svg = audio.isMuted() ? ICONS.soundOff : ICONS.soundOn;
    btnMuteHud.innerHTML = svg;
    btnMuteMenu.innerHTML = svg;
  }
  syncMuteButtons();

  const unlockAudioOnce = (): void => {
    audio.unlock();
  };
  window.addEventListener('pointerdown', unlockAudioOnce, { once: true });
  window.addEventListener('keydown', unlockAudioOnce, { once: true });

  btnMuteHud.addEventListener('click', () => {
    audio.toggleMute();
    syncMuteButtons();
  });
  btnMuteMenu.addEventListener('click', () => {
    audio.toggleMute();
    syncMuteButtons();
  });

  let hasStarted = false;
  let menuOpen = true;
  let activeTab: UpgradeCategory = 'base';
  let previewAngle = 0.52;
  let launchingRocket = false;
  let dockExitLock = false; // prevents instant re-open when driving off the glowing upgrade pad
  let uiClockSec = 0;

  const input: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    scanPressed: false,
    shiftPressed: false,
    shiftHeld: false,
  };

  function clearInputs(): void {
    input.forward = false;
    input.backward = false;
    input.left = false;
    input.right = false;
    input.scanPressed = false;
    input.shiftPressed = false;
    input.shiftHeld = false;
  }

  function showToast(
    text: string,
    variant: 'default' | 'gold' | 'cyan' | 'violet' | 'danger' = 'default'
  ): void {
    const last = toastFeedEl.lastElementChild;
    if (last && last.textContent === text) return;
    const el = document.createElement('div');
    el.className = variant === 'default' ? 'toast' : `toast toast-${variant}`;
    el.textContent = text;
    toastFeedEl.appendChild(el);
    while (toastFeedEl.children.length > 2) {
      toastFeedEl.removeChild(toastFeedEl.firstChild!);
    }
    setTimeout(() => {
      el.remove();
    }, 2100);
  }

  function handleUiEvent(ev: TelemetryEvent): void {
    if (ev.type === 'scan' && ev.amount === -25) {
      showToast('До конца смены 25 с — успей довезти груз на базу!', 'danger');
    } else if (ev.type === 'scan') {
      audio.playScan();
      showToast(`Сейсмо-скан (${Math.round(sim.mods.scanRange)}м)`, 'cyan');
    } else if (ev.type === 'auto_scan') {
      audio.playScan();
      showToast('АВТО-ИМПУЛЬС РАДАРА БАЗЫ', 'cyan');
    } else if (ev.type === 'shatter' || ev.type === 'pickup') {
      if (ev.cls) audio.playPickup(ev.cls, ev.type === 'shatter');
      const ram = ev.type === 'shatter' ? ' · ТАРАН!' : '';
      if (ev.cls === 'C') showToast(`+ Кристалл (${ev.amount ?? 0})${ram}`, 'gold');
      else if (ev.cls === 'P') showToast(`+ Плазма · ФОРСАЖ${ram}`, 'cyan');
      else if (ev.cls === 'B') showToast(`+ Плотняк · ЯКОРЬ${ram}`, 'violet');
    } else if (ev.type === 'spill') {
      audio.playSpillOrEject(false);
      showToast('Срыв Кристалла! Возьми B или жми S+Shift', 'danger');
    } else if (ev.type === 'eject') {
      audio.playSpillOrEject(true);
      showToast('Сброс Плазмы — крен погашен', 'cyan');
    } else if (ev.type === 'deliver') {
      audio.playDeliver(Boolean(ev.hotDrop));
      const bag = ev.deliveredBag;
      const parts: string[] = [];
      if (bag?.C) parts.push(`+${bag.C}C`);
      if (bag?.P) parts.push(`+${bag.P}P`);
      if (bag?.B) parts.push(`+${bag.B}B`);
      const hot = ev.hotDrop ? ' · HOT-DROP!' : '';
      const cat = sim.mods.catapultSpeedBoost > 0 ? ' · КАТАПУЛЬТА' : '';
      const upgHint = hasAnyAffordableUpgrade(progression) ? ' · ДОСТУПЕН АПГРЕЙД В ДОКЕ' : '';
      showToast(`+${ev.amount ?? 0} (${parts.join(' ')})${hot}${cat}${upgHint}`, 'gold');
    }
  }

  function renderMissionDotsHtml(): string {
    const rLvl = progression.levels.base_reactor;
    const radLvl = progression.levels.base_radar;
    const catLvl = progression.levels.base_catapult;
    return [
      `<span class="m-pill ${radLvl >= 1 ? 'done' : ''}">${ICONS.radar}<span>${Math.min(1, radLvl)}/1</span></span>`,
      `<span class="m-pill ${catLvl >= 1 ? 'done' : ''}">${ICONS.catapult}<span>${Math.min(1, catLvl)}/1</span></span>`,
      `<span class="m-pill ${rLvl >= 3 ? 'done' : ''}">${ICONS.rocket}<span>${rLvl}/3</span></span>`,
    ].join('');
  }

  function renderHangarUI(): void {
    const shiftNum = progression.totalRuns + 1;
    menuRunPillEl.textContent = `СМЕНА #${shiftNum}`;
    bankCEl.textContent = String(progression.bank.C);
    bankPEl.textContent = String(progression.bank.P);
    bankBEl.textContent = String(progression.bank.B);

    missionDotsEl.innerHTML = renderMissionDotsHtml();

    btnLaunch.classList.toggle('hidden', !isRocketReady(progression));

    tabBaseEl.classList.toggle('active', activeTab === 'base');
    tabRoverEl.classList.toggle('active', activeTab === 'rover');

    const items = UPGRADE_DEFS.filter((u) => u.category === activeTab);
    upgradeListEl.innerHTML = '';

    for (const def of items) {
      const lvl = progression.levels[def.id] ?? 0;
      const maxed = lvl >= def.maxLevel;
      const affordable = !maxed && canAfford(progression.bank, def.costs[lvl]);
      const card = document.createElement('div');
      card.className = maxed
        ? 'upg-card maxed'
        : affordable
          ? 'upg-card affordable'
          : 'upg-card';

      const pipsHtml = Array.from({ length: def.maxLevel })
        .map((_, idx) => `<span class="pip ${idx < lvl ? 'filled' : ''}"></span>`)
        .join('');

      const nextStat = maxed ? def.tierLabels[def.maxLevel] : def.tierLabels[lvl + 1];

      const leftWrap = document.createElement('div');
      leftWrap.className = 'upg-left';
      leftWrap.innerHTML = `
        <div class="upg-ico-box">${getUpgradeIconSvg(def.id)}</div>
        <div class="upg-info">
          <div class="upg-top">
            <span>${def.name}</span>
            <div class="upg-pips">${pipsHtml}</div>
          </div>
          <div class="upg-stat">${maxed ? 'МАКС · ' : '→ '}${nextStat}</div>
        </div>
      `;
      card.appendChild(leftWrap);

      if (maxed) {
        const tag = document.createElement('span');
        tag.className = 'upg-max-tag';
        tag.textContent = 'ГОТОВО';
        card.appendChild(tag);
      } else {
        const cost = def.costs[lvl];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'upg-buy';
        btn.disabled = !affordable;
        const costHtml: string[] = [];
        if (cost.C > 0) costHtml.push(`<span class="cost-c">${cost.C}C</span>`);
        if (cost.P > 0) costHtml.push(`<span class="cost-p">${cost.P}P</span>`);
        if (cost.B > 0) costHtml.push(`<span class="cost-b">${cost.B}B</span>`);
        btn.innerHTML = costHtml.join(' ');
        btn.addEventListener('click', () => handleBuyUpgrade(def.id));
        card.appendChild(btn);
      }

      upgradeListEl.appendChild(card);
    }
  }

  function handleBuyUpgrade(id: UpgradeId): boolean {
    if (!buyUpgrade(progression, id)) return false;
    audio.unlock();
    audio.playUpgrade();
    sim.syncModifiers();
    world.syncOutpostUpgrades(progression.levels, sim.mods.rampRadius, id);
    renderHangarUI();
    return true;
  }

  function triggerRocketLaunch(): void {
    if (launchingRocket) return;
    launchingRocket = true;
    menuOpen = false;
    menuOverlayEl.classList.add('hidden');
    endOverlayEl.classList.add('hidden');
    hudEl.classList.add('hidden');
    victoryOverlayEl.classList.add('hidden');
    clearInputs();
    progression.launched = true;
    saveProgression(progression);
    world.startRocketLaunch();
  }

  function showVictoryScreen(): void {
    const td = progression.totalDelivered;
    victoryMinedEl.innerHTML = `
      <span class="cost-c">● ${td.C} C</span>
      <span class="cost-p">● ${td.P} P</span>
      <span class="cost-b">● ${td.B} B</span>
    `;
    victoryStatsEl.textContent = `ВЫЛАЗОК: ${Math.max(1, progression.totalRuns)} · РЕКОРД ЗА РЕЙС: ${progression.bestScore}`;
    victoryOverlayEl.classList.remove('hidden');
  }

  function setMenuOpen(open: boolean): void {
    if (launchingRocket) return;
    menuOpen = open;
    clearInputs();
    if (open) {
      const nextShift = progression.totalRuns + 1;
      renderHangarUI();
      menuOverlayEl.classList.remove('hidden');
      hudEl.classList.add('hidden');
      if (hasStarted && !sim.finished) {
        btnPlay.textContent = `ПРОДОЛЖИТЬ СМЕНУ #${nextShift} (ESC)`;
        btnMenuRestart.classList.remove('hidden');
      } else {
        btnPlay.textContent = `НАЧАТЬ СМЕНУ #${nextShift} (ENTER)`;
        btnMenuRestart.classList.add('hidden');
      }
    } else {
      menuOverlayEl.classList.add('hidden');
      endOverlayEl.classList.add('hidden');
      hudEl.classList.remove('hidden');
      // If rover is currently parked on the glowing Upgrade Dock, require leaving it before auto-reopening!
      const dDock = Math.hypot(sim.x - UPGRADE_DOCK_POS.x, sim.z - UPGRADE_DOCK_POS.z);
      if (dDock < UPGRADE_DOCK_POS.radius + 1.5) {
        dockExitLock = true;
      }
      if (!hasStarted) {
        hasStarted = true;
        input.scanPressed = true;
      }
    }
  }

  /**
   * Transitions smoothly from a finished shift back to the Base Hangar so the rover
   * is parked inside the glowing Upgrade Dock ready to spend mined C/P/B and launch Shift #N+1!
   */
  function returnToBaseHangarAfterShift(): void {
    endOverlayEl.classList.add('hidden');
    hasStarted = false;
    sim.reset(undefined, false);
    terrainMesh.rebuildGeometry();
    world.rebuildEnvironment(sim);
    world.syncOutpostUpgrades(progression.levels, sim.mods.rampRadius);
    // Park rover right inside the glowing Upgrade Dock while player upgrades Base/Rover!
    sim.x = UPGRADE_DOCK_POS.x;
    sim.z = UPGRADE_DOCK_POS.z;
    sim.y = sim.terrain.sample(sim.x, sim.z).h;
    sim.yaw = 0;
    world.sync(sim, 1 / 60, hasAnyAffordableUpgrade(progression), uiClockSec);
    dockExitLock = true;
    setMenuOpen(true);
  }

  function restartRun(): void {
    const t0 = performance.now();
    sim.reset(undefined, true);
    terrainMesh.rebuildGeometry();
    world.rebuildEnvironment(sim);
    world.syncOutpostUpgrades(progression.levels, sim.mods.rampRadius);
    toastFeedEl.innerHTML = '';
    hasStarted = true;
    setMenuOpen(false);
    input.scanPressed = true;
    const elapsed = performance.now() - t0;
    console.info(`[Restart] New seed=${sim.seed} ready in ${elapsed.toFixed(1)}ms`);
  }

  function resetCampaign(): void {
    const fresh = defaultProgression();
    Object.assign(progression.bank, fresh.bank);
    Object.assign(progression.totalDelivered, fresh.totalDelivered);
    Object.assign(progression.levels, fresh.levels);
    progression.bestScore = 0;
    progression.totalRuns = 0;
    progression.launched = false;
    saveProgression(progression);

    launchingRocket = false;
    world.resetRocketPose();
    victoryOverlayEl.classList.add('hidden');
    hasStarted = false;
    sim.reset(101, false);
    terrainMesh.rebuildGeometry();
    world.rebuildEnvironment(sim);
    world.syncOutpostUpgrades(progression.levels, sim.mods.rampRadius);
    activeTab = 'base';
    setMenuOpen(true);
  }

  tabBaseEl.addEventListener('click', () => {
    activeTab = 'base';
    renderHangarUI();
  });
  tabRoverEl.addEventListener('click', () => {
    activeTab = 'rover';
    renderHangarUI();
  });
  btnLaunch.addEventListener('click', triggerRocketLaunch);

  btnPlay.addEventListener('click', () => {
    if (sim.finished) restartRun();
    else setMenuOpen(false);
  });
  btnMenuRestart.addEventListener('click', restartRun);
  btnMenu.addEventListener('click', () => setMenuOpen(true));
  btnRestart.addEventListener('click', restartRun);
  btnEndHangar.addEventListener('click', returnToBaseHangarAfterShift);
  btnVictoryContinue.addEventListener('click', () => {
    launchingRocket = false;
    world.resetRocketPose();
    victoryOverlayEl.classList.add('hidden');
    setMenuOpen(true);
  });
  btnVictoryReset.addEventListener('click', resetCampaign);

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !e.repeat) {
      audio.toggleMute();
      syncMuteButtons();
      return;
    }

    if (launchingRocket) return;

    if (e.code === 'Escape' || (e.code === 'KeyH' && !e.repeat)) {
      e.preventDefault();
      if (!sim.finished) {
        setMenuOpen(!menuOpen);
      } else {
        returnToBaseHangarAfterShift();
      }
      return;
    }

    if (sim.finished) {
      if (e.code === 'Enter' && !e.repeat) {
        e.preventDefault();
        returnToBaseHangarAfterShift();
      } else if (e.code === 'KeyR' && !e.repeat) {
        restartRun();
      }
      return;
    }

    if (menuOpen) {
      if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
        e.preventDefault();
        if (sim.finished) restartRun();
        else setMenuOpen(false);
      } else if (e.code === 'KeyR' && !e.repeat && hasStarted) {
        restartRun();
      }
      return;
    }

    if (e.code === 'KeyW' || e.code === 'ArrowUp') input.forward = true;
    if (e.code === 'KeyS' || e.code === 'ArrowDown') input.backward = true;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') input.left = true;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') input.right = true;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) input.scanPressed = true;
    }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (!e.repeat) input.shiftPressed = true;
      input.shiftHeld = true;
    }
    if (e.code === 'KeyR' && !e.repeat) {
      restartRun();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyW' || e.code === 'ArrowUp') input.forward = false;
    if (e.code === 'KeyS' || e.code === 'ArrowDown') input.backward = false;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') input.left = false;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') input.right = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.shiftHeld = false;
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const camPos = new THREE.Vector3(0, 8.5, 6);
  const camTarget = new THREE.Vector3(0, 2.5, 28);
  const desiredCamPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();

  let lastTime = performance.now();
  let frameCount = 0;
  let fpsTimer = 0;
  let measuredFps = 60;
  let veinTexTick = 0;
  let renderedSlotCount = 0;
  let slotEls: HTMLDivElement[] = [];

  function ensureCargoSlots(count: number): void {
    if (renderedSlotCount === count) return;
    renderedSlotCount = count;
    cargoSlotsEl.innerHTML = '';
    slotEls = [];
    for (let i = 0; i < count; i++) {
      const div = document.createElement('div');
      div.className = i === 4 ? 'slot-pill empty top-slot' : 'slot-pill empty';
      cargoSlotsEl.appendChild(div);
      slotEls.push(div);
    }
  }

  window.__LUNAR_ROVER__ = {
    sim,
    world,
    terrain: terrainMesh,
    camera,
    renderer,
    startGame: () => setMenuOpen(false),
    toggleMenu: (open?: boolean) => setMenuOpen(open ?? !menuOpen),
    selectTab: (tab: UpgradeCategory) => {
      activeTab = tab;
      renderHangarUI();
    },
    grantResources: (c: number, p: number, b: number) => {
      progression.bank.C += c;
      progression.bank.P += p;
      progression.bank.B += b;
      saveProgression(progression);
      renderHangarUI();
    },
    buyUpgrade: (id: UpgradeId) => handleBuyUpgrade(id),
    launchRocket: () => triggerRocketLaunch(),
    finishShiftNow: () => {
      sim.simTime = sim.mods.sessionTime - 0.001;
      sim.update(0.05, input);
      updateHud();
    },
    toggleMute: () => {
      const m = audio.toggleMute();
      syncMuteButtons();
      return m;
    },
    triggerScan: () => {
      input.scanPressed = true;
    },
    triggerShift: () => {
      input.shiftPressed = true;
      input.shiftHeld = true;
      setTimeout(() => {
        input.shiftHeld = false;
      }, 450);
    },
    setTestPose: (x: number, z: number, yawRad: number) => {
      sim.x = x;
      sim.z = z;
      sim.y = sim.terrain.sample(x, z).h;
      sim.yaw = yawRad;
      sim.vx = 0;
      sim.vz = 0;
      world.sync(sim, 1 / 60);
    },
    getStats: () => ({
      fps: Math.round(measuredFps),
      menuOpen,
      launchingRocket,
      rocketAltitude: Number(world.rocketGroup.position.y.toFixed(1)),
      rocketReady: isRocketReady(progression),
      levels: { ...progression.levels },
      bank: { ...progression.bank },
      seed: sim.seed,
      timeLeft: Number(sim.timeLeft.toFixed(2)),
      score: Math.round(sim.score),
      cargoCount: sim.cargo.length,
      maxSlots: sim.mods.maxSlots,
      phi: Number(sim.phi.toFixed(3)),
      yawDeg: Number(((sim.yaw * 180) / Math.PI).toFixed(2)),
      roverWorldFwd: new THREE.Vector3(0, 0, 1)
        .applyQuaternion(world.roverRoot.quaternion)
        .toArray()
        .map((n) => Number(n.toFixed(4))),
      physicsFwd: [
        Number(Math.sin(sim.yaw).toFixed(4)),
        0,
        Number(Math.cos(sim.yaw).toFixed(4)),
      ],
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      scanActive: sim.scanActive,
      scanRadius: Number(sim.scanRadius.toFixed(1)),
    }),
  };

  renderHangarUI();
  loaderEl.classList.add('done');

  function updateHud(): void {
    const activeShift = progression.totalRuns + (sim.finished ? 0 : 1);
    shiftLabelEl.textContent = `СМЕНА #${activeShift} · ОКНО`;
    timerEl.textContent = sim.timeLeft.toFixed(1);
    const pct = Math.max(0, Math.min(100, (sim.timeLeft / Math.max(1, sim.mods.sessionTime)) * 100));
    timerFillEl.style.width = `${pct.toFixed(1)}%`;
    timerChipEl.classList.toggle('urgent', sim.timeLeft <= 25 && !sim.finished);
    goalMiniEl.textContent = `СКЛАД БАЗЫ · РАКЕТА ${progression.levels.base_reactor}/3`;
    scoreEl.textContent = String(Math.round(sim.score));
    hudBankMiniEl.innerHTML = `
      <span class="cost-c">${progression.bank.C}C</span>
      <span class="cost-p">${progression.bank.P}P</span>
      <span class="cost-b">${progression.bank.B}B</span>
      <span>· ${Math.round(sim.speed)} м/с</span>
    `;

    ensureCargoSlots(sim.mods.maxSlots);
    for (let i = 0; i < sim.mods.maxSlots; i++) {
      const el = slotEls[i];
      const item = sim.cargo[i];
      el.className = i === 4 ? 'slot-pill top-slot' : 'slot-pill';
      if (item) {
        el.classList.add(`cls-${item.cls}`);
        el.textContent = item.cls;
      } else {
        el.classList.add('empty');
        el.textContent = '';
      }
    }

    const nP = sim.countClass('P');
    const nB = sim.countClass('B');
    const nC = sim.countClass('C');
    const absPhi = Math.abs(sim.phi);
    const perkHtml: string[] = [];
    if (sim.catapultTimer > 0) perkHtml.push('<span class="perk-tag perk-boost">КАТАПУЛЬТА</span>');
    else if (nP > 0) perkHtml.push('<span class="perk-tag perk-boost">ФОРСАЖ</span>');
    if (nB > 0) perkHtml.push('<span class="perk-tag perk-anchor">ЯКОРЬ</span>');
    if (absPhi > 0.65 && nC > 0) {
      perkHtml.push(
        nP > 0
          ? '<span class="perk-tag perk-danger">! S+SHIFT</span>'
          : '<span class="perk-tag perk-danger">! КРЕН</span>'
      );
    }
    perksEl.innerHTML = perkHtml.join('');

    const clampedPhi = Math.max(-1, Math.min(1, sim.phi));
    rollNeedleEl.style.left = `${50 + clampedPhi * 48}%`;
    rollNeedleEl.classList.toggle('warn', absPhi > 0.48 && absPhi <= 0.72);
    rollNeedleEl.classList.toggle('danger', absPhi > 0.72);

    const distBase = Math.hypot(sim.x, sim.z);
    if (distBase <= sim.mods.rampRadius) {
      baseDistEl.textContent = 'НА БАЗЕ';
      baseArrowEl.style.transform = 'rotate(0deg)';
    } else {
      const angleToBase = Math.atan2(-sim.x, -sim.z);
      const rel = sim.yaw - angleToBase;
      baseArrowEl.style.transform = `rotate(${((rel * 180) / Math.PI).toFixed(1)}deg)`;
      baseDistEl.textContent = `БАЗА ${Math.round(distBase)}м`;
    }

    keyWasdEl.classList.toggle(
      'active',
      input.forward || input.backward || input.left || input.right
    );
    keySpaceEl.classList.toggle('active', sim.scanActive);
    keySpaceEl.classList.toggle('cooling', sim.scanCd > 0 && !sim.scanActive);
    keyShiftEl.classList.toggle('active', sim.shiftTimer > 0);
    keyShiftEl.classList.toggle('cooling', sim.shiftCd > 0 && sim.shiftTimer <= 0);
    keyEjectEl.classList.toggle('alert', absPhi > 0.65 && nC > 0 && nP > 0);

    while (sim.uiEvents.length > 0) {
      handleUiEvent(sim.uiEvents.shift()!);
    }

    if (sim.finished && endOverlayEl.classList.contains('hidden')) {
      const doneShift = progression.totalRuns;
      const nextShift = doneShift + 1;
      const rd = sim.runDelivered;
      const bk = progression.bank;

      endShiftBadgeEl.textContent = `СМЕНА #${doneShift} ЗАВЕРШЕНА · ВОЗВРАТ НА БАЗУ`;
      endMinedEl.className = 'end-mined-grid';
      endMinedEl.innerHTML = `
        <div class="end-res-box">
          <span class="end-res-gain cost-c">+${rd.C} C</span>
          <span class="end-res-total">На складе: ${bk.C}</span>
        </div>
        <div class="end-res-box">
          <span class="end-res-gain cost-p">+${rd.P} P</span>
          <span class="end-res-total">На складе: ${bk.P}</span>
        </div>
        <div class="end-res-box">
          <span class="end-res-gain cost-b">+${rd.B} B</span>
          <span class="end-res-total">На складе: ${bk.B}</span>
        </div>
      `;

      if (sim.unbankedAtEnd > 0) {
        endLostEl.textContent = `Не успел сдать до конца окна: ${sim.unbankedAtEnd} блок(а) остались в кузове`;
        endLostEl.classList.remove('hidden');
      } else {
        endLostEl.classList.add('hidden');
      }

      endMissionDotsEl.innerHTML = renderMissionDotsHtml();

      if (isRocketReady(progression)) {
        endCalloutEl.textContent = 'БАЗА И РАКЕТА ГОТОВЫ — ЗАЙДИ В АНГАР ДЛЯ ЗАПУСКА НА ОРБИТУ';
        endCalloutEl.classList.remove('hidden');
        btnEndHangar.textContent = 'В АНГАР — ЗАПУСК РАКЕТЫ';
      } else if (hasAnyAffordableUpgrade(progression)) {
        endCalloutEl.textContent = 'ДОСТУПЕН НОВЫЙ АПГРЕЙД БАЗЫ ИЛИ ЛУНОХОДА В АНГАРЕ';
        endCalloutEl.classList.remove('hidden');
        btnEndHangar.textContent = `ПРОКАЧАТЬ БАЗУ → СМЕНА #${nextShift}`;
      } else {
        endCalloutEl.classList.add('hidden');
        btnEndHangar.textContent = `В АНГАР → СМЕНА #${nextShift}`;
      }

      btnRestart.textContent = `СМЕНА #${nextShift} (R)`;
      endStatsEl.textContent = `Счёт смены: ${Math.round(sim.score)} · Рейсов: ${sim.deliveries} · Рекорд: ${sim.bestScore}`;
      endOverlayEl.classList.remove('hidden');
    }
  }

  function animate(now: number): void {
    requestAnimationFrame(animate);
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    frameCount++;
    fpsTimer += dt;
    if (fpsTimer >= 0.5) {
      measuredFps = frameCount / fpsTimer;
      frameCount = 0;
      fpsTimer = 0;
    }

    // Adaptive Space Exploration Music Engine update
    const mood: MusicMood = launchingRocket
      ? !victoryOverlayEl.classList.contains('hidden')
        ? 'victory'
        : 'launch'
      : menuOpen || sim.finished
        ? 'hangar'
        : sim.timeLeft <= 25
          ? 'urgent'
          : 'explore';
    audio.update(dt, mood, sim.speed, sim.countClass('P') > 0 || sim.catapultTimer > 0);

    // Finale 3D Rocket Liftoff Cinematic!
    if (launchingRocket) {
      const done = world.updateRocketLaunch(dt, camera);
      terrainMesh.uniforms.uTime.value += dt;
      renderer.render(scene, camera);
      if (done && victoryOverlayEl.classList.contains('hidden')) {
        showVictoryScreen();
      }
      return;
    }

    // Hangar / Upgrade Menu live scenic camera framing Base or Rover on the right 60% of the viewport!
    uiClockSec += dt;
    const canUpg = hasAnyAffordableUpgrade(progression) || isRocketReady(progression);

    if (menuOpen) {
      previewAngle += dt * 0.14;
      terrainMesh.uniforms.uTime.value += dt;
      // Keep particles & glowing upgrade dock pulsing cleanly behind the menu!
      world.sync(sim, dt, canUpg, uiClockSec);
      if (activeTab === 'rover') {
        const rx = sim.x;
        const ry = sim.y;
        const rz = sim.z;
        camera.position.set(
          rx + Math.sin(previewAngle) * 11.5,
          ry + 5.2,
          rz + Math.cos(previewAngle) * 11.5
        );
        // Offset lookAt slightly left so rover sits cleanly in the open right 60% of screen!
        camera.lookAt(rx - Math.cos(previewAngle) * 2.2, ry + 1.8, rz + Math.sin(previewAngle) * 2.2);
      } else {
        camera.position.set(
          Math.sin(previewAngle) * 52,
          20.5,
          Math.cos(previewAngle) * 52
        );
        camera.lookAt(-6, 6.5, -2);
      }
      renderer.render(scene, camera);
      return;
    }

    sim.update(dt, input);
    world.sync(sim, dt, canUpg, uiClockSec);

    // Check glowing 3D Drive-In Upgrade Dock on the Base Plateau!
    const distToDock = Math.hypot(sim.x - UPGRADE_DOCK_POS.x, sim.z - UPGRADE_DOCK_POS.z);
    if (distToDock > UPGRADE_DOCK_POS.radius + 1.8) {
      dockExitLock = false;
    } else if (!dockExitLock && !sim.finished && distToDock <= UPGRADE_DOCK_POS.radius) {
      if (sim.speed < 8.5) {
        // Rover parked/slowed inside the glowing holo-dock -> seamlessly open Upgrade Hangar!
        sim.vx *= 0.2;
        sim.vz *= 0.2;
        dockExitLock = true;
        setMenuOpen(true);
        return;
      } else {
        showToast('Бирюзовый док базы: притормози для прокачки!', 'cyan');
      }
    }

    terrainMesh.uniforms.uTime.value = sim.simTime;
    terrainMesh.uniforms.uScanOrigin.value.set(sim.scanOriginX, sim.scanOriginZ);
    terrainMesh.uniforms.uScanRadius.value = sim.scanRadius;
    terrainMesh.uniforms.uScanActive.value = sim.scanActive
      ? Math.max(0, 1 - sim.scanRadius / (sim.mods.scanRange * 1.05))
      : 0;
    terrainMesh.uniforms.uRoverPos.value.set(sim.x, sim.z);

    veinTexTick++;
    if (veinTexTick % 2 === 0) {
      terrainMesh.updateVeinTexture(sim.veins, sim.simTime, sim.x, sim.z);
    }

    sunLight.position.set(sim.x + 115, sim.y + 38, sim.z - 80);
    sunLight.target.position.set(sim.x, sim.y, sim.z);

    const fwdX = Math.sin(sim.yaw);
    const fwdZ = Math.cos(sim.yaw);
    const camBack = 14.2 + Math.min(4.5, sim.speed * 0.15);
    const camUp = 6.2 + Math.min(2.2, sim.speed * 0.06);
    const idealX = sim.x - fwdX * camBack;
    const idealZ = sim.z - fwdZ * camBack;
    const groundUnderCam = sim.terrain.sample(idealX, idealZ).h;
    const idealY = Math.max(sim.y + camUp, groundUnderCam + 3.4);

    desiredCamPos.set(idealX, idealY, idealZ);
    const camLerp = 1 - Math.exp(-dt * 7.5);
    camPos.lerp(desiredCamPos, camLerp);

    desiredTarget.set(sim.x + fwdX * 11.0, sim.y + 2.8, sim.z + fwdZ * 11.0);
    camTarget.lerp(desiredTarget, 1 - Math.exp(-dt * 10.5));

    const shake = sim.shakeIntensity * 0.45;
    camera.position.set(
      camPos.x + (Math.random() - 0.5) * shake,
      camPos.y + (Math.random() - 0.5) * shake,
      camPos.z + (Math.random() - 0.5) * shake
    );
    camera.lookAt(camTarget);

    const targetFov =
      57 +
      Math.min(13, sim.speed * 0.45) +
      (sim.shiftTimer > 0 ? 5 : 0) +
      (sim.catapultTimer > 0 ? 8 : 0);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    }

    renderer.render(scene, camera);
    updateHud();
  }

  requestAnimationFrame(animate);
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Lunar Rover prototype:', err);
});
