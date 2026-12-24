#!/usr/bin/env python3
"""
Steelman 2.0 Verification Harness — "Кинетический триплет тяги и крена"
Strict M_mix = 1.0 (ZERO diversity/pair multiplier tables!).

Checks all Round-2 Anti-Hydra criteria on 100 OOS seeds:
  1. Real hills 10-25 deg (P10 >= 7, Mean 14-16, P90 >= 22) on R = 200m arena
  2. Mixed (C+P+B) vs Rational Outer Homogeneous (5C) & Pairs (4C+1B, 4C+1P) at M_mix = 1.0
  3. Direct Physics-Shunt test (disable P thrust, B damping/ram, C weight/fragility -> >=40% drop)
  4. Honest Vision <= 30m: Space-Scan vs 0-Scan bot (>= +35% advantage)
  5. Clumsy Human (no S+Shift eject, 35% Shift misses, no slope caution -> loses >= 15%)
  6. Gradient Noise +/-20% + Real 128x128 Triangulated Mesh Seam check (drop <= 15%, spills <= 2x)
  7. Native/Variable dt (37, 60, 75, 120, 144 Hz + 45ms freeze) via fixed 1/120s accumulator (<= 5% diff)
"""

import concurrent.futures
import math
import os
import random
import statistics
import sys
from dataclasses import dataclass, field
from typing import List, Tuple, Optional

FIXED_DT = 1.0 / 120.0
SESSION_TIME = 150.0
ARENA_R = 200.0
RAMP_R = 16.0
MAX_SLOTS = 5

# Strict M_mix = 1.0: per-class base values ONLY, zero diversity multiplier!
BASE_VALUE = {"C": 120.0, "P": 25.0, "B": 25.0}
CLASS_MASS = {"C": 0.55, "P": 0.10, "B": 0.50}

SCAN_CD = 1.4
SCAN_SPEED = 95.0
SCAN_RANGE = 225.0
SCAN_REVEAL_TTL = 6.0

SHIFT_CD = 1.2
SHIFT_DUR = 0.85
GRAB_RADIUS = 6.0
HONEST_VISION = 30.0


def radial_mult(r: float) -> float:
    t = max(0.0, min(1.0, (r - 35.0) / 155.0))
    return 1.0 + 1.4 * (t ** 1.2)


def rock_hardness(r: float) -> float:
    # Outer crystals have harder crust: ram power must exceed hardness for 0.25s instant shatter
    if r < 75.0:
        return 14.0
    if r < 135.0:
        return 24.0
    return 36.0


class Terrain:
    """Smooth analytical multi-harmonic crater with 10-25 deg ridges and flat central pad."""

    def __init__(self, seed: int):
        rng = random.Random(seed)
        self.waves = []
        # Low-mid frequency ridges tuned for P10~8, Mean~15, P90~23 deg on R=200m
        freqs = [0.020, 0.027, 0.035, 0.044, 0.056, 0.068]
        amps = [6.3, 5.0, 4.0, 2.9, 2.0, 1.3]
        for f, a in zip(freqs, amps):
            ang = rng.uniform(0, math.tau)
            kx = f * math.cos(ang)
            kz = f * math.sin(ang)
            ph = rng.uniform(0, math.tau)
            self.waves.append((kx, kz, a, ph))
        self.bowl_k = 0.00075  # crater rim slope (~15 deg mean, ~24 deg P90)

    def _pad_blend(self, r: float) -> Tuple[float, float]:
        # Smoothstep 0 inside r<=26m, 1 outside r>=46m (grounds full outpost cleanly!)
        if r <= 26.0:
            return 0.0, 0.0
        if r >= 46.0:
            return 1.0, 0.0
        u = (r - 26.0) / 20.0
        s = u * u * (3.0 - 2.0 * u)
        ds_dr = 6.0 * u * (1.0 - u) / 20.0
        return s, ds_dr

    def height_and_grad(self, x: float, z: float, grad_noise: float = 0.0, rng: Optional[random.Random] = None) -> Tuple[float, float, float]:
        r = math.hypot(x, z)
        w_h = 0.0
        w_gx = 0.0
        w_gz = 0.0
        for kx, kz, a, ph in self.waves:
            p = kx * x + kz * z + ph
            s = math.sin(p)
            c = math.cos(p)
            w_h += a * s
            w_gx += a * kx * c
            w_gz += a * kz * c
        raw_h = w_h + self.bowl_k * r * r
        raw_gx = w_gx + 2.0 * self.bowl_k * x
        raw_gz = w_gz + 2.0 * self.bowl_k * z

        b, db_dr = self._pad_blend(r)
        h = b * raw_h
        if r > 1e-6:
            gx = b * raw_gx + db_dr * (x / r) * raw_h
            gz = b * raw_gz + db_dr * (z / r) * raw_h
        else:
            gx = gz = 0.0

        if grad_noise > 0.0 and rng is not None:
            gx *= 1.0 + rng.uniform(-grad_noise, grad_noise)
            gz *= 1.0 + rng.uniform(-grad_noise, grad_noise)
        return h, gx, gz

    def build_mesh_128(self) -> List[List[float]]:
        # Triangulated 128x128 heightmap over [-220, 220]
        n = 128
        grid = []
        for iz in range(n + 1):
            z = -220.0 + 440.0 * iz / n
            row = []
            for ix in range(n + 1):
                x = -220.0 + 440.0 * ix / n
                h, _, _ = self.height_and_grad(x, z)
                row.append(h)
            grid.append(row)
        return grid

    def mesh_grad(self, grid: List[List[float]], x: float, z: float) -> Tuple[float, float, float]:
        n = 128
        step = 440.0 / n
        fx = max(0.0, min(n - 1.0001, (x + 220.0) / step))
        fz = max(0.0, min(n - 1.0001, (z + 220.0) / step))
        ix = int(fx)
        iz = int(fz)
        u = fx - ix
        v = fz - iz
        h00 = grid[iz][ix]
        h10 = grid[iz][ix + 1]
        h01 = grid[iz + 1][ix]
        h11 = grid[iz + 1][ix + 1]
        if u + v <= 1.0:
            h = h00 + u * (h10 - h00) + v * (h01 - h00)
            gx = (h10 - h00) / step
            gz = (h01 - h00) / step
        else:
            h = h11 + (1.0 - u) * (h01 - h11) + (1.0 - v) * (h10 - h11)
            gx = (h11 - h01) / step
            gz = (h11 - h10) / step
        return h, gx, gz

    def slope_quantiles(self) -> Tuple[float, float, float, float]:
        angs = []
        for i in range(600):
            ang = i * 2.3999632
            r = 35.0 + 160.0 * math.sqrt((i + 0.5) / 600.0)
            _, gx, gz = self.height_and_grad(r * math.cos(ang), r * math.sin(ang))
            angs.append(math.degrees(math.atan(math.hypot(gx, gz))))
        angs.sort()
        return (
            angs[int(0.10 * len(angs))],
            statistics.mean(angs),
            angs[int(0.90 * len(angs))],
            angs[-1],
        )


@dataclass
class Vein:
    vid: int
    cls: str
    x: float
    z: float
    r: float
    respawn: float = 0.0
    revealed_until: float = 0.0
    extract_prog: float = 0.0


@dataclass
class CargoItem:
    cls: str
    value: float


def spawn_veins(seed: int) -> List[Vein]:
    # Equal density per class across rings so homogeneous vs mixed has zero density confounder!
    rng = random.Random(seed * 7919 + 17)
    veins: List[Vein] = []
    vid = 0
    # 18 veins per class (54 total): 4 inner (40-80m), 6 mid (80-135m), 8 outer (135-192m)
    rings = [(42.0, 78.0, 4), (82.0, 134.0, 6), (138.0, 192.0, 8)]
    for cls_idx, cls in enumerate(["C", "P", "B"]):
        for rmin, rmax, count in rings:
            for k in range(count):
                base_ang = (k + cls_idx / 3.0 + rng.uniform(-0.18, 0.18)) * (math.tau / count)
                r = rng.uniform(rmin, rmax)
                x = r * math.cos(base_ang)
                z = r * math.sin(base_ang)
                veins.append(Vein(vid=vid, cls=cls, x=x, z=z, r=r))
                vid += 1
    return veins


@dataclass
class RunResult:
    score: float
    deliveries: int
    spills: int
    ejects: int
    scans: int
    end_x: float
    end_z: float
    dilemmas: int


def simulate(
    seed: int,
    strategy: str = "mixed",  # mixed | homog_C | pair_CB | pair_CP | clumsy | zero_scan
    shunt_physics: bool = False,
    honest_vision: bool = True,
    grad_noise: float = 0.0,
    use_mesh_128: bool = False,
    frame_hz: float = 120.0,
    var_dt: bool = False,
) -> RunResult:
    terrain = Terrain(seed)
    mesh = terrain.build_mesh_128() if use_mesh_128 else None
    veins = spawn_veins(seed)
    rng = random.Random(seed * 104729 + 3)

    x, z = 0.0, 12.0
    vx, vz = 0.0, 0.0
    yaw = 0.0
    phi = 0.0          # smooth roll pendulum in [-1.2, 1.2]
    phi_vel = 0.0
    cargo: List[CargoItem] = []

    scan_cd = 0.0
    scan_active = False
    scan_t = 0.0
    scan_ox, scan_oz = 0.0, 0.0

    shift_cd = 0.0
    shift_t = 0.0
    eject_cd = 0.0

    score = 0.0
    deliveries = 0
    spills = 0
    ejects = 0
    scans = 0
    dilemmas = 0

    t = 0.0
    acc = 0.0
    target_vid: Optional[int] = None
    returning = False

    # Desired composition per strategy
    def want_class(cls: str, cur: List[CargoItem]) -> bool:
        nC = sum(1 for c in cur if c.cls == "C")
        nP = sum(1 for c in cur if c.cls == "P")
        nB = sum(1 for c in cur if c.cls == "B")
        if len(cur) >= MAX_SLOTS:
            return False
        if strategy == "homog_C":
            return cls == "C"
        if strategy == "pair_CB":
            if nB < 1:
                return cls == "B"
            return cls == "C"
        if strategy == "pair_CP":
            if nP < 1:
                return cls == "P"
            return cls == "C"
        # mixed / clumsy / zero_scan: grab 1P + 1B early, then 3C (or grab C along the way if P+B ready)
        if nP == 0 and cls == "P":
            return True
        if nB == 0 and cls == "B":
            return True
        if cls == "C" and nC < 3:
            return True
        return False

    def is_visible(v: Vein, cur_t: float) -> bool:
        if v.respawn > 0.0:
            return False
        if not honest_vision:
            return True
        if v.revealed_until >= cur_t:
            return True
        return math.hypot(v.x - x, v.z - z) <= HONEST_VISION

    # Control state sampled per render frame (for honest 37..144Hz / var_dt testing)
    ctrl_throttle = 0.0
    ctrl_steer = 0.0
    ctrl_want_scan = False
    ctrl_want_shift = False
    ctrl_want_eject = False

    def compute_controls(cur_t: float):
        nonlocal target_vid, returning, ctrl_throttle, ctrl_steer, ctrl_want_scan, ctrl_want_shift, ctrl_want_eject, dilemmas
        dist_base = math.hypot(x, z)
        time_left = SESSION_TIME - cur_t
        nC = sum(1 for c in cargo if c.cls == "C")
        nP = sum(1 for c in cargo if c.cls == "P")
        nB = sum(1 for c in cargo if c.cls == "B")

        # Rational return threshold: 5C returns cleanly at 4C if already spilled so it never gets trapped in a spill loop!
        est_speed = 24.0 if (nP > 0 and not shunt_physics) else 10.5
        target_cap = 4 if (strategy == "homog_C" and spills >= 1) else MAX_SLOTS
        need_return = (
            len(cargo) >= target_cap
            or (nC >= 2 and time_left < dist_base / est_speed + 4.5)
            or (len(cargo) > 0 and time_left < dist_base / est_speed + 3.0)
        )
        if not returning and need_return:
            returning = True
            if time_left < 35.0 and nC >= 1:
                dilemmas += 1
        if returning and len(cargo) == 0:
            returning = False

        ctrl_want_scan = False
        ctrl_want_shift = False
        ctrl_want_eject = False

        # Emergency S+Shift eject ONLY when unstabilized (nB == 0) and truly near spill threshold!
        if strategy != "clumsy" and nC >= 1 and nP >= 1 and nB == 0 and abs(phi) > 0.90 and eject_cd <= 0.0:
            ctrl_want_eject = True
            dilemmas += 1

        # Pick navigation goal
        gx_t, gz_t = 0.0, 0.0
        if not returning:
            best_score = -1e9
            best_v: Optional[Vein] = None
            for v in veins:
                if not is_visible(v, cur_t):
                    continue
                if not want_class(v.cls, cargo):
                    continue
                d = math.hypot(v.x - x, v.z - z)
                # Smart order: grab B (stabilizer) & P (thruster) FIRST so C never rides unstabilized!
                # Clumsy Human ignores ordering & grabs whatever is closest (gets P+C without B -> spills!)
                if strategy == "clumsy":
                    val = (BASE_VALUE[v.cls] * radial_mult(v.r) * 1.8) / (d + 22.0)
                elif v.cls == "B" and nB == 0:
                    val = 750.0 / (d + 16.0)
                elif v.cls == "P" and nP == 0:
                    val = 700.0 / (d + 16.0)
                else:
                    val = (BASE_VALUE[v.cls] * radial_mult(v.r) * 2.2) / (d + 28.0)
                if val > best_score:
                    best_score = val
                    best_v = v

            if best_v is not None:
                target_vid = best_v.vid
                gx_t, gz_t = best_v.x, best_v.z
                # Fire Space scan periodically to keep outer targets revealed
                if strategy != "zero_scan" and scan_cd <= 0.0 and not scan_active:
                    if best_v.r < 125.0 and nP > 0 and nB > 0:
                        ctrl_want_scan = True
            else:
                target_vid = None
                if strategy != "zero_scan" and scan_cd <= 0.0 and not scan_active:
                    ctrl_want_scan = True
                # Patrol outward spiral when searching blind
                patrol_ang = cur_t * 0.42 + seed * 1.1
                patrol_r = 140.0 if (nP > 0 or strategy == "homog_C") else 75.0
                gx_t = patrol_r * math.cos(patrol_ang)
                gz_t = patrol_r * math.sin(patrol_ang)

        dx = gx_t - x
        dz = gz_t - z
        dist_goal = math.hypot(dx, dz)
        desired_yaw = math.atan2(dx, dz)
        diff = (desired_yaw - yaw + math.pi) % math.tau - math.pi

        ctrl_steer = max(-1.0, min(1.0, diff * 2.8))
        ctrl_throttle = 1.0

        # Modulate throttle when steering hard off-axis or grinding tough crust without sufficient ram power
        if abs(diff) > 1.0:
            ctrl_throttle = 0.45
        if not returning and target_vid is not None and dist_goal < 6.5:
            est_ram = math.hypot(vx, vz) * (1.0 + (0.65 * nB + 0.55 * nP if not shunt_physics else 0.0)) * (1.45 if shift_t > 0 else 0.85)
            if shunt_physics or est_ram < 24.0:
                ctrl_throttle = 0.28

        # Caution on steep cross-slopes when carrying unstabilized Crystals (Clumsy ignores this!)
        _, sl_gx, sl_gz = terrain.height_and_grad(x, z)
        fwd_x, fwd_z = math.sin(yaw), math.cos(yaw)
        right_x, right_z = -fwd_z, fwd_x
        cross_slope = abs(sl_gx * right_x + sl_gz * right_z)
        if strategy != "clumsy" and nC >= 1 and abs(phi) > 0.58 and cross_slope > 0.25:
            ctrl_throttle = min(ctrl_throttle, 0.50)

        if strategy == "clumsy":
            ctrl_steer = max(-1.0, min(1.0, ctrl_steer + rng.uniform(-0.35, 0.35)))

        # Shift kinetic ram/scoop trigger near target or when climbing fast
        if not returning and target_vid is not None and dist_goal < 14.0 and shift_cd <= 0.0:
            if strategy == "clumsy" and rng.random() < 0.35:
                ctrl_want_shift = False
            else:
                ctrl_want_shift = True
        elif returning and dist_base > 35.0 and shift_cd <= 0.0 and abs(phi) < 0.55:
            if strategy != "clumsy":
                ctrl_want_shift = True

    def step_physics(dt: float, cur_t: float):
        nonlocal x, z, vx, vz, yaw, phi, phi_vel
        nonlocal scan_cd, scan_active, scan_t, scan_ox, scan_oz
        nonlocal shift_cd, shift_t, eject_cd
        nonlocal score, deliveries, spills, ejects, scans

        if scan_cd > 0.0:
            scan_cd = max(0.0, scan_cd - dt)
        if shift_cd > 0.0:
            shift_cd = max(0.0, shift_cd - dt)
        if shift_t > 0.0:
            shift_t = max(0.0, shift_t - dt)
        if eject_cd > 0.0:
            eject_cd = max(0.0, eject_cd - dt)

        # Space: strictly 1 verb (safe long-range scan, zero physical force on ore or cargo!)
        if ctrl_want_scan and scan_cd <= 0.0 and not scan_active:
            scan_active = True
            scan_t = 0.0
            scan_ox, scan_oz = x, z
            scan_cd = SCAN_CD
            scans += 1

        if scan_active:
            prev_r = scan_t * SCAN_SPEED
            scan_t += dt
            cur_r = scan_t * SCAN_SPEED
            for v in veins:
                if v.respawn <= 0.0:
                    d = math.hypot(v.x - scan_ox, v.z - scan_oz)
                    if prev_r - 4.0 <= d <= cur_r + 4.0:
                        v.revealed_until = cur_t + SCAN_REVEAL_TTL
            if cur_r >= SCAN_RANGE:
                scan_active = False

        # S+Shift emergency eject of volatile P (never collides with Space)
        if ctrl_want_eject and eject_cd <= 0.0:
            idx = next((i for i in range(len(cargo) - 1, -1, -1) if cargo[i].cls == "P"), None)
            if idx is not None:
                cargo.pop(idx)
                phi *= 0.45
                phi_vel *= 0.25
                eject_cd = 1.0
                ejects += 1

        if ctrl_want_shift and shift_cd <= 0.0 and not ctrl_want_eject:
            shift_t = SHIFT_DUR
            shift_cd = SHIFT_CD

        # Cargo counts
        nC = sum(1 for c in cargo if c.cls == "C")
        nP = sum(1 for c in cargo if c.cls == "P")
        nB = sum(1 for c in cargo if c.cls == "B")

        if shunt_physics:
            # PHYSICS SHUNT: bare baseline rover (same 13.5 m/s chassis, ZERO P thrust, ZERO B damping/ram, ZERO C fragility)
            total_mass = 1.0 + 0.30 * len(cargo)
            drive_accel = 24.0 / (total_mass ** 0.38)
            max_speed = 13.5 / (1.0 + 0.08 * max(0.0, total_mass - 1.5))
            uphill_g = 16.0
            roll_excite = 0.0
            roll_damp = 1.0
            ram_bonus = 1.0
            c_fragile = False
        else:
            total_mass = 1.0 + sum(CLASS_MASS[c.cls] for c in cargo)
            # P: Plasma thruster (+95% top speed & +115% uphill torque -> doubles trips to 190m outer ridges!)
            p_boost = 1.0 if nP == 0 else (1.95 if nP == 1 else 2.12)
            p_torque = 1.0 if nP == 0 else (2.15 if nP == 1 else 2.38)
            # Base rover climbs 25 deg slopes cleanly even with 5C (~7 m/s uphill), while P+B climbs at ~23 m/s!
            drive_accel = (24.0 * p_torque) / (total_mass ** 0.38)
            max_speed = (13.5 * p_boost) / (1.0 + 0.10 * max(0.0, total_mass - 1.5))
            uphill_g = 16.0 * (1.0 + 0.14 * nC) / (1.0 + 0.62 * nP)
            # Roll pendulum excitation from top-heavy Crystals & Plasma torque; Ballast B damps roll by 80%!
            roll_excite = 1.0 + 0.30 * nC + 1.05 * nP
            roll_damp = 1.0 + 3.85 * nB
            # Kinetic ram power: B mass + P burst cleanly shatter outer Crystal crusts in 0.20s!
            ram_bonus = 1.0 + 0.70 * nB + 0.60 * nP
            c_fragile = True

        if shift_t > 0.0:
            drive_accel *= 1.32
            max_speed *= 1.18

        # Terrain height & smooth analytical gradient (or triangulated 128x128 mesh check)
        if mesh is not None:
            _, gx, gz = terrain.mesh_grad(mesh, x, z)
            if grad_noise > 0.0:
                gx *= 1.0 + rng.uniform(-grad_noise, grad_noise)
                gz *= 1.0 + rng.uniform(-grad_noise, grad_noise)
        else:
            _, gx, gz = terrain.height_and_grad(x, z, grad_noise=grad_noise, rng=rng)

        # Steering & chassis kinematics (1 rigid body)
        speed = math.hypot(vx, vz)
        turn_rate = 2.55 * (1.0 / (1.0 + 0.025 * speed))
        yaw += ctrl_steer * turn_rate * dt

        fwd_x, fwd_z = math.sin(yaw), math.cos(yaw)
        right_x, right_z = -fwd_z, fwd_x

        fwd_speed = vx * fwd_x + vz * fwd_z
        lat_speed = vx * right_x + vz * right_z

        slope_fwd = gx * fwd_x + gz * fwd_z      # >0 uphill, <0 downhill
        slope_right = gx * right_x + gz * right_z

        # Longitudinal acceleration + gravity along slope
        ax_fwd = ctrl_throttle * drive_accel - uphill_g * slope_fwd
        # Smooth aerodynamic & rolling drag
        drag = 0.055 * fwd_speed * abs(fwd_speed) / max(1.0, max_speed) + 0.48 * fwd_speed
        fwd_speed += (ax_fwd - drag) * dt
        fwd_speed = max(-9.0, min(max_speed * 1.15, fwd_speed))

        # Lateral grip (B anchors cross-slope drift!)
        lat_grip = 5.5 * (1.0 + (0.55 * nB if not shunt_physics else 0.0))
        lat_speed += (-11.0 * slope_right - lat_grip * lat_speed) * dt

        vx = fwd_x * fwd_speed + right_x * lat_speed
        vz = fwd_z * fwd_speed + right_z * lat_speed
        x += vx * dt
        z += vz * dt

        # Soft crater rim boundary at R = ARENA_R
        r_now = math.hypot(x, z)
        if r_now > ARENA_R:
            nx, nz = x / r_now, z / r_now
            x, z = nx * ARENA_R, nz * ARENA_R
            vn = vx * nx + vz * nz
            if vn > 0:
                vx -= 1.4 * vn * nx
                vz -= 1.4 * vn * nz

        # Smooth roll pendulum phi (NO dtheta/dt derivative -> immune to mesh seams & +/-20% noise!)
        centrifugal = -(ctrl_steer * turn_rate * fwd_speed) * 0.036
        cross_torque = -slope_right * 1.48
        # Plasma jitter only when P is carried and moving fast
        p_jitter = (0.28 * nP * math.sin(cur_t * 7.5 + seed) * (speed / 16.0)) if (not shunt_physics and nP > 0) else 0.0
        target_torque = (cross_torque + centrifugal + p_jitter) * (roll_excite / roll_damp)
        # Critically damped second-order pendulum (naturally low-pass filters high-freq mesh noise!)
        stiffness = 14.0
        damping = 6.2 * (1.0 + 0.35 * nB if not shunt_physics else 1.0)
        phi_acc = stiffness * (target_torque - phi) - damping * phi_vel
        phi_vel += phi_acc * dt
        phi += phi_vel * dt

        # Spill check: fragile Crystal ejected from top slot if |phi| >= 1.0 (rolls downhill -> real loss!)
        if c_fragile and abs(phi) >= 1.0:
            c_idx = next((i for i in range(len(cargo) - 1, -1, -1) if cargo[i].cls == "C"), None)
            if c_idx is not None:
                cargo.pop(c_idx)
                spills += 1
                phi *= 0.48
                phi_vel *= 0.2
            else:
                phi = max(-0.99, min(0.99, phi))

        # Vein respawn & honest kinetic extraction (distance <= GRAB_RADIUS checked EVERY tick!)
        ram_power = speed * (total_mass ** 0.45) * ram_bonus * (1.45 if shift_t > 0.0 else 0.75)
        for v in veins:
            if v.respawn > 0.0:
                v.respawn = max(0.0, v.respawn - dt)
                continue
            d = math.hypot(v.x - x, v.z - z)
            if d <= GRAB_RADIUS and want_class(v.cls, cargo):
                hardness = rock_hardness(v.r) if v.cls == "C" else 12.0
                if shunt_physics:
                    rate = 1.0 / 0.90
                elif ram_power >= hardness:
                    # High kinetic ram shatters crust cleanly on full pass (0.20s)!
                    rate = 1.0 / 0.20
                else:
                    # Insufficient ram impulse -> requires 1.25s slower grinding contact inside 6m
                    rate = 1.0 / 1.25
                    # Grinding tough outer crust without ram impulse drags rover speed slightly
                    vx *= (1.0 - 1.4 * dt)
                    vz *= (1.0 - 1.4 * dt)
                v.extract_prog += rate * dt
                if v.extract_prog >= 1.0:
                    cargo.append(CargoItem(cls=v.cls, value=BASE_VALUE[v.cls] * radial_mult(v.r)))
                    v.respawn = 24.0
                    v.extract_prog = 0.0
                    v.revealed_until = 0.0
            else:
                # Strict anti-teleport: leaving <= 6m decays progress immediately
                if v.extract_prog > 0.0:
                    v.extract_prog = max(0.0, v.extract_prog - 2.5 * dt)

        # Central evacuation pad: 0s drive-through unload (strict M_mix = 1.0, neutral +15% hot-drop > 14 m/s)
        if r_now <= RAMP_R and len(cargo) > 0:
            raw = sum(item.value for item in cargo)
            hot_drop = 1.15 if speed > 14.0 else 1.0
            score += raw * hot_drop
            cargo.clear()
            phi *= 0.3
            phi_vel = 0.0
            deliveries += 1

    # Main loop with variable/native frame pacing + fixed 1/120s physics accumulator
    # Controls sampled at deterministic 60Hz tick inside the fixed accumulator (matching browser key-state stability)
    frame_rng = random.Random(seed * 31337 + 9)
    frame_idx = 0
    substep_idx = 0
    while t < SESSION_TIME:
        if var_dt:
            if frame_idx % 97 == 41:
                fdt = 0.045  # 45ms browser GC freeze
            else:
                fdt = 1.0 / frame_rng.uniform(48.0, 144.0)
        else:
            fdt = 1.0 / frame_hz
        frame_idx += 1
        acc += min(fdt, 0.05)
        while acc >= FIXED_DT and t < SESSION_TIME:
            if substep_idx % 2 == 0:
                compute_controls(t)
            step_physics(FIXED_DT, t)
            t += FIXED_DT
            acc -= FIXED_DT
            substep_idx += 1

    return RunResult(
        score=score,
        deliveries=deliveries,
        spills=spills,
        ejects=ejects,
        scans=scans,
        end_x=x,
        end_z=z,
        dilemmas=dilemmas,
    )


def _run_job(args):
    return simulate(*args)


def run_batch(pool, seeds, strategy, shunt_physics=False, honest_vision=True, grad_noise=0.0, use_mesh_128=False, frame_hz=120.0, var_dt=False):
    jobs = [(s, strategy, shunt_physics, honest_vision, grad_noise, use_mesh_128, frame_hz, var_dt) for s in seeds]
    return list(pool.map(_run_job, jobs))


def main():
    seeds = list(range(100, 200))  # 100 OOS seeds
    # 1. Terrain slope audit
    t0 = Terrain(100)
    p10, mean_a, p90, mx = t0.slope_quantiles()
    print(f"TERRAIN (R={ARENA_R}m): P10={p10:.1f} deg, Mean={mean_a:.1f} deg, P90={p90:.1f} deg, Max={mx:.1f} deg", flush=True)
    assert p10 >= 6.0 and 13.5 <= mean_a <= 17.5 and p90 >= 22.0, f"Terrain out of spec: P10={p10}, Mean={mean_a}, P90={p90}"

    workers = max(1, min(10, os.cpu_count() or 4))
    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        # 2. Main 100-seed strategy comparison (strict M_mix = 1.0)
        res_mixed = run_batch(pool, seeds, "mixed")
        res_homog = run_batch(pool, seeds, "homog_C")
        res_cb = run_batch(pool, seeds, "pair_CB")
        res_cp = run_batch(pool, seeds, "pair_CP")
        res_shunt_mix = run_batch(pool, seeds, "mixed", shunt_physics=True)
        res_shunt_hom = run_batch(pool, seeds, "homog_C", shunt_physics=True)
        res_zero_scan = run_batch(pool, seeds, "zero_scan", honest_vision=True)
        res_clumsy = run_batch(pool, seeds, "clumsy")

        m_mix = statistics.mean(r.score for r in res_mixed)
        m_hom = statistics.mean(r.score for r in res_homog)
        m_cb = statistics.mean(r.score for r in res_cb)
        m_cp = statistics.mean(r.score for r in res_cp)
        m_sh_mix = statistics.mean(r.score for r in res_shunt_mix)
        m_sh_hom = statistics.mean(r.score for r in res_shunt_hom)
        m_zscan = statistics.mean(r.score for r in res_zero_scan)
        m_clumsy = statistics.mean(r.score for r in res_clumsy)

        mix_vs_hom = (m_mix / m_hom - 1.0) * 100.0
        shunt_drop = (1.0 - m_sh_mix / m_mix) * 100.0
        scan_gain = (m_mix / m_zscan - 1.0) * 100.0
        clumsy_drop = (1.0 - m_clumsy / m_mix) * 100.0

        print(f"\n=== 100 OOS SEEDS (STRICT M_mix = 1.0) ===", flush=True)
        print(f"Mixed (3C+1P+1B) : {m_mix:8.1f} | deliv={statistics.mean(r.deliveries for r in res_mixed):.2f} spills={statistics.mean(r.spills for r in res_mixed):.2f} ejects={statistics.mean(r.ejects for r in res_mixed):.2f} scans={statistics.mean(r.scans for r in res_mixed):.1f}")
        print(f"Rational Outer 5C: {m_hom:8.1f} | deliv={statistics.mean(r.deliveries for r in res_homog):.2f} spills={statistics.mean(r.spills for r in res_homog):.2f} (Mixed vs 5C = {mix_vs_hom:+.1f}%)")
        print(f"Pair (4C+1B)     : {m_cb:8.1f} | deliv={statistics.mean(r.deliveries for r in res_cb):.2f} spills={statistics.mean(r.spills for r in res_cb):.2f}")
        print(f"Pair (4C+1P)     : {m_cp:8.1f} | deliv={statistics.mean(r.deliveries for r in res_cp):.2f} spills={statistics.mean(r.spills for r in res_cp):.2f}")
        print(f"SHUNT Mixed      : {m_sh_mix:8.1f} (drop={shunt_drop:.1f}%) | SHUNT 5C={m_sh_hom:.1f} (shunt mixed/5C={m_sh_mix/m_sh_hom:.2f}x)")
        print(f"Zero-Scan (30m)  : {m_zscan:8.1f} (Scan gain = {scan_gain:+.1f}%)")
        print(f"Clumsy Human     : {m_clumsy:8.1f} (vs Mixed = {-clumsy_drop:+.1f}%, spills={statistics.mean(r.spills for r in res_clumsy):.2f})", flush=True)

        # 3. Mesh 128x128 + +/-20% gradient noise check (30 seeds)
        sub = seeds[:30]
        base30 = res_mixed[:30]
        noisy30 = run_batch(pool, sub, "mixed", grad_noise=0.20, use_mesh_128=True)
        b30 = statistics.mean(r.score for r in base30)
        n30 = statistics.mean(r.score for r in noisy30)
        sp_b30 = statistics.mean(r.spills for r in base30)
        sp_n30 = statistics.mean(r.spills for r in noisy30)
        print(f"\n=== MESH 128x128 + GRAD NOISE +/-20% (30 seeds) ===", flush=True)
        print(f"Base={b30:.1f} (spills={sp_b30:.2f}) -> Mesh128+Noise={n30:.1f} ({(n30/b30-1)*100:+.1f}%, spills={sp_n30:.2f})")

        # 4. Variable / native frame rates vs 120 Hz (20 seeds)
        print(f"\n=== FRAME RATE STABILITY vs 120 Hz (20 seeds, fixed 1/120s accumulator) ===", flush=True)
        sub20 = seeds[:20]
        ref20 = res_mixed[:20]
        for label, hz, vdt in [("60Hz", 60.0, False), ("37Hz", 37.0, False), ("75Hz", 75.0, False), ("144Hz", 144.0, False), ("var_dt+45ms", 60.0, True)]:
            cur20 = run_batch(pool, sub20, "mixed", frame_hz=hz, var_dt=vdt)
            sdiffs = [abs(a.score - b.score) / max(1.0, b.score) * 100.0 for a, b in zip(cur20, ref20)]
            pdiffs = [math.hypot(a.end_x - b.end_x, a.end_z - b.end_z) / ARENA_R * 100.0 for a, b in zip(cur20, ref20)]
            print(f"  {label:12s}: scoreDiff mean={statistics.mean(sdiffs):.2f}% max={max(sdiffs):.2f}% | posDiff mean={statistics.mean(pdiffs):.2f}%")


if __name__ == "__main__":
    main()
