/**
 * Flying-lap starts (src/lib/sim/simulator-car.ts). A hot lap (practice, the time trial, qualifying, a test day) starts
 * before the last corner or corner complex (`hotLapStartPoint`), as in GT7's time trials, at no more than the car's own
 * pace there (`hotLapStartSpeedMs`), so the speed it crosses the line at is earned through those corners. It is handed
 * over at speed with no yaw rate and its wheel straight, so hands-off it must keep its tyres on the asphalt and clear
 * of the barriers for its first second at full throttle (`startPose`, `startHandsOffRunM`). A race's rolling start
 * keeps the final straight (`flyingStartPoint`).
 *
 *   npx tsx scripts/verify/verify-flying-start.ts [--tracks a,b] [--line-cars lc26,amg-gt3]
 *
 * Unit checks on made-up circuits, then on every circuit layout this copy has: every car placed for a hot lap, at no
 * more than its own pace, with a corner it brakes for between it and the line, then a second at full throttle with no
 * steering on the full physics and the circuit's colliders, all four tyres on road or kerb and no wall contact; then
 * the autopilot drives a few cars from there to the line, whose speed there must be the car's own (its drive plan's,
 * within `LINE_SPEED_TOLERANCE`, or else its own a lap on), and the timed lap starts at the line. Hill climbs have no
 * flying lap.
 */
import fs from 'node:fs';
import * as THREE from 'three';
import { VEHICLE_MODELS } from '../../src/lib/cars/vehicle-models';
import { createGroundHit, WALL_SEGMENT_STRIDE, type GroundQuery, type WallQuery } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import {
  flyingStartPoint,
  flyingStartSpeedMs,
  hotLapStartPoint,
  START_HANDS_OFF_S,
  startHandsOffRunM,
  startPose,
  type SimulatorCar,
} from '../../src/lib/sim/simulator-car';
import { trackColliders } from '../../src/lib/sim/track-colliders';
import { type BuiltTrackData, getActiveTrackData, type RawTrackJson, setActiveTrack } from '../../src/lib/track-data';
import type { VehicleModelId } from '../../src/types/f1';
import { loadGlbGeometry, trackModelFiles } from '../lib/glb-geometry';
import { hasFile, noteSkip } from '../lib/hosted-files';
import { ownPaceFor, ownSpeedAt } from '../../src/lib/sim/own-pace';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

const DT = 1 / 120;
/**
 * How far the speed a car crosses the line at may be from its own pace there (share): the autopilot drives the circuit's
 * plan or its own driver, not the drive plan the own pace comes from (5 % apart at Oschersleben for the LC26). The
 * start before the hot-lap rework handed a GT3 270 km/h at Chang's line, where it carries 129
 */
const LINE_SPEED_TOLERANCE = 0.12;
/** ... or against its speed at the line a lap on */
const LINE_SPEED_LAP_TOLERANCE = 0.03;
const argv = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const CARS = Object.keys(VEHICLE_MODELS) as VehicleModelId[];
/** The cars the autopilot drives from the start to the line on each circuit: the F1 car, a GT3, a road car */
const LINE_CARS = (opt('line-cars')?.split(',') ?? ['lc26', 'amg-gt3', 'nissan-r32-jtcc']) as VehicleModelId[];
const ASPHALT = new Set(['road', 'kerb']);
const hit = createGroundHit();

/** Degrees the car's nose points right (+) or left of the road's tangent where it stands */
function headingOffRoadDeg(car: SimulatorCar, track: BuiltTrackData): number {
  const f = new THREE.Vector3(0, 0, 1).applyQuaternion(car.worldQuaternion);
  const smp = track.getSampleAtDistance(car.sMeters);
  const along = f.x * smp.tangent.x + f.z * smp.tangent.z;
  const across = (f.x * smp.binormal.x + f.z * smp.binormal.z) / Math.hypot(smp.binormal.x, smp.binormal.z);
  return THREE.MathUtils.radToDeg(Math.atan2(across, along));
}

/** Runs a car hands-off at full throttle for `seconds`, tracking asphalt retention, wall contact, and lap validity */
function handsOffRun(
  car: SimulatorCar,
  ground: GroundQuery,
  seconds: number
): { onS: number; wallContactS: number; lapInvalid: boolean } {
  let onS = seconds;
  let wallContactS = 0;
  let lapInvalid = false;
  for (let k = 0; k < Math.round(seconds / DT); k++) {
    car.step(DT, { throttle: 1, brake: 0, analogSteer: 0 });
    if (onS === seconds) {
      for (const w of car.wheels) {
        if (!ground.query(w.worldPos.x, w.worldPos.z, w.worldPos.y + 1, hit) || !ASPHALT.has(hit.surface)) {
          onS = (k + 1) * DT;
          break;
        }
      }
    }
    wallContactS = Math.max(wallContactS, car.telemetry.f12026?.wallContactS ?? 0);
    if (car.telemetry.lapInvalid) lapInvalid = true;
  }
  return { onS, wallContactS, lapInvalid };
}

/** The circuit's data and colliders, or null (with a note) where this copy doesn't have it */
function load(id: string): { track: BuiltTrackData; root: THREE.Object3D; ground: GroundQuery } | null {
  const data = `public/tracks/${id}/track_data.json`;
  if (!hasFile(data)) {
    noteSkip(id, data);
    return null;
  }
  const raw = JSON.parse(fs.readFileSync(data, 'utf8')) as Omit<RawTrackJson, 'metadata'> & {
    metadata: Omit<RawTrackJson['metadata'], 'mesh'> & { mesh?: RawTrackJson['metadata']['mesh'] };
  };
  if (!raw.metadata.mesh) {
    console.log(`  SKIP  ${id}: no mesh metadata (procedural circuit)`);
    return null;
  }
  const files = trackModelFiles({ id, meshUrl: raw.metadata.mesh.url });
  if (!hasFile(files.path)) {
    noteSkip(id, files.path);
    return null;
  }
  if (files.shared && !hasFile(files.shared)) {
    noteSkip(id, files.shared);
    return null;
  }
  setActiveTrack(id, raw);
  const track = getActiveTrackData(1200);
  const root = loadGlbGeometry(files.path, files.shared);
  return { track, root, ground: trackColliders(root).ground! };
}

// ---- Synthetic unit checks (no hosted circuit files required) ----
console.log('Flying-start placement, exit-speed cap, and barrier-clearance unit checks');
{
  const wrapS = (s: number, L: number) => ((s % L) + L) % L;

  // 1. Slow-exit final straight (Circuit de la Sarthe 1982 pattern: Ford Chicane ends at L-80 m, S/F optV = 195 km/h < 200)
  const L1 = 13646;
  const sartheLike = {
    totalLengthM: L1,
    getSampleAtDistance(s: number) {
      const w = wrapS(s, L1);
      const rel = w > L1 / 2 ? w - L1 : w; // negative before S/F
      if (rel <= -80 && rel >= -140) return { optimalSpeedKmh: 100 + Math.max(0, rel + 100) * 0.9, curvature: 0.012 };
      const speed = Math.max(100, Math.min(260, 195 + rel * 0.95));
      return { optimalSpeedKmh: speed, curvature: 0.0003 };
    },
  };
  const sp1 = flyingStartPoint(sartheLike);
  const d1 = sp1.cornerS === null ? -1 : ((((sp1.s - sp1.cornerS + L1 / 2) % L1) + L1) % L1) - L1 / 2;
  const v1Kmh = flyingStartSpeedMs(sartheLike, sp1, sp1.s, () => 75, (0.9 * sartheLike.getSampleAtDistance(sp1.cornerS ?? sp1.s).optimalSpeedKmh) / 3.6) * 3.6;
  const opt1 = sartheLike.getSampleAtDistance(sp1.s).optimalSpeedKmh;
  check(
    'unit: slow-exit straight places s past chicane with cornerS behind s',
    sp1.cornerS !== null && d1 >= 0 && sp1.s < L1 - 40 && sp1.s > L1 - 80,
    `s=L${(sp1.s - L1).toFixed(0)}m, cornerS=${sp1.cornerS === null ? 'null' : `L${(sp1.cornerS - L1).toFixed(0)}m`}, d=${d1.toFixed(0)}m`
  );
  check(
    'unit: slow-exit straight caps speed realistically (never 270 km/h wrap)',
    v1Kmh <= opt1 && v1Kmh >= 90 && v1Kmh < 160,
    `${v1Kmh.toFixed(1)} km/h (opt ${opt1.toFixed(1)} km/h)`
  );

  // 2. High-speed sweeper > 200 km/h (Riverside T9 / Watkins Glen Short pattern)
  const L2 = 5000;
  const sweeperTrack = {
    totalLengthM: L2,
    getSampleAtDistance(s: number) {
      const w = wrapS(s, L2);
      const rel = w > L2 / 2 ? w - L2 : w;
      const inSweeper = rel <= -275 && rel >= -480;
      return { optimalSpeedKmh: inSweeper ? 240 : 280, curvature: inSweeper ? 0.0075 : 0.0005 };
    },
  };
  const sp2 = flyingStartPoint(sweeperTrack);
  check(
    'unit: fast sweeper (> 200 km/h) ends straight before the corner',
    sp2.cornerS !== null && sp2.s > L2 - 275 && sp2.cornerS <= sp2.s,
    `s=L${(sp2.s - L2).toFixed(0)}m, cornerS=${sp2.cornerS === null ? 'null' : `L${(sp2.cornerS - L2).toFixed(0)}m`}`
  );

  // 3. S/F immediately after tight hairpin (Spielberg Inner / Dunsfold / VIR Patriot pattern)
  const L3 = 2000;
  const tightExitTrack = {
    totalLengthM: L3,
    getSampleAtDistance(s: number) {
      const w = wrapS(s, L3);
      const rel = w > L3 / 2 ? w - L3 : w;
      // Hairpin peaks at -40 m (curv 0.045), straightens toward S/F (-15 m curv 0.008)
      const curv = rel <= -15 ? Math.min(0.05, 0.008 + Math.max(0, -15 - rel) * 0.0015) : 0.006;
      return { optimalSpeedKmh: 120, curvature: curv };
    },
  };
  const sp3 = flyingStartPoint(tightExitTrack);
  const v3Kmh = flyingStartSpeedMs(tightExitTrack, sp3, sp3.s, () => 75, (0.9 * 120) / 3.6) * 3.6;
  check(
    'unit: tight corner at S/F picks straightest spot & caps cornering speed',
    sp3.cornerS === sp3.s && sp3.s === L3 - 15 && v3Kmh < 110,
    `s=L${(sp3.s - L3).toFixed(0)}m, v=${v3Kmh.toFixed(1)} km/h`
  );

  // 4. startPose barrier avoidance when road asphalt extends past a pit wall (Sarthe 1982 pit-wall pattern)
  const straightTrack = {
    getSampleAtDistance(s: number) {
      return {
        position: new THREE.Vector3(0, 0, s),
        tangent: new THREE.Vector3(0, 0, 1),
        binormal: new THREE.Vector3(1, 0, 0),
      };
    },
  };
  // Road collider covers lat [-4.5, +7.5] (extending into pit lane), while pit wall stands at x = +4.78 for z = 0..100
  const roadGround: GroundQuery = {
    query(x, _z, _y, out) {
      if (x >= -4.5 && x <= 7.5) {
        out.height = 0;
        out.nx = 0;
        out.ny = 1;
        out.nz = 0;
        out.surface = 'road';
        return true;
      }
      return false;
    },
  };
  const segs = new Float32Array(WALL_SEGMENT_STRIDE);
  segs[0] = 4.78; segs[1] = -20; segs[2] = 4.78; segs[3] = 120; segs[4] = -1; segs[5] = 2; segs[6] = -1; segs[7] = 0;
  const pitWall: WallQuery = {
    segments: segs,
    near(_x, _z, _r, out) {
      out[0] = 0;
      return 1;
    },
  };
  const fp = { halfWidthM: 1.0, frontM: 1.8, rearM: 1.8 };
  const poseNoWalls = startPose(straightTrack, roadGround, 0, 3.6, () => 3.6, -3.5, 3.5, fp, startHandsOffRunM(35), null);
  const poseWithWalls = startPose(straightTrack, roadGround, 0, 3.6, () => 3.6, -3.5, 3.5, fp, startHandsOffRunM(35), pitWall);
  // Car right edge along the hands-off run must stay at least 0.5 m clear of x = 4.78 (i.e. right edge <= 4.28)
  const fx = Math.sin(poseWithWalls.yawRad);
  const fz = Math.cos(poseWithWalls.yawRad);
  let maxRightEdge = -Infinity;
  for (let d = 0; d <= startHandsOffRunM(35); d += 2) {
    const cx = poseWithWalls.x + fx * d;
    for (const along of [fp.frontM, -fp.rearM]) {
      const rx = cx + fx * along + fz * fp.halfWidthM;
      if (rx > maxRightEdge) maxRightEdge = rx;
    }
  }
  check(
    'unit: startPose steers/shifts clear of pit wall inside road collider',
    poseNoWalls.lateral === 3.6 && maxRightEdge <= 4.78 - 0.5 + 1e-3,
    `no-walls lat=${poseNoWalls.lateral.toFixed(2)}m, with-walls lat=${poseWithWalls.lateral.toFixed(2)}m, maxRight=${maxRightEdge.toFixed(2)}m (wall 4.78m)`
  );

  // 5. Hot lap: before the last corner complex, on calm road
  type Bit = { from: number; to: number; v: number; curv?: number; brake?: boolean };
  const madeUp = (L: number, bits: Bit[]) => ({
    totalLengthM: L,
    getSampleAtDistance(s: number) {
      const rel = wrapS(s, L) - L;
      for (const b of bits) {
        if (rel >= b.from && rel < b.to) {
          // A braking bit slows toward the line
          const v = b.brake ? b.v + (b.to - rel) * 0.5 : b.v;
          return { optimalSpeedKmh: v, curvature: b.curv ?? 0 };
        }
      }
      return { optimalSpeedKmh: 300, curvature: 0 };
    },
  });
  // Final straight, a hairpin with its braking zone, a 60 m chute, a chicane, then a long straight
  const L5 = 4000;
  const complex = madeUp(L5, [
    { from: -300, to: 0, v: 250 },
    { from: -360, to: -300, v: 90, curv: 0.03 },
    { from: -460, to: -360, v: 90, brake: true },
    { from: -520, to: -460, v: 200 },
    { from: -600, to: -520, v: 150, curv: 0.02 },
    { from: -700, to: -600, v: 150, brake: true },
  ]);
  const h5 = hotLapStartPoint(complex);
  check(
    'unit: hot lap starts on the straight before the corner complex',
    Math.abs(h5.entryS - L5 + 700) <= 5 && h5.s < h5.entryS - 100 && h5.s >= h5.entryS - 170,
    `start L${(h5.s - L5).toFixed(0)} m, complex entry L${(h5.entryS - L5).toFixed(0)} m, lead ${h5.leadM.toFixed(0)} m`
  );
  // A flat kink on the final straight is no corner: the start goes before the hairpin, not between them
  const kinked = madeUp(L5, [
    { from: -150, to: -135, v: 250, curv: 0.006 },
    { from: -300, to: 0, v: 250 },
    { from: -360, to: -300, v: 90, curv: 0.03 },
    { from: -460, to: -360, v: 90, brake: true },
  ]);
  const h6 = hotLapStartPoint(kinked);
  check('unit: a flat kink is no corner', Math.abs(h6.entryS - L5 + 460) <= 5, `complex entry L${(h6.entryS - L5).toFixed(0)} m, start L${(h6.s - L5).toFixed(0)} m`);
  // No calm road at all (a kart-like infield): a crawl, never in the tightest bend
  const h7 = hotLapStartPoint({ totalLengthM: 1000, getSampleAtDistance: (s: number) => {
    const rel = wrapS(s, 1000) - 1000;
    return rel >= -130 && rel < -110 ? { optimalSpeedKmh: 45, curvature: 0.06 } : { optimalSpeedKmh: 70, curvature: 0.03 };
  } });
  check(
    'unit: no calm road: at a crawl from the straightest spot near the line',
    h7.maxSpeedMs !== undefined && h7.maxSpeedMs < 10 && (h7.s - 1000 > -110 || h7.s - 1000 < -145),
    `start L${(h7.s - 1000).toFixed(0)} m at ${((h7.maxSpeedMs ?? 0) * 3.6).toFixed(0)} km/h`
  );
}

const yawOf = (car: SimulatorCar) => {
  const q = car.worldQuaternion;
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
};

/** Drives `car` on its autopilot to the line: its speed there (km/h), and whether the timed lap starts there */
function runToLine(car: SimulatorCar, L: number): { lineKmh: number | null; lapStarted: boolean; walls: number; invalid: boolean } {
  car.aiAutopilot = true;
  if (car.aiPaceScale !== undefined) car.aiPaceScale = 1;
  let prevS = car.sMeters;
  let walls = 0;
  let lastWall = car.telemetry.f12026?.wallImpact?.atMs ?? 0;
  let invalid = false;
  for (let t = 0; t < 400; t += DT) {
    car.step(DT, {});
    const wall = car.telemetry.f12026?.wallImpact;
    if (wall && wall.atMs !== lastWall) {
      lastWall = wall.atMs;
      if (wall.speedMs > 2) walls++;
    }
    if (car.telemetry.lapInvalid) invalid = true;
    if (car.sMeters < prevS - L / 2) {
      const lineKmh = car.vxMs * 3.6;
      // The next frames: the timed lap under way from the line, not the run-up
      car.step(DT, {});
      return { lineKmh, lapStarted: !car.telemetry.outLap && (car.telemetry.currentLapTimeMs ?? 0) < 100, walls, invalid };
    }
    prevS = car.sMeters;
  }
  return { lineKmh: null, lapStarted: false, walls, invalid };
}

console.log(`\nHot-lap starts: placed, ${START_HANDS_OFF_S} s hands-off for every car, the run to the line for ${LINE_CARS.join(', ')}`);
const index = JSON.parse(fs.readFileSync('public/tracks/index.json', 'utf8')) as { id: string; type?: string }[];
const CIRCUITS = opt('tracks')?.split(',') ?? index.filter((t) => t.type !== 'hillclimb').map((t) => t.id);
const runUps: string[] = [];
for (const id of CIRCUITS) {
  const c = load(id);
  if (!c) continue;
  const { track, root, ground } = c;
  if (track.pointToPoint) continue;
  const L = track.totalLengthM;
  const fsp = flyingStartPoint(track);
  const signedCornerDist =
    fsp.cornerS === null ? null : fsp.s === fsp.cornerS ? 0 : ((((fsp.s - fsp.cornerS + L / 2) % L) + L) % L) - L / 2;
  check(
    `${id}: rolling start's flyingStartPoint cornerS never ahead of s`,
    signedCornerDist === null || signedCornerDist >= -1e-6,
    `s=L${(fsp.s - L).toFixed(0)}m, cornerS=${fsp.cornerS === null ? 'null' : `L${(fsp.cornerS - L).toFixed(0)}m`}`
  );
  const hot = hotLapStartPoint(track);
  // Between the start and the line the circuit's car slows for a corner: the speed at the line is earned there
  let slowest = Infinity;
  for (let s = hot.s; s < L; s += 5) slowest = Math.min(slowest, track.getSampleAtDistance(s).optimalSpeedKmh);
  const startOpt = track.getSampleAtDistance(hot.s).optimalSpeedKmh;
  const lineOpt = track.getSampleAtDistance(L - 1).optimalSpeedKmh;
  check(
    `${id}: a corner it brakes for before the line`,
    slowest < 0.92 * Math.max(startOpt, lineOpt),
    `start L${(hot.s - L).toFixed(0)} m (entry L${(hot.entryS - L).toFixed(0)} m), circuit car ${startOpt.toFixed(0)} → ${slowest.toFixed(0)} → ${lineOpt.toFixed(0)} km/h at the line`
  );
  const runs = CARS.map((model) => {
    const car = VEHICLE_MODELS[model].createSim(track, root);
    car.resetToStartGrid(true);
    const pace = ownPaceFor(track, model, car.racingLineId ?? 'f1');
    const at = {
      s: car.sMeters - L,
      lateral: car.lateralOffsetM,
      speedKmh: car.vxMs * 3.6,
      ownKmh: pace ? ownSpeedAt(pace, hot.s) * 3.6 : Infinity,
      headDeg: headingOffRoadDeg(car, track),
    };
    return { model, ...at, ...handsOffRun(car, ground, START_HANDS_OFF_S) };
  });
  // Within 1 m and 0.1 km/h: a car set down off the centreline reads its lap distance and speed a little off the point's
  const misplaced = runs.filter((r) => Math.abs(r.s + L - hot.s) > 1 || r.speedKmh > r.ownKmh + 0.1 || r.speedKmh > 270.1);
  check(
    `${id}: every car at the start at no more than its own pace`,
    misplaced.length === 0,
    misplaced.map((r) => `${r.model} at L${r.s.toFixed(1)} m, ${r.speedKmh.toFixed(0)} km/h (own ${r.ownKmh.toFixed(0)})`).join(', ') ||
      `L${(hot.s - L).toFixed(0)} m, ${Math.min(...runs.map((r) => r.speedKmh)).toFixed(0)}..${Math.max(...runs.map((r) => r.speedKmh)).toFixed(0)} km/h`
  );
  const off = runs.filter((r) => r.onS < START_HANDS_OFF_S);
  check(
    `${id}: all four tyres on road or kerb, hands-off`,
    off.length === 0,
    off.length ? off.map((r) => `${r.model} off at ${r.onS.toFixed(2)} s (${r.lateral.toFixed(1)} m / ${r.headDeg.toFixed(1)}°)`).join(', ') : `max turn ${Math.max(...runs.map((r) => Math.abs(r.headDeg))).toFixed(1)}°`
  );
  const bad = runs.filter((r) => r.wallContactS > 0 || r.lapInvalid);
  check(`${id}: no wall contact, the lap still valid`, bad.length === 0, bad.map((r) => `${r.model}${r.wallContactS > 0 ? ` wall ${r.wallContactS.toFixed(2)} s` : ''}${r.lapInvalid ? ' invalid' : ''}`).join(', ') || 'every car');
  let runUpS = 0;
  for (let s = hot.s; s < L; s += 5) runUpS += 5 / Math.max(5, track.getSampleAtDistance(s).optimalSpeedKmh / 3.6);
  runUps.push(`${id} ${(L - hot.s).toFixed(0)} m / ${runUpS.toFixed(1)} s`);
  for (const model of LINE_CARS) {
    const car = VEHICLE_MODELS[model].createSim(track, root);
    car.resetToStartGrid(true);
    const pace = ownPaceFor(track, model, car.racingLineId ?? 'f1');
    const ownLine = pace ? ownSpeedAt(pace, 0) * 3.6 : null;
    const r = runToLine(car, L);
    // A hybrid's store (a car without one carries a 1 J placeholder)
    const hybrid = model === 'lc26' || (VEHICLE_MODELS[model].simProfile?.config.ers.ERS_MAX_CHARGE ?? 0) > 1000;
    const storePct = hybrid ? car.telemetry.ersBatteryPercent : null;
    let ok = r.lineKmh !== null && ownLine !== null && Math.abs(r.lineKmh - ownLine) <= LINE_SPEED_TOLERANCE * ownLine;
    let vs = `own pace ${ownLine?.toFixed(0) ?? '?'}`;
    // Off its own pace (an estimate): against the same car's next crossing, a lap on, instead. A hybrid car starts the
    // hot lap with the store full, as after a qualifying out-lap, so it may cross faster than on a lap that follows one
    if (!ok && r.lineKmh !== null && r.lapStarted) {
      const next = runToLine(car, L).lineKmh;
      ok = next !== null && r.lineKmh >= next * (1 - LINE_SPEED_LAP_TOLERANCE) && (storePct !== null || r.lineKmh <= next * (1 + LINE_SPEED_LAP_TOLERANCE));
      vs += `; a lap on ${next?.toFixed(0) ?? 'never'}${storePct !== null ? `, store ${storePct.toFixed(0)} % at the line` : ''}`;
    }
    check(
      `${id}: ${model} crosses the line at its own pace and the timed lap starts there`,
      ok && r.lapStarted && r.walls === 0,
      `${r.lineKmh?.toFixed(0) ?? 'never'} km/h at the line (${vs})${r.lapStarted ? '' : ', lap not started'}${r.walls ? `, ${r.walls} wall hits` : ''}${r.invalid ? ', run-up off the track' : ''}`
    );
  }
}
console.log(`\nRun-ups (circuit car's time): ${runUps.join('; ')}`);
if (failures.length) {
  console.log(`\n${failures.length} failed: ${failures.join('; ')}`);
  process.exit(1);
}
console.log('\nAll flying-start checks passed');
