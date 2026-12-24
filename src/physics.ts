import {
  CargoItem,
  DroppedBlock,
  InputState,
  MineralClass,
  SIM_CONFIG,
  VeinState,
  mulberry32,
  radialMultiplier,
  rockHardness,
} from './types';
import { TerrainField } from './terrain';
import {
  ComputedModifiers,
  ProgressionState,
  ResourceBag,
  addBankedMineral,
  computeModifiers,
  defaultProgression,
  saveProgression,
} from './upgrades';

export interface TelemetryEvent {
  type: 'scan' | 'pickup' | 'spill' | 'eject' | 'deliver' | 'shatter' | 'catapult' | 'auto_scan';
  cls?: MineralClass;
  x: number;
  y: number;
  z: number;
  amount?: number;
  hotDrop?: boolean;
  deliveredBag?: ResourceBag;
}

export class GameSimulation {
  public terrain: TerrainField;
  public progression: ProgressionState;
  public mods: ComputedModifiers;
  public seed: number;
  public veins: VeinState[] = [];
  public cargo: CargoItem[] = [];
  public dropped: DroppedBlock[] = [];
  public events: TelemetryEvent[] = [];
  public uiEvents: TelemetryEvent[] = [];
  public runDelivered: ResourceBag = { C: 0, P: 0, B: 0 };
  public unbankedAtEnd = 0;
  public warned25s = false;

  // Rover kinematic state (1 rigid body, fixed 1/120s step)
  public x = 0;
  public y = 0;
  public z = 14;
  public vx = 0;
  public vz = 0;
  public yaw = 0; // +Z forward at yaw=0; +yaw turns left (CCW from above)
  public steerVisual = 0;
  public wheelSpin = 0;
  public speed = 0;
  public fwdSpeed = 0;

  // Smooth second-order roll pendulum phi in [-1.2, 1.2] (NO numerical dtheta/dt!)
  public phi = 0;
  public phiVel = 0;

  // Session & action timers
  public simTime = 0;
  public timeLeft = SIM_CONFIG.sessionTime;
  public finished = false;
  public score = 0;
  public bestScore = 0;
  public runCount = 1;
  public deliveries = 0;
  public spills = 0;
  public ejects = 0;
  public scans = 0;

  // Scan wave state (Space — strictly 1 verb, 0 physical force on cargo or veins)
  public scanCd = 0;
  public scanActive = false;
  public scanTime = 0;
  public scanRadius = 0;
  public scanOriginX = 0;
  public scanOriginZ = 0;

  // Kinetic scoop/ram state (Shift), Emergency Vent (S + Shift), Base Catapult & Auto-Scan
  public shiftCd = 0;
  public shiftTimer = 0;
  public ejectCd = 0;
  public catapultTimer = 0;
  public autoScanTimer = 12.0;
  public hitstopTimer = 0;
  public shakeIntensity = 0;

  // Fixed-timestep accumulator
  private accumulator = 0;

  constructor(seed = 101, progression?: ProgressionState) {
    this.seed = seed;
    this.progression = progression ?? defaultProgression();
    this.mods = computeModifiers(this.progression.levels);
    this.bestScore = this.progression.bestScore;
    this.runCount = Math.max(1, this.progression.totalRuns + 1);
    this.terrain = new TerrainField(seed);
    this.reset(seed, false);
  }

  public syncModifiers(): void {
    this.mods = computeModifiers(this.progression.levels);
    if (this.simTime < 0.05) {
      this.timeLeft = this.mods.sessionTime;
    }
  }

  public reset(newSeed?: number, incrementRun = true): void {
    if (newSeed !== undefined) {
      this.seed = newSeed;
    } else {
      this.seed = ((this.seed * 1664525 + 1013904223) >>> 0) % 100000;
    }
    if (incrementRun) {
      this.runCount += 1;
    }
    this.terrain.reseed(this.seed);
    this.spawnVeins();

    this.x = 0;
    this.z = 22;
    const s = this.terrain.sample(this.x, this.z);
    this.y = s.h;
    this.vx = 0;
    this.vz = 0;
    this.yaw = 0;
    this.steerVisual = 0;
    this.wheelSpin = 0;
    this.speed = 0;
    this.fwdSpeed = 0;
    this.phi = 0;
    this.phiVel = 0;

    this.mods = computeModifiers(this.progression.levels);
    this.cargo = [];
    this.dropped = [];
    this.events = [];
    this.uiEvents = [];
    this.runDelivered = { C: 0, P: 0, B: 0 };
    this.unbankedAtEnd = 0;
    this.warned25s = false;

    this.simTime = 0;
    this.timeLeft = this.mods.sessionTime;
    this.finished = false;
    this.score = 0;
    this.deliveries = 0;
    this.spills = 0;
    this.ejects = 0;
    this.scans = 0;

    this.scanCd = 0;
    this.scanActive = false;
    this.scanTime = 0;
    this.scanRadius = 0;
    this.shiftCd = 0;
    this.shiftTimer = 0;
    this.ejectCd = 0;
    this.catapultTimer = 0;
    this.autoScanTimer = this.mods.baseAutoScanInterval || 12.0;
    this.hitstopTimer = 0;
    this.shakeIntensity = 0;
    this.accumulator = 0;
  }

  private spawnVeins(): void {
    const rng = mulberry32(this.seed * 7919 + 17);
    this.veins = [];
    let id = 0;
    // Equal class density across all 3 radial rings (18 per class = 54 veins total)
    const rings: [number, number, number][] = [
      [42, 78, 4],
      [82, 134, 6],
      [138, 192, 8],
    ];
    const classes: MineralClass[] = ['C', 'P', 'B'];
    for (let cIdx = 0; cIdx < classes.length; cIdx++) {
      const cls = classes[cIdx];
      for (const [rMin, rMax, count] of rings) {
        for (let k = 0; k < count; k++) {
          const baseAng =
            (k + cIdx / 3 + (rng() - 0.5) * 0.36) * ((Math.PI * 2) / count);
          const r = rMin + rng() * (rMax - rMin);
          const vx = r * Math.cos(baseAng);
          const vz = r * Math.sin(baseAng);
          const vy = this.terrain.sample(vx, vz).h;
          this.veins.push({
            id: id++,
            cls,
            x: vx,
            y: vy,
            z: vz,
            r,
            yaw: rng() * Math.PI * 2,
            scale: 0.92 + rng() * 0.28,
            respawn: 0,
            revealedUntil: 0,
            revealStrength: 0,
            extractProgress: 0,
          });
        }
      }
    }
  }

  private pushEvent(ev: TelemetryEvent): void {
    this.events.push(ev);
    this.uiEvents.push(ev);
  }

  public countClass(cls: MineralClass): number {
    let n = 0;
    for (let i = 0; i < this.cargo.length; i++) {
      if (this.cargo[i].cls === cls) n++;
    }
    return n;
  }

  public canEmergencyEject(): boolean {
    return this.ejectCd <= 0 && this.cargo.length > 0 && (this.countClass('P') > 0 || Math.abs(this.phi) > 0.55);
  }

  public update(frameDt: number, input: InputState): void {
    if (this.finished) return;
    const clamped = Math.min(frameDt, 0.05);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - clamped);
      this.shakeIntensity = Math.max(0, this.shakeIntensity - clamped * 3.5);
      return;
    }

    this.accumulator += clamped;
    while (this.accumulator >= SIM_CONFIG.fixedDt && !this.finished) {
      this.stepFixed(SIM_CONFIG.fixedDt, input);
      this.accumulator -= SIM_CONFIG.fixedDt;
      // Edge-triggered presses consume on first substep
      input.scanPressed = false;
      input.shiftPressed = false;
    }
  }

  private stepFixed(dt: number, input: InputState): void {
    this.simTime += dt;
    this.timeLeft = Math.max(0, this.mods.sessionTime - this.simTime);
    if (!this.warned25s && this.timeLeft <= 25.0 && this.timeLeft > 0) {
      this.warned25s = true;
      this.uiEvents.push({ type: 'scan', x: this.x, y: this.y, z: this.z, amount: -25 });
    }
    if (this.timeLeft <= 0) {
      this.finished = true;
      this.unbankedAtEnd = this.cargo.length;
      this.progression.totalRuns += 1;
      if (this.score > this.bestScore) {
        this.bestScore = Math.round(this.score);
        this.progression.bestScore = this.bestScore;
      }
      saveProgression(this.progression);
      return;
    }

    if (this.scanCd > 0) this.scanCd = Math.max(0, this.scanCd - dt);
    if (this.shiftCd > 0) this.shiftCd = Math.max(0, this.shiftCd - dt);
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    if (this.ejectCd > 0) this.ejectCd = Math.max(0, this.ejectCd - dt);
    if (this.catapultTimer > 0) this.catapultTimer = Math.max(0, this.catapultTimer - dt);
    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.8);

    // Base Radar Lvl 3: automatic orbital pulse emitted from the central outpost every 12s!
    if (this.mods.baseAutoScanInterval > 0) {
      this.autoScanTimer -= dt;
      if (this.autoScanTimer <= 0 && !this.scanActive) {
        this.autoScanTimer = this.mods.baseAutoScanInterval;
        this.scanActive = true;
        this.scanTime = 0;
        this.scanRadius = 0;
        this.scanOriginX = 0;
        this.scanOriginZ = 0;
        this.pushEvent({ type: 'auto_scan', x: 0, y: 0, z: 0 });
      }
    }

    // 1. Space: Strictly 1 verb — safe long-range seismic scan wave (zero physical force!)
    if (input.scanPressed && this.scanCd <= 0 && !this.scanActive) {
      this.scanActive = true;
      this.scanTime = 0;
      this.scanRadius = 0;
      this.scanOriginX = this.x;
      this.scanOriginZ = this.z;
      this.scanCd = this.mods.scanCooldown;
      this.scans += 1;
      this.pushEvent({ type: 'scan', x: this.x, y: this.y, z: this.z });
    }

    if (this.scanActive) {
      const prevR = this.scanRadius;
      this.scanTime += dt;
      this.scanRadius = this.scanTime * SIM_CONFIG.scanSpeed;
      for (let i = 0; i < this.veins.length; i++) {
        const v = this.veins[i];
        if (v.respawn > 0) continue;
        const d = Math.hypot(v.x - this.scanOriginX, v.z - this.scanOriginZ);
        if (d >= prevR - 4.5 && d <= this.scanRadius + 4.5) {
          v.revealedUntil = this.simTime + this.mods.scanRevealTtl;
        }
      }
      if (this.scanRadius >= this.mods.scanRange) {
        this.scanActive = false;
      }
    }

    // 2. S + Shift: Emergency Plasma Vent / Top-Block Ballast Eject (no conflict with Space!)
    const wantsEject = input.backward && input.shiftPressed && this.ejectCd <= 0 && this.cargo.length > 0;
    if (wantsEject) {
      let idx = -1;
      for (let i = this.cargo.length - 1; i >= 0; i--) {
        if (this.cargo[i].cls === 'P') {
          idx = i;
          break;
        }
      }
      if (idx === -1) idx = this.cargo.length - 1;
      const ejected = this.cargo.splice(idx, 1)[0];
      this.spawnDroppedBlock(ejected.cls, true);
      this.phi *= 0.45;
      this.phiVel *= 0.25;
      this.ejectCd = 0.85;
      this.ejects += 1;
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
      this.pushEvent({ type: 'eject', cls: ejected.cls, x: this.x, y: this.y, z: this.z });
    } else if ((input.shiftPressed || input.shiftHeld) && this.shiftCd <= 0 && !input.backward) {
      // Shift: Kinetic Ram-Scoop Burst
      this.shiftTimer = SIM_CONFIG.shiftDuration;
      this.shiftCd = this.mods.shiftCooldown;
    }

    // 3. Kinetic Triplet physical state (strict M_mix = 1.0 + real Rover/Base upgrade physics!)
    const nC = this.countClass('C');
    const nP = this.countClass('P');
    const nB = this.countClass('B');

    let totalMass = 1.0;
    for (let i = 0; i < this.cargo.length; i++) {
      totalMass += SIM_CONFIG.classMass[this.cargo[i].cls];
    }

    const pBoost = nP === 0 ? 1.0 : nP === 1 ? 1.95 : 2.12;
    const pTorque = nP === 0 ? 1.0 : nP === 1 ? 2.15 : 2.38;
    let driveAccel = (24.0 * pTorque * this.mods.baseDriveMult) / Math.pow(totalMass, 0.38);
    let maxSpeed = (13.5 * pBoost * this.mods.baseSpeedMult) / (1.0 + 0.10 * Math.max(0, totalMass - 1.5));
    const uphillG = (16.0 * (1.0 + 0.14 * nC)) / (1.0 + 0.62 * nP);
    const rollExcite = (1.0 + 0.30 * nC + 1.05 * nP) * this.mods.gyroRollScale;
    const rollDamp = 1.0 + 3.85 * nB;
    const ramBonus = (1.0 + 0.70 * nB + 0.60 * nP) * this.mods.ramMult;

    if (this.shiftTimer > 0) {
      driveAccel *= 1.32;
      maxSpeed *= 1.18;
    }
    if (this.catapultTimer > 0) {
      driveAccel *= 1.55;
      maxSpeed += this.mods.catapultSpeedBoost * 0.65;
    }

    // 4. Chassis kinematics on smooth analytical heightfield (1 rigid body)
    const { h, gx, gz } = this.terrain.sample(this.x, this.z);
    this.y = h;

    const throttle = (input.forward ? 1 : 0) - (input.backward ? 0.75 : 0);
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0); // +1 = left (+yaw), -1 = right (-yaw)
    this.steerVisual += (steerInput - this.steerVisual) * Math.min(1, dt * 14);

    const curSpeed = Math.hypot(this.vx, this.vz);
    const turnRate = 2.55 / (1.0 + 0.025 * curSpeed);
    const reverseSign = this.fwdSpeed < -1.0 ? -1 : 1;
    this.yaw += steerInput * reverseSign * turnRate * dt;

    // Right-handed basis: fwd = (+sin(yaw), 0, +cos(yaw)), right = fwd x up = (-cos(yaw), 0, +sin(yaw))
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);

    let fwdSpd = this.vx * fwdX + this.vz * fwdZ;
    let latSpd = this.vx * rightX + this.vz * rightZ;

    const slopeFwd = gx * fwdX + gz * fwdZ;
    const slopeRight = gx * rightX + gz * rightZ;

    const axFwd = throttle * driveAccel - uphillG * slopeFwd;
    const drag = (0.055 * fwdSpd * Math.abs(fwdSpd)) / Math.max(1.0, maxSpeed) + 0.48 * fwdSpd;
    fwdSpd += (axFwd - drag) * dt;
    fwdSpd = Math.max(-9.0, Math.min(maxSpeed * 1.15, fwdSpd));

    // Lateral grip (Ballast B anchors cross-slope slide by +55% per block!)
    const latGrip = 5.5 * (1.0 + 0.55 * nB);
    latSpd += (-11.0 * slopeRight - latGrip * latSpd) * dt;

    this.vx = fwdX * fwdSpd + rightX * latSpd;
    this.vz = fwdZ * fwdSpd + rightZ * latSpd;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.fwdSpeed = fwdSpd;
    this.speed = Math.hypot(this.vx, this.vz);
    this.wheelSpin += fwdSpd * dt * 1.65;

    // Soft crater rim boundary at R = 200m
    const rNow = Math.hypot(this.x, this.z);
    if (rNow > SIM_CONFIG.arenaRadius) {
      const nx = this.x / rNow;
      const nz = this.z / rNow;
      this.x = nx * SIM_CONFIG.arenaRadius;
      this.z = nz * SIM_CONFIG.arenaRadius;
      const vn = this.vx * nx + this.vz * nz;
      if (vn > 0) {
        this.vx -= 1.4 * vn * nx;
        this.vz -= 1.4 * vn * nz;
      }
    }
    this.y = this.terrain.sample(this.x, this.z).h;

    // 5. Smooth second-order roll pendulum phi (NO dtheta/dt -> 100% immune to noise/mesh seams!)
    // Centrifugal roll pushes away from turn center; cross-slope tips downhill
    const centrifugal = -steerInput * turnRate * fwdSpd * 0.036;
    const crossTorque = -slopeRight * 1.48;
    const pJitter =
      nP > 0 ? 0.28 * nP * Math.sin(this.simTime * 7.5 + this.seed) * (this.speed / 16.0) : 0;
    const targetTorque = (crossTorque + centrifugal + pJitter) * (rollExcite / rollDamp);

    const stiffness = 14.0;
    const damping = 6.2 * (1.0 + 0.35 * nB);
    const phiAcc = stiffness * (targetTorque - this.phi) - damping * this.phiVel;
    this.phiVel += phiAcc * dt;
    this.phi += this.phiVel * dt;

    // Fragile Crystal spill when |phi| >= 1.0 (visually tumbles down the 10-25 deg slope!)
    if (Math.abs(this.phi) >= 1.0) {
      let cIdx = -1;
      for (let i = this.cargo.length - 1; i >= 0; i--) {
        if (this.cargo[i].cls === 'C') {
          cIdx = i;
          break;
        }
      }
      if (cIdx !== -1) {
        const lost = this.cargo.splice(cIdx, 1)[0];
        this.spawnDroppedBlock(lost.cls, false);
        this.spills += 1;
        this.phi *= 0.48;
        this.phiVel *= 0.2;
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.55);
        this.pushEvent({ type: 'spill', cls: lost.cls, x: this.x, y: this.y, z: this.z });
      } else {
        this.phi = Math.max(-0.99, Math.min(0.99, this.phi));
      }
    }

    // 6. Honest kinetic vein extraction (strict <= 6.5m check every single tick, zero teleport!)
    const ramPower =
      this.speed *
      Math.pow(totalMass, 0.45) *
      ramBonus *
      (this.shiftTimer > 0 ? 1.45 : 0.75);

    for (let i = 0; i < this.veins.length; i++) {
      const v = this.veins[i];
      if (v.respawn > 0) {
        v.respawn = Math.max(0, v.respawn - dt);
        continue;
      }

      const d = Math.hypot(v.x - this.x, v.z - this.z);
      if (d <= this.mods.grabRadius && this.cargo.length < this.mods.maxSlots) {
        const hardness = v.cls === 'C' ? rockHardness(v.r) : 12.0;
        const instantRam = ramPower >= hardness;
        const rate = instantRam ? 1.0 / 0.20 : 1.0 / 1.25;
        if (!instantRam) {
          this.vx *= 1.0 - 1.4 * dt;
          this.vz *= 1.0 - 1.4 * dt;
        }
        v.extractProgress += rate * dt;
        if (v.extractProgress >= 1.0) {
          const val = SIM_CONFIG.baseValue[v.cls] * radialMultiplier(v.r);
          this.cargo.push({ cls: v.cls, value: val, spawnR: v.r });
          v.respawn = 24.0;
          v.extractProgress = 0;
          v.revealedUntil = 0;
          if (instantRam) {
            this.hitstopTimer = 0.032; // crisp tactile shatter punch!
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.4);
            this.pushEvent({ type: 'shatter', cls: v.cls, x: v.x, y: v.y, z: v.z, amount: Math.round(val) });
          } else {
            this.pushEvent({ type: 'pickup', cls: v.cls, x: v.x, y: v.y, z: v.z, amount: Math.round(val) });
          }
        }
      } else if (v.extractProgress > 0) {
        v.extractProgress = Math.max(0, v.extractProgress - 2.5 * dt);
      }
    }

    // 7. Central Evacuation Ramp: 0s drive-through unload + banks C/P/B into Base Stockpile + Catapult boost!
    if (rNow <= this.mods.rampRadius && this.cargo.length > 0) {
      let raw = 0;
      const deliveredBag: ResourceBag = { C: 0, P: 0, B: 0 };
      for (let i = 0; i < this.cargo.length; i++) {
        const item = this.cargo[i];
        raw += item.value;
        deliveredBag[item.cls] += 1;
        this.runDelivered[item.cls] += 1;
        addBankedMineral(this.progression, item.cls, 1);
      }
      const isHotDrop = this.speed > 14.0;
      const gained = Math.round(raw * (isHotDrop ? this.mods.hotDropMult : 1.0));
      this.score += gained;
      if (this.score > this.bestScore) {
        this.bestScore = Math.round(this.score);
        this.progression.bestScore = this.bestScore;
      }
      saveProgression(this.progression);
      this.cargo.length = 0;
      this.phi *= 0.3;
      this.phiVel = 0;
      this.deliveries += 1;
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);

      // Base Induction Catapult launches rover straight back into the crater!
      if (this.mods.catapultSpeedBoost > 0) {
        this.catapultTimer = this.mods.catapultDuration;
        const boostV = this.mods.catapultSpeedBoost;
        this.vx += fwdX * boostV * 0.6;
        this.vz += fwdZ * boostV * 0.6;
      }

      this.pushEvent({
        type: 'deliver',
        x: this.x,
        y: this.y,
        z: this.z,
        amount: gained,
        hotDrop: isHotDrop,
        deliveredBag,
      });
    }

    // 8. Simulate physically tumbling spilled/ejected mineral chunks down the 10-25 deg hills
    for (let i = this.dropped.length - 1; i >= 0; i--) {
      const b = this.dropped[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.dropped.splice(i, 1);
        continue;
      }
      const sample = this.terrain.sample(b.x, b.z);
      b.vy -= 22.0 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      if (b.y <= sample.h + 0.45) {
        b.y = sample.h + 0.45;
        if (b.vy < -2.0) {
          b.vy = -b.vy * 0.38;
        } else {
          b.vy = 0;
        }
        // Roll downhill along real terrain gradient!
        b.vx += (-sample.gx * 18.0 - b.vx * 0.9) * dt;
        b.vz += (-sample.gz * 18.0 - b.vz * 0.9) * dt;
      }
      b.rotX += b.vz * dt * 1.8;
      b.rotZ -= b.vx * dt * 1.8;
    }
  }

  private spawnDroppedBlock(cls: MineralClass, isEjected: boolean): void {
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);
    const side = this.phi >= 0 ? 1 : -1;

    const launchVx = isEjected
      ? this.vx - fwdX * 12.0 + rightX * side * 3.0
      : this.vx + rightX * side * 9.5;
    const launchVz = isEjected
      ? this.vz - fwdZ * 12.0 + rightZ * side * 3.0
      : this.vz + rightZ * side * 9.5;

    this.dropped.push({
      cls,
      x: this.x - fwdX * 1.4,
      y: this.y + 2.4,
      z: this.z - fwdZ * 1.4,
      vx: launchVx,
      vy: isEjected ? 6.5 : 5.2,
      vz: launchVz,
      rotX: 0,
      rotZ: 0,
      life: 5.5,
      isEjected,
    });
  }
}
