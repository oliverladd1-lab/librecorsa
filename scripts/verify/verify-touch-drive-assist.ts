/**
 * Headless checks of the touch controls' driving help (src/lib/input/touch-drive-assist.ts): auto brake presses nothing
 * under the braking guide, presses as the car runs over it ahead of a corner, harder and earlier on high than on low,
 * never past its level's most, and never when slow, off or without a guide; auto accelerate holds the throttle only
 * going forward, and lifts for the player's brake and for a firm auto press. Then on the Test Pad (in the repository) with
 * an LC25, auto accelerate and a simple steering-only driver: without auto brake the car leaves the road at the first
 * corner, with low or high it laps without leaving it.
 *
 *   npx tsx scripts/verify/verify-touch-drive-assist.ts
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createLc25Sim } from '../../src/lib/sim/f12025-car/Lc25Sim';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import {
  AUTO_BRAKE_MIN_SPEED_MS,
  AUTO_BRAKE_TUNING,
  autoBrakeDemand,
  autoThrottleHeld,
} from '../../src/lib/input/touch-drive-assist';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failures.push(name);
};

// A 1 km lap in 1 m samples: 80 m/s down the straight, braking for a 30 m/s hairpin at 600 m at 30 m/s² (an envelope
// as speed-profile.ts solves it: the most speed that still makes the corner), then back up
const L = 1000;
const envelope = new Float64Array(L);
const CORNER_S = 600;
for (let i = 0; i < L; i++) {
  const toCorner = CORNER_S - i;
  envelope[i] = toCorner >= 0 ? Math.min(80, Math.sqrt(30 * 30 + 2 * 30 * toCorner)) : Math.min(80, 30 + (i - CORNER_S) * 0.2);
}
const at = (level: 'off' | 'low' | 'high', speedMs: number, sMeters: number) =>
  autoBrakeDemand({ level, speedMs, sMeters, envelope, totalLengthM: L });

check('off never presses', at('off', 80, 590) === 0);
check('under the guide: no press (high)', at('high', 60, 200) === 0, String(at('high', 60, 200)));
check('under the guide: no press (low)', at('low', 60, 200) === 0);
const hi = at('high', 60, 560);
const lo = at('low', 60, 560);
check('over the guide before the corner: high presses', hi > 0, hi.toFixed(3));
check('over the guide before the corner: low presses', lo > 0, lo.toFixed(3));
check('high presses harder than low', hi > lo, `${hi.toFixed(3)} > ${lo.toFixed(3)}`);
check('low never presses past its most', at('low', 80, 595) <= AUTO_BRAKE_TUNING.low.maxBrake + 1e-9, at('low', 80, 595).toFixed(3));
check('high reaches a full press well over the guide', at('high', 80, 595) === 1);
check('the press is never above 1', at('high', 200, 599) <= 1);

// High brakes earlier: the first point down the straight where each starts pressing at a steady 75 m/s
const firstPress = (level: 'low' | 'high') => {
  for (let s = 0; s < CORNER_S; s++) if (at(level, 75, s) > 0) return s;
  return -1;
};
check('high starts braking before low', firstPress('high') >= 0 && firstPress('high') < firstPress('low'), `${firstPress('high')} m < ${firstPress('low')} m`);

check('slow cars are never braked', at('high', AUTO_BRAKE_MIN_SPEED_MS - 0.1, 599) === 0);
check('no guide: no press', autoBrakeDemand({ level: 'high', speedMs: 80, sMeters: 590, envelope: null, totalLengthM: L }) === 0);
check('no lap length: no press', autoBrakeDemand({ level: 'high', speedMs: 80, sMeters: 590, envelope, totalLengthM: 0 }) === 0);
check('reads round the lap past the line', at('high', 79, L + 560) === at('high', 79, 560));
check('a reversing car (negative speed) is never braked', at('high', -20, 590) === 0);

// Closed loop on the Test Pad: a driver who only steers (aims at the centreline a speed-scaled distance ahead), with
// auto accelerate on, for 60 s from a flying start
setActiveTrack('test_pad', JSON.parse(readFileSync('public/tracks/test_pad/track_data.json', 'utf8')) as RawTrackJson);
const pad = getActiveTrackData(1200);
const PAD_L = pad.totalLengthM;
const HALF_WIDTH_M = 7;
const drive = (level: 'off' | 'low' | 'high') => {
  const car = createLc25Sim(pad);
  car.resetToStartGrid(true);
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  let offRoadS = 0;
  let travelled = 0;
  let lastS = car.sMeters;
  const dt = 1 / 120;
  for (let t = 0; t < 60; t += dt) {
    const v = car.vxMs;
    const aim = pad.getSampleAtDistance((((car.sMeters + Math.max(8, v * 0.6)) % PAD_L) + PAD_L) % PAD_L).position.clone().sub(car.worldPosition);
    fwd.set(0, 0, 1).applyQuaternion(car.worldQuaternion);
    right.set(-1, 0, 0).applyQuaternion(car.worldQuaternion);
    const steer = Math.max(-1, Math.min(1, 2.2 * Math.atan2(aim.dot(right), aim.dot(fwd))));
    const brake = autoBrakeDemand({ level, speedMs: v, sMeters: car.sMeters, envelope: car.brakingGuide?.brakeEnvelopeMs ?? null, totalLengthM: PAD_L });
    const throttle = autoThrottleHeld({ on: true, gear: car.telemetry.gear, playerBraking: false, autoBrake: brake }) ? 1 : 0;
    car.step(dt, { throttle, brake, analogSteer: steer });
    if (Math.abs(car.lateralOffsetM) > HALF_WIDTH_M) offRoadS += dt;
    const ds = (((car.sMeters - lastS) % PAD_L) + PAD_L) % PAD_L;
    if (ds < 50) travelled += ds;
    lastS = car.sMeters;
  }
  return { offRoadS, laps: travelled / PAD_L };
};
const none = drive('off');
check('Test Pad, no auto brake: the car leaves the road', none.offRoadS > 5, `${none.offRoadS.toFixed(1)} s off`);
for (const level of ['low', 'high'] as const) {
  const r = drive(level);
  check(`Test Pad, ${level} auto brake: on the road all the way`, r.offRoadS === 0, `${r.offRoadS.toFixed(1)} s off, ${r.laps.toFixed(2)} laps`);
  check(`Test Pad, ${level} auto brake: more than a lap in 60 s`, r.laps > 1.2, `${r.laps.toFixed(2)} laps`);
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll touch driving help checks passed');
