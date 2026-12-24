import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = path.resolve(import.meta.dirname);
const SHOT_DIR = path.join(ROOT, 'verify_shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForUrl(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDPClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      } else {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
}

async function main() {
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--remote-debugging-port=9229',
      '--window-size=1280,720',
      '--use-gl=angle',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
      'about:blank',
    ],
    { stdio: 'pipe' }
  );

  try {
    await waitForUrl('http://127.0.0.1:4173/');
    await waitForUrl('http://127.0.0.1:9229/json/list');

    const targets = await (await fetch('http://127.0.0.1:9229/json/list')).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget) throw new Error('No Chrome page target found');

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });

    const cdp = new CDPClient(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');

    const failedReqs = [];
    const consoleErrors = [];
    const loadedAssets = [];

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.method === 'Network.responseReceived') {
        const { url, status } = msg.params.response;
        if (url.includes('/assets/')) loadedAssets.push({ url: url.split('/assets/')[1], status });
        if (status >= 400) failedReqs.push({ url, status });
      }
      if (msg.method === 'Network.loadingFailed') {
        failedReqs.push({ url: msg.params.requestId, err: msg.params.errorText });
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        consoleErrors.push(JSON.stringify(msg.params.exceptionDetails));
      }
    });

    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:4173/' });

    // Wait for __LUNAR_ROVER__ bootstrap (all GLBs + HDRI + PBR textures loaded)
    const t0 = Date.now();
    let ready = false;
    while (Date.now() - t0 < 25000) {
      ready = await cdp.eval('Boolean(window.__LUNAR_ROVER__)');
      if (ready) break;
      await sleep(250);
    }
    if (!ready) throw new Error('Timed out waiting for window.__LUNAR_ROVER__');

    // Wait until loader transition has completely finished (opacity === 0)
    const tFade = Date.now();
    while (Date.now() - tFade < 5000) {
      const op = await cdp.eval(`Number(getComputedStyle(document.getElementById('loader')).opacity)`);
      if (op <= 0.01) break;
      await sleep(150);
    }
    await sleep(300);
    const shot0 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_0_hangar_base_lvl0.png'), Buffer.from(shot0.data, 'base64'));

    // Test purchasing Rover + Base upgrades live & verify 3D Outpost + Rocket Ready button!
    const upgCheck = await cdp.eval(`(() => {
      const api = window.__LUNAR_ROVER__;
      api.grantResources(60, 45, 45);
      const bought = [
        api.buyUpgrade('base_radar'),
        api.buyUpgrade('base_radar'),
        api.buyUpgrade('base_catapult'),
        api.buyUpgrade('base_catapult'),
        api.buyUpgrade('base_reactor'),
        api.buyUpgrade('base_reactor'),
        api.buyUpgrade('base_reactor'),
        api.buyUpgrade('rover_rack'),
        api.buyUpgrade('rover_rack'),
      ];
      return { bought, stats: api.getStats() };
    })()`);
    await sleep(900);
    const shotUpg = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_1_hangar_upgraded_ready.png'), Buffer.from(shotUpg.data, 'base64'));

    // Shot 1b: Rover close-up tab with mixed C+P+B cargo loaded on NASA Perseverance!
    await cdp.eval(`(() => {
      const api = window.__LUNAR_ROVER__;
      api.sim.cargo = [
        { cls: 'C', value: 220, spawnR: 130 },
        { cls: 'P', value: 120, spawnR: 110 },
        { cls: 'B', value: 110, spawnR: 100 },
        { cls: 'C', value: 240, spawnR: 150 },
        { cls: 'C', value: 260, spawnR: 160 },
      ];
      api.selectTab('rover');
    })()`);
    await sleep(900);
    const shotRover = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_1b_rover_closeup.png'), Buffer.from(shotRover.data, 'base64'));
    await cdp.eval(`(() => { window.__LUNAR_ROVER__.sim.cargo = []; window.__LUNAR_ROVER__.selectTab('base'); })()`);

    // Start gameplay from menu and verify glowing 3D Upgrade Dock drive-in auto-opens Hangar!
    await cdp.eval('window.__LUNAR_ROVER__.startGame()');
    await sleep(900);
    const stats1 = await cdp.eval('window.__LUNAR_ROVER__.getStats()');
    const shot1 = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_2_gameplay_hud.png'), Buffer.from(shot1.data, 'base64'));

    // Close-up field shot out in the crater showcasing Perseverance + all 3 HD geodes (C, P, B)!
    await cdp.eval(`(() => {
      const api = window.__LUNAR_ROVER__;
      const vC = api.sim.veins.find((v) => v.cls === 'C');
      const vP = api.sim.veins.find((v) => v.cls === 'P');
      const vB = api.sim.veins.find((v) => v.cls === 'B');
      window.__VEIN_BAK__ = [
        { v: vC, x: vC.x, y: vC.y, z: vC.z },
        { v: vP, x: vP.x, y: vP.y, z: vP.z },
        { v: vB, x: vB.x, y: vB.y, z: vB.z },
      ];
      vC.x = 0.0;  vC.z = 62.0; vC.y = api.sim.terrain.sample(vC.x, vC.z).h;
      vP.x = 8.8;  vP.z = 60.5; vP.y = api.sim.terrain.sample(vP.x, vP.z).h;
      vB.x = -8.8; vB.z = 60.5; vB.y = api.sim.terrain.sample(vB.x, vB.z).h;
      vC.revealStrength = 1; vP.revealStrength = 1; vB.revealStrength = 1;
      api.setTestPose(0.0, 44.0, 0.0);
      api.triggerScan();
    })()`);
    await sleep(650);
    const shotVeins = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_2d_veins_closeup.png'), Buffer.from(shotVeins.data, 'base64'));
    await cdp.eval(`(() => {
      for (const b of (window.__VEIN_BAK__ || [])) { b.v.x = b.x; b.v.y = b.y; b.v.z = b.z; }
    })()`);

    // Drive rover right into the glowing Upgrade Dock at (11.5, 11.5) -> verify menuOpen flips to true!
    await cdp.eval('window.__LUNAR_ROVER__.setTestPose(11.5, 11.5, 0)');
    await sleep(300);
    const dockStats = await cdp.eval('window.__LUNAR_ROVER__.getStats()');
    if (!dockStats.menuOpen) {
      throw new Error('Drive-in Upgrade Dock did NOT auto-open Hangar menu!');
    }
    const shotDock = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_2b_upgrade_dock_parked.png'), Buffer.from(shotDock.data, 'base64'));
    await cdp.eval('window.__LUNAR_ROVER__.startGame()');

    // Simulate end of Shift #1 to verify Return-to-Base Debrief (not a Game-Over wall!)
    await cdp.eval(`(() => {
      const api = window.__LUNAR_ROVER__;
      api.sim.runDelivered = { C: 4, P: 3, B: 2 };
      api.sim.score = 1240;
      api.sim.deliveries = 2;
      api.sim.cargo.push({ cls: 'C', value: 210, spawnR: 140 });
      api.finishShiftNow();
    })()`);
    await sleep(300);
    const shotDebrief = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_2c_shift_debrief.png'), Buffer.from(shotDebrief.data, 'base64'));

    // Test yaw alignment at 0, 45, 90, 180 deg
    const yawCheck = await cdp.eval(`(() => {
      const api = window.__LUNAR_ROVER__;
      const checks = [];
      for (const deg of [0, 45, 90, 180]) {
        const rad = deg * Math.PI / 180;
        api.setTestPose(42, 65, rad);
        const st = api.getStats();
        const wf = st.roverWorldFwd;
        const hLen = Math.hypot(wf[0], wf[2]) || 1;
        const dot = (wf[0]/hLen)*st.physicsFwd[0] + (wf[2]/hLen)*st.physicsFwd[2];
        const errDeg = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
        checks.push({ deg, errDeg: Number(errDeg.toFixed(3)) });
      }
      return checks;
    })()`);

    // Verify SpaceAudioEngine mute toggle & initialization without errors
    const muteTest = await cdp.eval(`(() => {
      const api = window.__LUNAR_ROVER__;
      const m1 = api.toggleMute();
      const m2 = api.toggleMute();
      return { m1, m2 };
    })()`);
    console.log('Audio mute toggle check:', JSON.stringify(muteTest));

    // Trigger Finale 3D Rocket Liftoff Cinematic and capture mid-flight shot!
    await cdp.eval('window.__LUNAR_ROVER__.launchRocket()');
    await sleep(2700);
    const launchStats = await cdp.eval('window.__LUNAR_ROVER__.getStats()');
    const shotLaunch = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOT_DIR, 'shot_3_rocket_launch.png'), Buffer.from(shotLaunch.data, 'base64'));

    console.log('=== HEADLESS CHROME WEBGL VERIFICATION ===');
    console.log(`Loaded assets count: ${loadedAssets.length}`);
    console.log(`Failed requests: ${failedReqs.length}`, failedReqs);
    console.log(`Console/Runtime errors: ${consoleErrors.length}`, consoleErrors);
    console.log('Upgrades check:', JSON.stringify(upgCheck.bought), 'rocketReady=', upgCheck.stats.rocketReady, 'maxSlots=', upgCheck.stats.maxSlots);
    console.log('Yaw alignment checks:', JSON.stringify(yawCheck));
    console.log('Stats @ gameplay:', JSON.stringify({ fps: stats1.fps, drawCalls: stats1.drawCalls, maxSlots: stats1.maxSlots, scanRadius: stats1.scanRadius }));
    console.log('Stats @ rocket launch:', JSON.stringify({ fps: launchStats.fps, launchingRocket: launchStats.launchingRocket, rocketAltitude: launchStats.rocketAltitude }));

    ws.close();
    if (failedReqs.length > 0 || consoleErrors.length > 0 || !upgCheck.stats.rocketReady || launchStats.rocketAltitude <= 5) {
      process.exitCode = 1;
    }
    for (const c of yawCheck) {
      if (c.errDeg > 0.5) {
        console.error('YAW MISMATCH!', c);
        process.exitCode = 1;
      }
    }
  } finally {
    chrome.kill('SIGTERM');
    preview.kill('SIGTERM');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
