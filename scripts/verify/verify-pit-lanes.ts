/**
 * Every circuit's pit lane (src/lib/sim/pit/pit-lane.ts), against its own lap:
 *   - the layouts with no pit lane have none (hill climbs, Dunsfold's teardrop, Spielberg's inner loop, the SpeedVegas kart circuit, and the test circuits);
 *   - a car driven down the lane joins it at the entry, is in the speed-limit zone for most of it, reaches every pit box,
 *     and its lap position only goes forward, crossing the line at most once;
 *   - a car running wide on either side of the lap, 1 to 6 m past the road edge, is never in the lane except where the
 *     lane leaves that side of the road (the entry);
 *   - the speed-limit zone is the circuit's own (its pit lines, `PIT_LIMIT_LINES`), and every real pit box is in it;
 *     at Chang and Okayama, whose entry lines lie 280-350 m down their entry roads, the limiter comes on at the limit
 *     board beside the line (`LIMIT_BOARDS`), not before it, and stays on to the exit line;
 *   - a car down the lane 1.5 m either side of its centreline stays in it from where it joins to the pit exit line;
 *   - with the circuit's model on disk: no wall crosses the lane, the boxes and the ground beside the lane end in a wall,
 *     down the speed-limit zone the ground is pit lane, at the drawn road's height (no car riding over it or sunk in),
 *     the entry and exit roads have no hole where the pit road is missing under the drawn road, and the player's pit
 *     box lies clear of the drawn road;
 *   - on the circuits driven for it (Barbagallo, Chang, Qiddiya, the Red Bull Ring, and Monaco, both Sachsenring layouts
 *     and Oschersleben, whose exit roads run along the lap's edge): a car turning in from the pit side of the road is
 *     never off the track before it is in the lane, one coming out of the lane is not off the track on the exit road,
 *     and a car on the exit road that never went in is;
 *   - the pit limiter comes on at the pit entry line and off at the pit exit line (a manual one too), and arriving
 *     over the limit is a speeding call once it lasts;
 *   - a car in the lane brushing its garages' walls (past its furthest box) is still in it;
 *   - with the circuit's model on disk, the pit roads drive as smooth as the circuit's own road: a car driven down the
 *     lane at 60 km/h, from the road before the entry to the road after the exit, shakes no more on the entry road, the
 *     lane or the exit road than on its own lap at that speed (`SHAKE_*`), and the ground down them (across a car's
 *     track) has no step or kink a tyre feels where the pit road meets anything (`KINK_*`); no wall stands unseen on
 *     the pit road (with the pit road both sides of it at one height and nothing drawn along it).
 * Circuits are read from public/tracks/<id>/track_data.json; a clone has only the RISE layouts, the rest SKIP.
 *
 *   npx tsx scripts/verify/verify-pit-lanes.ts [id ...] [--verbose] [--dir <folder of <id>/track_data.json>]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../../src/lib/track-data";
import { PIT_LIMIT_LINES, PitLaneTracker, type PitLaneModel } from "../../src/lib/sim/pit/pit-lane";
import { PitStopManager } from "../../src/lib/sim/pit/pit-stop";
import { pitBoxIndex } from "../../src/lib/sim/pit/ai-pit";
import { createPitBoxVisual } from "../../src/lib/render/pit-box-visual";
import { pitLaneWallExcluder, TrackWallQuery, WALL_SEGMENT_STRIDE, createGroundHit } from "../../src/lib/sim/f12026-car/TrackColliderQuery";
import { trackColliders } from "../../src/lib/sim/track-colliders";
import { createAmgGt3Sim } from "../../src/lib/sim/gt3/AmgGt3Sim";
import { loadTrackGeometry, trackModelFiles } from "../lib/glb-geometry";

const NO_PIT_LANE = new Set(["borgloh", "goodwood", "dunsfold", "spielberg_inner", "speedvegas_kart", "test_pad", "speed_test"]);
/**
 * The circuit's own pit speed-limit board, where it stands beside the entry line far down the entry road (world x/z,
 * track frame): the middle of the round "80" sign's face in each layout's model (Okayama's `misc.dds`, Chang's
 * `misc_AT.dds`; the three Okayama layouts share the venue but not its coordinates). A car driven down the lane has its
 * limiter come on within `BOARD_LIMITER_M` of the board, not further up the entry road
 */
const LIMIT_BOARDS: Record<string, readonly [number, number]> = {
  chang: [-612.6, 152.3],
  okayama: [443.8, 209.6],
  okayama_drift: [205.3, 85.0],
  okayama_piper: [205.3, 85.0],
};
const BOARD_LIMITER_M = 5;
const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const dirAt = args.indexOf("--dir");
const dir = dirAt >= 0 ? args[dirAt + 1] : "public/tracks";
const only = args.filter((a, i) => !a.startsWith("--") && !(dirAt >= 0 && i === dirAt + 1));
const dataOf = (id: string) => `${dir}/${id}/track_data.json`;
const ids = (only.length ? only : existsSync(dir) ? readdirSync(dir) : [])
  .filter((id) => existsSync(dataOf(id)))
  .sort();

/** Holes where the pit road is missing on the entry and exit roads: 1 m cells, at most this many per layout */
const MAX_ROAD_HOLES = 3;
/**
 * Down the speed-limit zone the ground lies within this of the drawn road's height (m): the pit road's heights are
 * smoothed and meet the ground they hand over to, a few centimetres off the drawn mesh near its edges
 */
const DRAWN_HEIGHT_M = 0.08;
/** Circuits whose pit entry and exit the track-limits drives check, with the lane metre a lap car runs onto the exit road */
const LIMITS_DRIVES: Record<string, { exitRoadM?: number }> = {
  barbagallo: {},
  chang: {},
  qiddiya: {},
  spielberg: { exitRoadM: 880 },
  // Exit roads that run along the lap's edge for 200 m past the pit exit line
  monaco: {},
  sachsenring: {},
  sachsenring_short: {},
  oschersleben: {},
};
/**
 * The shake a car feels down the pit roads: its vertical acceleration's standard deviation (g) at 60 km/h on each of
 * the entry road, the lane and the exit road (where at least `SHAKE_MIN_M` of it is driven) may be the lap's at that
 * speed times `SHAKE_RATIO`, or the lap's plus `SHAKE_MARGIN_G`, whichever is more. The drawn model's terraces gave
 * Las Vegas's lane 0.22 g against 0.035 g on its lap
 */
const SHAKE_KMH = 60;
const SHAKE_RATIO = 1.6;
const SHAKE_MARGIN_G = 0.05;
const SHAKE_MIN_M = 40;
/**
 * The pit roads' ground down the lane (lines `KINK_ACROSS` m either side of it, sampled every 0.1 m): where a sample of
 * the pit road's own layers, with its neighbours 0.5 m either way on them too, the bend a tyre rolls over at 60 km/h,
 * v²·h'' (g), is over `KINK_G` at no more than `KINK_SHARE` of them, and nowhere over `KINK_MAX_G` (the drawn model's
 * terraces: 27 % of Las Vegas's over, 8.7 g at worst; 17.6 g at Grobnik's exit)
 */
const KINK_ACROSS = [-1.2, -0.6, 0, 0.6, 1.2];
const KINK_G = 0.5;
const KINK_SHARE = 0.004;
const KINK_MAX_G = 5;
/**
 * Where the pit road meets anything else down those lines (one sample on its layers, the next 0.1 m on, not), the step
 * between them beyond the slope either side: at most `STEP_MAX_M` (Grobnik's exit had a 15 cm one, Istanbul's 27 cm)
 */
const STEP_MAX_M = 0.04;
/**
 * Walls standing unseen on the pit road: at most this many pieces per layout (the pit ground's edge walls round a hole
 * in both the drawing and the ground a metre or two across, as at VIR's Patriot course, are 1.2 m pieces)
 */
const MAX_UNSEEN_WALLS = 2;

let failures = 0;
const fail = (id: string, msg: string) => {
  failures++;
  console.log(`FAIL  ${id}: ${msg}`);
};
const wrap = (s: number, L: number) => ((s % L) + L) % L;
const wrapHalf = (d: number, L: number) => {
  const w = wrap(d, L);
  return w > L / 2 ? w - L : w;
};

for (const id of ids) {
  setActiveTrack(id, JSON.parse(readFileSync(dataOf(id), "utf8")) as RawTrackJson);
  const track = getActiveTrackData(1200);
  const L = track.totalLengthM;
  const lane = track.pitLane;
  if (NO_PIT_LANE.has(id)) {
    if (lane) fail(id, `expected no pit lane, got one of ${lane.rejoinM - lane.leaveM} m`);
    else console.log(`ok    ${id}: no pit lane`);
    continue;
  }
  if (!lane) {
    fail(id, "no pit lane");
    continue;
  }
  // 0. The circuit's own speed-limit zone, with every real box in it
  const lines = PIT_LIMIT_LINES[id];
  const rawBoxes = ((JSON.parse(readFileSync(dataOf(id), "utf8")) as { pitLane?: { boxes?: unknown[] } }).pitLane?.boxes ?? []).length;
  let zoneOff = false;
  if (lines?.start && lines.end) {
    const a = lane.nearestLaneM(lines.start[0], lines.start[1]).laneM;
    const b = lane.nearestLaneM(lines.end[0], lines.end[1]).laneM;
    const want = [Math.max(lane.leaveM, a), Math.min(lane.rejoinM, b)];
    if (Math.abs(lane.limitStartM - want[0]) > 1 || Math.abs(lane.limitEndM - want[1]) > 1) {
      zoneOff = true;
      fail(id, `limit zone ${lane.limitStartM.toFixed(1)}-${lane.limitEndM.toFixed(1)} m, its pit lines are at ${want[0].toFixed(1)}-${want[1].toFixed(1)} m`);
    }
  }
  if (lines && lane.limitKmh !== lines.kmh) {
    zoneOff = true;
    fail(id, `limit ${lane.limitKmh} km/h, the circuit's is ${lines.kmh}`);
  }
  if (lane.realBoxes && lane.boxes.length !== rawBoxes) {
    zoneOff = true;
    fail(id, `${rawBoxes - lane.boxes.length} of its ${rawBoxes} pit boxes lie outside the speed-limit zone`);
  }

  const offRoadAt = (x: number, z: number, hintS?: number) => {
    const p = track.projectWorldToTrack(x, z, hintS);
    return { off: Math.abs(p.lateralOffset) - p.sample.width / 2, s: p.s };
  };

  // 1. Down the lane, with the player's limiter (pit-stop.ts) fed what the car's physics reports
  const tracker = new PitLaneTracker(lane);
  const limiter = new PitStopManager(lane, "soft");
  let limiterOnAt: number | null = null;
  let limiterOffAt: number | null = null;
  let joinedAt: number | null = null;
  let leftAt: number | null = null;
  let inZoneM = 0;
  let prevS: number | null = null;
  let back = 0;
  let crossings = 0;
  let hint: number | undefined;
  let maxProjGap = 0;
  for (let m = 0; m <= lane.lengthM; m += 1) {
    const pt = lane.pointAt(m);
    const o = offRoadAt(pt.x, pt.z, hint);
    hint = o.s;
    const spot = tracker.update(pt.x, pt.z, o.off, o.s);
    const s = spot ? spot.trackS : o.s;
    limiter.update({ dtS: 1 / 60, lane: spot, trackS: s, speedMs: lane.limitKmh / 3.6, damage: 0, punctures: 0, canService: false });
    if (limiter.limiterOn && limiterOnAt === null) limiterOnAt = m;
    else if (!limiter.limiterOn && limiterOnAt !== null && limiterOffAt === null) limiterOffAt = m;
    if (spot) {
      if (joinedAt === null) joinedAt = m;
      if (spot.inLimitZone) inZoneM += 1;
      maxProjGap = Math.max(maxProjGap, Math.abs(wrapHalf(spot.trackS - o.s, L)));
    } else if (joinedAt !== null && leftAt === null) leftAt = m;
    if (prevS !== null) {
      const ds = wrapHalf(s - prevS, L);
      if (ds < -0.5) back++;
      if (prevS > L * 0.85 && s < L * 0.15) crossings++;
    }
    prevS = s;
  }
  if (joinedAt === null) fail(id, "a car driven down the lane never joins it");
  else if (joinedAt > lane.leaveM + 60) fail(id, `joins the lane ${Math.round(joinedAt - lane.leaveM)} m after it leaves the road`);
  const zoneLen = lane.limitEndM - lane.limitStartM;
  if (inZoneM < zoneLen * 0.9) fail(id, `in the limit zone for ${inZoneM} of its ${Math.round(zoneLen)} m`);
  if (back > 0) fail(id, `lap position went back ${back} times down the lane`);
  if (crossings > 1) fail(id, `crossed the line ${crossings} times down the lane`);
  // At the circuit's limit board, far down the entry road, the limiter comes on (not further up the entry road), and it
  // stays on to the pit exit line
  const board = LIMIT_BOARDS[id];
  if (board) {
    const boardM = lane.nearestLaneM(board[0], board[1]).laneM;
    const downEntry = `${(boardM - lane.leaveM).toFixed(0)} m down the entry road`;
    const fromBoard = limiterOnAt === null ? null : limiterOnAt - boardM;
    if (fromBoard === null) fail(id, `the pit limiter never comes on (its limit board is ${downEntry})`);
    else if (Math.abs(fromBoard) > BOARD_LIMITER_M)
      fail(id, `the pit limiter comes on ${Math.abs(fromBoard).toFixed(0)} m ${fromBoard < 0 ? "before" : "past"} its limit board (${downEntry}), not within ${BOARD_LIMITER_M} m of it`);
    else if (limiterOffAt === null || limiterOffAt < lane.limitEndM)
      fail(id, `the pit limiter goes off at lane ${limiterOffAt ?? "-"} m, not at the pit exit line (${lane.limitEndM.toFixed(0)} m)`);
    else if (verbose) console.log(`ok    ${id}: the pit limiter comes on ${fromBoard.toFixed(1)} m past its limit board (${downEntry}) and stays on to the pit exit line`);
  }
  // 1 m either side of the centreline (a car not glued to it) the car stays in the lane from where it joins to the exit
  // line, even where the lane runs along the road's edge
  let dropped = "";
  for (const across of [-1.5, 1.5]) {
    const t = new PitLaneTracker(lane);
    let hintA: number | undefined;
    let joined = false;
    for (let m = 0; m <= lane.limitEndM; m += 1) {
      const pt = lane.pointAt(m);
      const x = pt.x - pt.tz * across, z = pt.z + pt.tx * across;
      const o = offRoadAt(x, z, hintA);
      hintA = o.s;
      const spot = t.update(x, z, o.off, o.s);
      if (spot) joined = true;
      else if (joined && !dropped) dropped = `${across > 0 ? "+" : ""}${across} m at ${m} m`;
    }
    if (!joined && !dropped) dropped = `${across} m never joins`;
  }
  if (dropped) {
    zoneOff = true;
    fail(id, `a car down the lane off its centreline falls out of it before the pit exit line (${dropped})`);
  }
  // Every box reachable: a car parked in it is in the lane
  let unreachable = 0;
  for (const b of lane.boxes) {
    const t = new PitLaneTracker(lane);
    // come down the lane to it, then step across to the box
    for (let m = lane.leaveM; m <= b.laneM; m += 2) {
      const pt = lane.pointAt(m);
      const o = offRoadAt(pt.x, pt.z);
      t.update(pt.x, pt.z, o.off, o.s);
    }
    const ob = offRoadAt(b.x, b.z);
    const spot = t.update(b.x, b.z, ob.off, ob.s);
    if (!spot) unreachable++;
  }
  if (unreachable) fail(id, `${unreachable} of ${lane.boxes.length} pit boxes are outside the lane`);
  // A car in the lane brushing its garages' walls, 3.5 m past its furthest box toward them, is still in it
  {
    let lost = 0;
    for (const b of lane.boxes) {
      const t = new PitLaneTracker(lane);
      const pt = lane.pointAt(b.laneM);
      const o = b.offsetM + Math.sign(b.offsetM || lane.side) * 3.5;
      const x = pt.x - pt.tz * o, z = pt.z + pt.tx * o;
      const ob = offRoadAt(x, z);
      t.place(b.laneM, b.offsetM);
      if (!t.update(x, z, ob.off, ob.s)) lost++;
    }
    if (lost) fail(id, `a car against the garages' walls is out of the lane at ${lost} of ${lane.boxes.length} boxes`);
  }

  // 2. Running wide, either side
  let strays = 0;
  let strayWhere = "";
  for (const side of [-1, 1]) {
    for (let k = 1; k <= 6; k++) {
      const t = new PitLaneTracker(lane);
      for (let s = 0; s < L * 2; s += 2) {
        const smp = track.getSampleAtDistance(wrap(s, L));
        const lat = side * (smp.width / 2 + k);
        const x = smp.position.x + smp.binormal.x * lat;
        const z = smp.position.z + smp.binormal.z * lat;
        const spot = t.update(x, z, k, wrap(s, L));
        if (spot && !lane.besideLap(wrap(s, L), 80)) {
          strays++;
          if (!strayWhere) strayWhere = `s=${Math.round(wrap(s, L))} side ${side > 0 ? "right" : "left"} +${k} m`;
        }
      }
    }
  }
  if (strays) fail(id, `a car running wide is in the lane away from the pits (${strays} steps, first at ${strayWhere})`);

  // 3. Ground & wall colliders (with the circuit's model on disk): no wall collider crosses the lane's centreline, every
  // pit box is ground, and out from the lane on either side the ground reaches a wall (or the lap's road) before any
  // drop-off: a car stopped in its box, or pulled in past it, can't fall through the world
  let blockedWalls = 0;
  let boxHoles = 0;
  let openEdges = 0;
  let surfaceOff = false;
  const openAt: string[] = [];
  const meshUrl = (JSON.parse(readFileSync(dataOf(id), "utf8")) as { metadata?: { mesh?: { url?: string } } }).metadata?.mesh?.url;
  let modelFiles: { path: string; shared?: string } | null = null;
  try {
    modelFiles = dir === "public/tracks" ? trackModelFiles({ id, meshUrl }) : null;
  } catch {
    modelFiles = null;
  }
  if (modelFiles && existsSync(modelFiles.path) && (!modelFiles.shared || existsSync(modelFiles.shared))) {
    const root = loadTrackGeometry({ id, meshUrl });
    const { ground, walls } = trackColliders(root);
    const nearBuf = new Int32Array(512);
    const segs = walls.segments;
    const cross2 = (ux: number, uz: number, vx: number, vz: number) => ux * vz - uz * vx;
    const crosses = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) => {
      const rx = bx - ax, rz = bz - az;
      const sx = dx - cx, sz = dz - cz;
      const den = cross2(rx, rz, sx, sz);
      if (Math.abs(den) <= 1e-9) return false;
      const qx = cx - ax, qz = cz - az;
      const tt = cross2(qx, qz, sx, sz) / den;
      const uu = cross2(qx, qz, rx, rz) / den;
      return tt >= 0 && tt <= 1 && uu >= 0 && uu <= 1;
    };
    for (let m = Math.max(0, lane.leaveM - 25); m <= Math.min(lane.lengthM, lane.rejoinM + 25); m += 1) {
      const p0 = lane.pointAt(m);
      const p1 = lane.pointAt(Math.min(lane.lengthM, m + 1));
      const n = walls.near(p0.x, p0.z, 2.5, nearBuf);
      for (let k = 0; k < n; k++) {
        const o = nearBuf[k] * WALL_SEGMENT_STRIDE;
        if (crosses(p0.x, p0.z, p1.x, p1.z, segs[o], segs[o + 1], segs[o + 2], segs[o + 3])) blockedWalls++;
      }
    }
    if (blockedWalls > 0) fail(id, `${blockedWalls} wall collider segment(s) cross the pit lane centerline`);
    if (ground) {
      const hit = createGroundHit();
      for (const b of lane.boxes) {
        const pt = lane.pointAt(b.laneM);
        for (const along of [-2.5, 0, 2.5]) {
          for (const across of [-1.2, 0, 1.2]) {
            const x = b.x + pt.tx * along - pt.tz * across;
            const z = b.z + pt.tz * along + pt.tx * across;
            if (!ground.query(x, z, b.y + 4, hit) || hit.height < b.y - 4) boxHoles++;
          }
        }
      }
      if (boxHoles > 0) fail(id, `${boxHoles} point(s) of the pit boxes have no ground`);
      const firstBox = Math.min(...lane.boxes.map((b) => b.laneM));
      const lastBox = Math.max(...lane.boxes.map((b) => b.laneM));
      const maxBox = Math.max(...lane.boxes.map((b) => Math.abs(b.offsetM)));
      let hintS: number | undefined;
      for (let m = Math.max(0, lane.leaveM - 20); m <= Math.min(lane.lengthM, lane.rejoinM + 20); m += 2) {
        const pt = lane.pointAt(m);
        if (!ground.query(pt.x, pt.z, pt.y + 4, hit)) {
          openEdges++;
          if (openAt.length < 4) openAt.push(`${m.toFixed(0)} m, centre`);
          continue;
        }
        const cy = hit.height;
        const rx = -pt.tz, rz = pt.tx;
        for (const sign of [1, -1] as const) {
          const boxSide = lane.boxes.some((b) => Math.sign(b.offsetM) === sign);
          const reach = boxSide && m >= firstBox - 12 && m <= lastBox + 12 ? maxBox + 12 : 9;
          let px = pt.x, pz = pt.z;
          let lastX = px, lastZ = pz;
          let voidFrom = NaN;
          for (let o = 0.25; o <= reach + 1e-6; o += 0.25) {
            const x = pt.x + rx * o * sign, z = pt.z + rz * o * sign;
            let walled = false;
            const n = walls.near(x, z, 1, nearBuf);
            for (let k = 0; k < n && !walled; k++) {
              const q = nearBuf[k] * WALL_SEGMENT_STRIDE;
              if (crosses(px, pz, x, z, segs[q], segs[q + 1], segs[q + 2], segs[q + 3])) walled = true;
            }
            if (walled) break;
            px = x;
            pz = z;
            if (ground.query(x, z, cy + 6, hit) && hit.height >= cy - 4) {
              voidFrom = NaN;
              lastX = x;
              lastZ = z;
              continue;
            }
            if (Number.isNaN(voidFrom)) voidFrom = o;
            if (o - voidFrom < 1 - 1e-6) continue;
            // A drop-off beside the lap's road is the circuit's edge, not the pit's
            const pr = track.projectWorldToTrack(lastX, lastZ, hintS);
            hintS = pr.s;
            if (Math.abs(pr.lateralOffset) - pr.sample.width / 2 >= 2) {
              openEdges++;
              if (openAt.length < 4) openAt.push(`${m.toFixed(0)} m, ${(voidFrom * sign).toFixed(1)} m across`);
            }
            break;
          }
        }
      }
      if (openEdges > 0) fail(id, `${openEdges} place(s) where the pit ground ends in a drop with no wall (${openAt.join("; ")})`);

      // 4. Down the speed-limit zone, the fast lane (its centre and 0.8 m either side: a car's wheels) is pit lane, at the drawn road's
      // height: the highest up-facing face of the circuit's drawn model within 0.8 m under to 0.6 m over the ground
      const drawnAt = drawnFaces(root, lane);
      const offPitAt: string[] = [];
      const offDrawnAt: string[] = [];
      let samples = 0;
      let offPit = 0;
      let offDrawn = 0;
      for (let m = lane.limitStartM; m <= lane.limitEndM; m += 1) {
        const pt = lane.pointAt(m);
        for (const across of [-0.8, 0, 0.8]) {
          const x = pt.x - pt.tz * across, z = pt.z + pt.tx * across;
          // Within reach of the lap's road (where the lane merges with it) the ground is the lap's
          const lap = track.projectWorldToTrack(x, z);
          if (Math.abs(lap.lateralOffset) - lap.sample.width / 2 < 3) continue;
          if (!ground.query(x, z, pt.y + 3, hit)) continue;
          samples++;
          // The lap's own road beside a lane with no wall between (Le Mans) is driven on as it is
          if (hit.surface !== "pitlane" && hit.surface !== "road") {
            offPit++;
            if (offPitAt.length < 4) offPitAt.push(`${m.toFixed(0)} m ${hit.surface}`);
          }
          const d = drawnAt(x, z, hit.height - 0.8, hit.height + 0.6);
          if (d === d && Math.abs(d - hit.height) > DRAWN_HEIGHT_M) {
            offDrawn++;
            if (offDrawnAt.length < 4) offDrawnAt.push(`${m.toFixed(0)} m ${(hit.height - d).toFixed(2)} m`);
          }
        }
      }
      // A kerb or a seam here and there; not a stretch of run-off or grass, or of a car riding over the road or sunk in it
      if (offPit > samples * 0.02) {
        surfaceOff = true;
        fail(id, `${offPit} of ${samples} points down the speed-limit zone are not pit lane (${offPitAt.join("; ")})`);
      }
      if (offDrawn > samples * 0.02) {
        surfaceOff = true;
        fail(id, `${offDrawn} of ${samples} points down the speed-limit zone are off the drawn road's height (${offDrawnAt.join("; ")})`);
      }
    }

    if (ground) {
      const hit = createGroundHit();
      // 5. On the entry and exit roads, within 2.5 m of the centreline: no hole where the pit road is missing and the
      // ground under the drawn road lies more than 12 cm under it (a 1 m cell mostly so)
      const drawnAt = drawnFaces(root, lane);
      const cells = new Map<string, [number, number]>();
      let hintH: number | undefined;
      for (let m = Math.max(0, lane.leaveM - 25); m <= Math.min(lane.lengthM, lane.rejoinM + 25); m += 0.5) {
        if (m >= lane.limitStartM && m <= lane.limitEndM) continue;
        const pt = lane.pointAt(m);
        for (let across = -2.5; across <= 2.5 + 1e-6; across += 0.25) {
          const x = pt.x - pt.tz * across, z = pt.z + pt.tx * across;
          const lap = track.projectWorldToTrack(x, z, hintH);
          hintH = lap.s;
          if (Math.abs(lap.lateralOffset) - lap.sample.width / 2 < 3) continue;
          if (!ground.query(x, z, pt.y + 3, hit)) continue;
          const d = drawnAt(x, z, hit.height - 0.6, hit.height + 0.6);
          if (!(d === d)) continue;
          const key = `${Math.floor(m)}:${Math.floor(across)}`;
          const c = cells.get(key) ?? [0, 0];
          c[0]++;
          if (hit.height < d - 0.12 && !hit.source.startsWith("Track_Surface_Pitlane")) c[1]++;
          cells.set(key, c);
        }
      }
      const holes = [...cells].filter(([, c]) => c[0] >= 4 && c[1] >= c[0] * 0.75).map(([k]) => k.replace(":", " m, ") + " m across");
      if (holes.length > MAX_ROAD_HOLES) {
        surfaceOff = true;
        fail(id, `${holes.length} holes in the entry and exit roads where the pit road is missing (${holes.slice(0, 4).join("; ")})`);
      }
      // 6. The player's pit box, laid on the ground, is not under the drawn road (it showed nowhere where it was)
      const box = lane.boxes[pitBoxIndex(lane as PitLaneModel, 0, 1)];
      if (box) {
        const vis = createPitBoxVisual(box);
        vis.seatOnGround((x, z) => (ground.query(x, z, box.y + 4, hit) ? hit.height : null));
        vis.group.updateMatrixWorld(true);
        const v = new THREE.Vector3();
        let covered = 0;
        let total = 0;
        for (let along = -3; along <= 3; along += 0.5) {
          for (let acrossB = -1.5; acrossB <= 1.5; acrossB += 0.5) {
            v.set(acrossB, 0.01, along).applyMatrix4(vis.group.matrixWorld);
            total++;
            const d = drawnAt(v.x, v.z, v.y - 1, v.y + 0.3);
            if (d === d && d > v.y) covered++;
          }
        }
        vis.dispose();
        if (covered > total * 0.25) {
          surfaceOff = true;
          fail(id, `the player's pit box (${box.index}) lies under the drawn road over ${covered} of ${total} points`);
        }
      }
    }

    // 7. Track limits at the pit entry and exit, with a car (the circuits driven for it)
    const drives = LIMITS_DRIVES[id];
    if (drives && ground) {
      const failsBefore = failures;
      const drive = (fromM: number, toM: number, across: (m: number) => number, inLane: boolean) => {
        const car = createAmgGt3Sim(track, root);
        car.autoGearbox = true;
        const at = (m: number) => {
          const p = lane.pointAt(m);
          const o = across(m) * lane.side;
          return { x: p.x - p.tz * o, z: p.z + p.tx * o, tx: p.tx, tz: p.tz };
        };
        const p0 = at(fromM);
        const want = Math.min(lane.limitKmh, 60) / 3.6 - 1;
        car.restorePose!({ x: p0.x, z: p0.z, yawRad: Math.atan2(p0.tx, p0.tz), speedMs: want, s: track.projectWorldToTrack(p0.x, p0.z).s, pitLane: inLane });
        const log: { m: number; off: boolean; lane: boolean }[] = [];
        let m = fromM;
        for (let step = 0; step < 120 * 120 && m < toM; step++) {
          const pos = car.worldPosition;
          m = lane.nearestLaneM(pos.x, pos.z).laneM;
          const tgt = at(Math.min(lane.lengthM, m + 8));
          const q = car.worldQuaternion;
          const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
          let err = Math.atan2(tgt.x - pos.x, tgt.z - pos.z) - yaw;
          while (err > Math.PI) err -= 2 * Math.PI;
          while (err < -Math.PI) err += 2 * Math.PI;
          const v = car.vxMs;
          car.step(1 / 120, { throttle: v < want - 0.5 ? 0.4 : 0, brake: v > want + 1 ? 0.5 : 0, analogSteer: Math.max(-1, Math.min(1, -err * 2.2)) });
          log.push({ m, off: car.telemetry.offTrack, lane: Boolean(car.telemetry.pitLane) });
        }
        return log;
      };
      // Turning in from the pit side of the road (3 m to that side by where the lane leaves it): never off the track
      // before it is in the lane, and in it by the entry line
      const rampTo = Math.max(10, lane.leaveM - 20);
      const inLog = drive(0, lane.limitStartM + 10, (m) => 3 * Math.min(1, m / rampTo), false);
      const firstLane = inLog.findIndex((f) => f.lane);
      const offBefore = inLog.slice(0, firstLane < 0 ? inLog.length : firstLane).find((f) => f.off);
      if (firstLane < 0 || inLog[firstLane].m > lane.limitStartM) fail(id, "a car turning in from the pit side of the road is not in the lane by the entry line");
      else if (offBefore) fail(id, `a car turning in from the pit side of the road is off the track on the pit entry road at ${offBefore.m.toFixed(0)} m`);
      // Out of the lane along the exit road to the track: never off the track
      const outLog = drive(lane.limitEndM - 20, Math.min(lane.lengthM - 1, lane.rejoinM + 30), () => 0, true);
      const offOut = outLog.find((f) => f.off);
      if (offOut) fail(id, `a car coming out of the pit lane is off the track on the exit road at ${offOut.m.toFixed(0)} m`);
      // On to the exit road from the lap (never in the lane): off the track there
      if (drives.exitRoadM !== undefined) {
        const cutLog = drive(drives.exitRoadM, Math.min(lane.lengthM - 1, lane.rejoinM), () => 0, false);
        if (!cutLog.some((f) => f.off)) fail(id, `a lap car on the pit exit road (from ${drives.exitRoadM} m) is not off the track`);
      }
      if (failures > failsBefore) surfaceOff = true;
      else
        console.log(
          `ok    ${id}: into the lane from the pit side and out down the exit road, never off the track${drives.exitRoadM !== undefined ? "; a lap car on the exit road is" : ""}`
        );
    }

    // 8. As smooth as the circuit's own road: shake down the lane against the lap's, kinks where the pit road meets
    // anything, and no wall standing unseen on the pit road
    if (ground) {
      const failsBefore = failures;
      const lapG = lapShake(track, root, SHAKE_KMH);
      const regions = laneShake(track, root, lane as PitLaneModel, SHAKE_KMH);
      const allowed = Math.max(lapG * SHAKE_RATIO, lapG + SHAKE_MARGIN_G);
      const shook = Object.entries(regions).filter(([, r]) => r.m >= SHAKE_MIN_M && r.sd > allowed);
      if (shook.length)
        fail(id, `a car down the pit roads at ${SHAKE_KMH} km/h shakes ${shook.map(([k, r]) => `${r.sd.toFixed(3)} g on the ${k}`).join(", ")}, against ${lapG.toFixed(3)} g on its lap (at most ${allowed.toFixed(3)})`);
      const k = pitRoadKinks(track, ground, lane as PitLaneModel);
      if (k.n && (k.over > k.n * KINK_SHARE || k.max > KINK_MAX_G))
        fail(id, `the pit roads bend under a tyre at ${SHAKE_KMH} km/h by over ${KINK_G} g at ${k.over} of ${k.n} points, ${k.max.toFixed(2)} g at worst (${k.at})`);
      if (k.stepMax > STEP_MAX_M) fail(id, `a ${(k.stepMax * 100).toFixed(1)} cm step where the pit road meets the ground beside it (${k.stepAt})`);
      const unseen = unseenPitWalls(root, ground, walls, lane as PitLaneModel);
      if (unseen.length > MAX_UNSEEN_WALLS) fail(id, `${unseen.length} wall(s) stand unseen on the pit road (${unseen.slice(0, 3).join("; ")})`);
      if (failures > failsBefore) surfaceOff = true;
      if (verbose)
        console.log(
          `ok    ${id}: pit roads at ${SHAKE_KMH} km/h shake ${Object.entries(regions).map(([kk, r]) => `${kk} ${r.sd.toFixed(3)}`).join(", ")} g (lap ${lapG.toFixed(3)}); kinks over ${KINK_G} g ${k.over}/${k.n}, worst ${k.max.toFixed(2)} g (${k.at}); worst step ${(k.stepMax * 100).toFixed(1)} cm (${k.stepAt})`
        );
    }

    // Drive an actual car into Watkins Glen pit entry, all the way down the pit lane, and out the pit exit
    if (id === "watkins_glen" || id === "watkins_glen_short") {
      const car = createAmgGt3Sim(track, root);
      car.autoGearbox = true;
      const startM = Math.max(0, lane.leaveM - 25);
      const targetM = Math.min(lane.lengthM - 5, lane.rejoinM + 35);
      const startPt = lane.pointAt(startM);
      const startProj = track.projectWorldToTrack(startPt.x, startPt.z);
      const startYaw = Math.atan2(startPt.tx, startPt.tz);
      car.restorePose!({ x: startPt.x, z: startPt.z, yawRad: startYaw, speedMs: 14, s: startProj.s });
      let wallHits = 0;
      let lastWallAtMs = car.telemetry.f12026?.wallImpact?.atMs ?? -1;
      let reachedM = startM;
      const dt = 1 / 60;
      for (let step = 0; step < 60 * 65; step++) {
        // Pure pursuit toward a point 12 m ahead along the pit centerline
        const pos = car.worldPosition;
        let bestM = reachedM;
        let bestD2 = Infinity;
        for (let m = Math.max(0, reachedM - 10); m <= Math.min(lane.lengthM, reachedM + 40); m += 2) {
          const q = lane.pointAt(m);
          const d2 = (q.x - pos.x) ** 2 + (q.z - pos.z) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestM = m;
          }
        }
        reachedM = Math.max(reachedM, bestM);
        const aim = lane.pointAt(Math.min(lane.lengthM, bestM + 12));
        const q = car.worldQuaternion;
        const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        const desiredYaw = Math.atan2(aim.x - pos.x, aim.z - pos.z);
        let err = desiredYaw - yaw;
        while (err > Math.PI) err -= 2 * Math.PI;
        while (err < -Math.PI) err += 2 * Math.PI;
        const steer = Math.max(-1, Math.min(1, -err * 2.2));
        const throttle = car.vxMs < 15 ? 0.35 : 0;
        const brake = car.vxMs > 18 ? 0.25 : 0;
        car.step(dt, { throttle, brake, analogSteer: steer });
        const wi = car.telemetry.f12026?.wallImpact;
        if (wi && wi.atMs !== lastWallAtMs) {
          lastWallAtMs = wi.atMs;
          if (wi.speedMs > 1.5) wallHits++;
        }
        if (reachedM >= targetM) break;
      }
      if (wallHits > 0 || reachedM < targetM) {
        fail(id, `car pit-lane drive hit wall (${wallHits} hits, reached lane ${reachedM.toFixed(0)} m vs target ${targetM.toFixed(0)} m)`);
      } else {
        console.log(`ok    ${id}: car drove pit entry -> pit lane -> pit exit unobstructed to lane ${reachedM.toFixed(0)} m (0 wall hits)`);
      }
      // Pit boxes sit right of the fast lane inside the painted box strip (not at +3.2 m in the fast lane)
      // (laid-out boxes only: the hosted data has the real ones, AC_PIT_n, from lane 217 m)
      const badBox = lane.realBoxes ? undefined : lane.boxes.find((b) => b.offsetM < 7.5 || b.offsetM > 10.5 || b.laneM < 300 || b.laneM > 700);
      if (badBox) {
        fail(id, `pit box #${badBox.index} outside box strip (laneM=${badBox.laneM.toFixed(1)}, offsetM=${badBox.offsetM.toFixed(2)})`);
      } else {
        const minOff = Math.min(...lane.boxes.map((b) => b.offsetM));
        const maxOff = Math.max(...lane.boxes.map((b) => b.offsetM));
        console.log(`ok    ${id}: all ${lane.boxes.length} pit boxes sit in box area (offsetM ${minOff.toFixed(2)}..${maxOff.toFixed(2)} m)`);
      }
    }
  }

  const ok =
    joinedAt !== null &&
    !back &&
    crossings <= 1 &&
    !unreachable &&
    !strays &&
    !zoneOff &&
    blockedWalls === 0 &&
    boxHoles === 0 &&
    openEdges === 0 &&
    !surfaceOff;
  if (ok || verbose) {
    console.log(
      `${ok ? "ok   " : "     "} ${id}: lane ${Math.round(lane.rejoinM - lane.leaveM)} m off the road (s ${Math.round(
        lane.leaveTrackS
      )} -> ${Math.round(lane.rejoinTrackS)}), ${lane.boxes.length} ${lane.realBoxes ? "real" : "laid-out"} boxes, ${
        lane.side > 0 ? "right" : "left"
      } side, limit ${lane.limitKmh} km/h, lane vs projection ${maxProjGap.toFixed(1)} m${
        leftAt !== null ? `, rejoins at lane ${leftAt} m` : ""
      }`
    );
  }
}
/**
 * The circuit's drawn model (`Track_Model`, less decals and see-through layers) near the lane, as the height of its
 * highest up-facing face at a point within a window (NaN where none is)
 */
function drawnFaces(
  root: THREE.Object3D,
  lane: { lengthM: number; pointAt(m: number): { x: number; z: number } }
): (x: number, z: number, lo: number, hi: number) => number {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let m = 0; m <= lane.lengthM; m += 5) {
    const p = lane.pointAt(m);
    x0 = Math.min(x0, p.x - 25); x1 = Math.max(x1, p.x + 25); z0 = Math.min(z0, p.z - 25); z1 = Math.max(z1, p.z + 25);
  }
  const C = 2;
  const nx = Math.ceil((x1 - x0) / C);
  const cells = new Map<number, number[]>();
  const tris: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.getObjectByName("Track_Model")?.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    for (let n: THREE.Object3D | null = mesh; n && n !== root; n = n.parent) if (n.userData?.decal || n.userData?.groove || n.userData?.hidden) return;
    if (mesh.userData?.alphaMode === "BLEND") return;
    const pos = mesh.geometry.getAttribute("position");
    const idx = mesh.geometry.getIndex();
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i + 2 < count; i += 3) {
      a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
      const lx = Math.min(a.x, b.x, c.x), hx = Math.max(a.x, b.x, c.x), lz = Math.min(a.z, b.z, c.z), hz = Math.max(a.z, b.z, c.z);
      if (hx < x0 || lx > x1 || hz < z0 || lz > z1) continue;
      const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      const len = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length();
      if (!(len > 1e-8) || Math.abs(ny) < 0.8 * len) continue;
      const t = tris.length / 9;
      tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      for (let zz = Math.floor((lz - z0) / C); zz <= Math.floor((hz - z0) / C); zz++) {
        for (let xx = Math.floor((lx - x0) / C); xx <= Math.floor((hx - x0) / C); xx++) {
          const k = zz * nx + xx;
          const list = cells.get(k);
          if (list) list.push(t);
          else cells.set(k, [t]);
        }
      }
    }
  });
  return (x, z, lo, hi) => {
    let best = NaN;
    for (const t of cells.get(Math.floor((z - z0) / C) * nx + Math.floor((x - x0) / C)) ?? []) {
      const o = t * 9;
      const d = (tris[o + 5] - tris[o + 8]) * (tris[o] - tris[o + 6]) + (tris[o + 6] - tris[o + 3]) * (tris[o + 2] - tris[o + 8]);
      if (Math.abs(d) < 1e-12) continue;
      const l1 = ((tris[o + 5] - tris[o + 8]) * (x - tris[o + 6]) + (tris[o + 6] - tris[o + 3]) * (z - tris[o + 8])) / d;
      const l2 = ((tris[o + 8] - tris[o + 2]) * (x - tris[o + 6]) + (tris[o] - tris[o + 6]) * (z - tris[o + 8])) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const y = l1 * tris[o + 1] + l2 * tris[o + 4] + l3 * tris[o + 7];
      if (y >= lo && y <= hi && !(y <= best)) best = y;
    }
    return best;
  };
}

type Track = ReturnType<typeof getActiveTrackData>;

/** A car steered down `pts` (8 m ahead) at `kmh`: its vertical acceleration (g) and lane metre each step after the first 1.5 s */
function shakeAlong(track: Track, root: THREE.Object3D, pts: { x: number; z: number }[], kmh: number, inLane: boolean, laneM?: (x: number, z: number) => number) {
  const car = createAmgGt3Sim(track, root);
  car.autoGearbox = true;
  const want = kmh / 3.6;
  const p0 = pts[0];
  const p1 = pts[Math.min(pts.length - 1, 3)];
  car.restorePose!({ x: p0.x, z: p0.z, yawRad: Math.atan2(p1.x - p0.x, p1.z - p0.z), speedMs: want, s: track.projectWorldToTrack(p0.x, p0.z).s, pitLane: inLane });
  const out: { g: number; m: number }[] = [];
  let idx = 0;
  for (let step = 0; step < 120 * 240 && idx < pts.length - 2; step++) {
    const pos = car.worldPosition;
    while (idx < pts.length - 2 && Math.hypot(pts[idx + 1].x - pos.x, pts[idx + 1].z - pos.z) < Math.hypot(pts[idx].x - pos.x, pts[idx].z - pos.z)) idx++;
    let j = idx;
    for (let acc = 0; j < pts.length - 1 && acc < 8; j++) acc += Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].z - pts[j].z);
    const q = car.worldQuaternion;
    const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    let err = Math.atan2(pts[j].x - pos.x, pts[j].z - pos.z) - yaw;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    const v = car.vxMs;
    car.step(1 / 120, { throttle: v < want - 0.5 ? 0.5 : 0, brake: v > want + 1 ? 0.5 : 0, analogSteer: Math.max(-1, Math.min(1, -err * 2.2)) });
    if (step >= 180) out.push({ g: car.telemetry.chassisVerticalG ?? 1, m: laneM ? laneM(pos.x, pos.z) : 0 });
  }
  return out;
}

function sdOf(gs: number[]): number {
  const mean = gs.reduce((a, b) => a + b, 0) / Math.max(1, gs.length);
  return Math.sqrt(gs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, gs.length));
}

/** The shake (g, standard deviation) of a car on the lap's centre line at `kmh`, 30 s from a third of the way round */
function lapShake(track: Track, root: THREE.Object3D, kmh: number): number {
  const L = track.totalLengthM;
  const pts: { x: number; z: number }[] = [];
  for (let s = L * 0.37; s < L * 0.37 + (kmh / 3.6) * 32; s += 2) {
    const smp = track.getSampleAtDistance(s % L);
    pts.push({ x: smp.position.x, z: smp.position.z });
  }
  return sdOf(shakeAlong(track, root, pts, kmh, false).map((f) => f.g));
}

/** The shake (g) of a car down the lane's centre line at `kmh` on the entry road, the lane and the exit road, and how far each was driven (m) */
function laneShake(track: Track, root: THREE.Object3D, lane: PitLaneModel, kmh: number): Record<string, { sd: number; m: number }> {
  const pts: { x: number; z: number }[] = [];
  for (let m = Math.max(0, lane.leaveM - 25); m <= Math.min(lane.lengthM, lane.rejoinM + 20); m += 2) {
    const p = lane.pointAt(m);
    pts.push({ x: p.x, z: p.z });
  }
  const log = shakeAlong(track, root, pts, kmh, false, (x, z) => lane.nearestLaneM(x, z).laneM);
  const by: Record<string, { gs: number[]; lo: number; hi: number }> = {};
  for (const f of log) {
    if (f.m < lane.leaveM || f.m > lane.rejoinM) continue;
    const k = f.m < lane.limitStartM ? "entry road" : f.m > lane.limitEndM ? "exit road" : "lane";
    const r = (by[k] ??= { gs: [], lo: Infinity, hi: -Infinity });
    r.gs.push(f.g);
    r.lo = Math.min(r.lo, f.m);
    r.hi = Math.max(r.hi, f.m);
  }
  return Object.fromEntries(Object.entries(by).map(([k, r]) => [k, { sd: sdOf(r.gs), m: r.hi - r.lo }]));
}

/**
 * The bends a tyre rolls over at `SHAKE_KMH` down the pit roads (`KINK_ACROSS`, from 25 m before the lane leaves the
 * road to 25 m after it rejoins): v²·h'' over 0.5 m either way, at samples where the pit road's own layers are one of
 * the three and none is the lap's road or a kerb
 */
function pitRoadKinks(track: Track, ground: NonNullable<ReturnType<typeof trackColliders>["ground"]>, lane: PitLaneModel) {
  const hit = createGroundHit();
  const v2 = (SHAKE_KMH / 3.6) ** 2;
  let n = 0;
  let over = 0;
  let max = 0;
  let at = "";
  let stepMax = 0;
  let stepAt = "";
  const from = Math.max(0, lane.leaveM - 25);
  const to = Math.min(lane.lengthM, lane.rejoinM + 25);
  for (const across of KINK_ACROSS) {
    const hs: number[] = [];
    const pit: boolean[] = [];
    const own: boolean[] = [];
    let prevY = NaN;
    let hintS: number | undefined;
    for (let m = from; m <= to; m += 0.1) {
      const p = lane.pointAt(m);
      // Across the lane's direction over 5 m either way: a lane stored as a coarse polyline turns at each point, and a
      // line beside it would jump across the road's camber there
      const a = lane.pointAt(m - 5), b = lane.pointAt(m + 5);
      const dl = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const tx = (b.x - a.x) / dl, tz = (b.z - a.z) / dl;
      const x = p.x - tz * across, z = p.z + tx * across;
      if (!ground.query(x, z, Number.isFinite(prevY) ? prevY + 0.5 : p.y + 3, hit)) {
        hs.push(NaN);
        pit.push(false);
        own.push(true);
        prevY = NaN;
        continue;
      }
      hs.push(hit.height);
      prevY = hit.height;
      const lp = track.projectWorldToTrack(x, z, hintS);
      hintS = lp.s;
      pit.push(hit.source.startsWith("Track_Surface_Pitlane_"));
      own.push(hit.surface === "kerb" || hit.surface === "sausage" || (hit.surface === "road" && Math.abs(lp.lateralOffset) < lp.sample.width / 2) || hit.source === "Track_Collider_Road");
    }
    for (let i = 5; i + 5 < hs.length; i++) {
      // The pit road's own surface: all three on its layers
      if (!pit[i - 5] || !pit[i] || !pit[i + 5]) continue;
      const d2 = hs[i + 5] - 2 * hs[i] + hs[i - 5];
      if (!(d2 === d2)) continue;
      const g = (v2 * Math.abs(d2)) / 0.25 / 9.81;
      n++;
      if (g > KINK_G) over++;
      if (g > max) {
        max = g;
        at = `${(from + i * 0.1).toFixed(1)} m, ${across} m across`;
      }
    }
    // Where it meets anything else (not the lap's road or a kerb): the step beyond the slope either side
    for (let i = 2; i + 2 < hs.length; i++) {
      if (pit[i] === pit[i + 1] || own[i] || own[i + 1]) continue;
      if (!(hs[i - 1] === hs[i - 1] && hs[i] === hs[i] && hs[i + 1] === hs[i + 1] && hs[i + 2] === hs[i + 2])) continue;
      const slope = (hs[i] - hs[i - 1] + (hs[i + 2] - hs[i + 1])) / 2;
      const step = Math.abs(hs[i + 1] - hs[i] - slope);
      if (step > stepMax) {
        stepMax = step;
        stepAt = `${(from + i * 0.1).toFixed(1)} m, ${across} m across`;
      }
    }
  }
  return { n, over, max, at, stepMax, stepAt };
}

/**
 * Walls (the circuit's own and the pit ground's edges, not its drawn barriers) standing on the pit road with nothing
 * drawn along them: the pit road (its lane and verge layers) on both sides at one height, 0.6 and 1.5 m out (a wall
 * closing a hole in it has none past it), the wall reaching from under a car to over it, and no upright face of the
 * drawn model within 0.3 m of it 0.15-2.5 m over the road
 */
function unseenPitWalls(
  root: THREE.Object3D,
  ground: NonNullable<ReturnType<typeof trackColliders>["ground"]>,
  walls: ReturnType<typeof trackColliders>["walls"],
  lane: PitLaneModel
): string[] {
  const segs = walls.segments;
  const hit = createGroundHit();
  const other = createGroundHit();
  const onRoad = (h: typeof hit) => h.source === "Track_Surface_Pitlane_Road" || h.source === "Track_Surface_Pitlane_Verge";
  const buf = new Int32Array(4096);
  const seen = new Set<number>();
  const cand: { i: number; y: number; m: number; off: number }[] = [];
  for (let m = Math.max(0, lane.leaveM - 25); m <= Math.min(lane.lengthM, lane.rejoinM + 25); m += 2) {
    const p = lane.pointAt(m);
    const n = walls.near(p.x, p.z, lane.corridorM + 10, buf);
    for (let q = 0; q < n; q++) {
      const i = buf[q];
      if (seen.has(i)) continue;
      seen.add(i);
      const o = i * WALL_SEGMENT_STRIDE;
      const ax = segs[o], az = segs[o + 1], bx = segs[o + 2], bz = segs[o + 3];
      const len = Math.hypot(bx - ax, bz - az);
      if (!(len > 1e-3)) continue;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      let standing = 0;
      let y = 0;
      for (const t of [0.15, 0.5, 0.85]) {
        const mx = ax + (bx - ax) * t, mz = az + (bz - az) * t;
        // The pit road on both sides, 0.6 and 1.5 m out (a wall closing a hole in it has none past it)
        let both = true;
        for (const d of [0.6, 1.5]) {
          if (!ground.query(mx + nx * d, mz + nz * d, segs[o + 5], hit) || !ground.query(mx - nx * d, mz - nz * d, segs[o + 5], other)) both = false;
          else if (!onRoad(hit) || !onRoad(other) || Math.abs(hit.height - other.height) > 0.15) both = false;
          if (!both) break;
        }
        if (!both) continue;
        if (segs[o + 4] > hit.height + 0.2 || segs[o + 5] < hit.height + 1) continue;
        standing++;
        y = hit.height;
      }
      if (standing < 2) continue;
      const nl = lane.nearestLaneM((ax + bx) / 2, (az + bz) / 2);
      cand.push({ i, y, m: nl.laneM, off: nl.offsetM });
    }
  }
  if (!cand.length) return [];
  const drawn = new Uint8Array(cand.length);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.getObjectByName("Track_Model")?.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute("position");
    const idx = mesh.geometry.getIndex();
    const count = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < count; t += 3) {
      a.fromBufferAttribute(pos, idx ? idx.getX(t) : t).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, idx ? idx.getX(t + 1) : t + 1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, idx ? idx.getX(t + 2) : t + 2).applyMatrix4(mesh.matrixWorld);
      const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      const len = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length();
      if (!(len > 1e-9) || Math.abs(ny) > 0.7 * len) continue;
      const px = (a.x + b.x + c.x) / 3, py = (a.y + b.y + c.y) / 3, pz = (a.z + b.z + c.z) / 3;
      for (let k = 0; k < cand.length; k++) {
        if (drawn[k] || py < cand[k].y + 0.15 || py > cand[k].y + 2.5) continue;
        const q = cand[k].i * WALL_SEGMENT_STRIDE;
        const dx = segs[q + 2] - segs[q], dz = segs[q + 3] - segs[q + 1];
        const l2 = dx * dx + dz * dz;
        const u = l2 > 0 ? Math.max(0, Math.min(1, ((px - segs[q]) * dx + (pz - segs[q + 1]) * dz) / l2)) : 0;
        if ((segs[q] + u * dx - px) ** 2 + (segs[q + 1] + u * dz - pz) ** 2 <= 0.09) drawn[k] = 1;
      }
    }
  });
  return cand.filter((_, k) => !drawn[k]).map((w) => `lane ${w.m.toFixed(0)} m, ${w.off.toFixed(1)} m across`);
}

// The pit limiter against the speed-limit zone (pit-stop.ts, always runs): on at the entry line by itself, off at the
// exit line (one switched on by hand before the entry line too), and arriving over the limit is a call once it lasts
{
  const lane = { limitKmh: 60, boxes: [{ index: 0, laneM: 300, offsetM: 4 }], besideLap: () => false } as unknown as PitLaneModel;
  const frame = (laneM: number, kmh: number, dtS = 0.05) => ({
    dtS,
    lane: { laneM, offsetM: 0, inLimitZone: laneM >= 100 && laneM <= 500 },
    trackS: 0,
    speedMs: kmh / 3.6,
    damage: 0,
    punctures: 0,
    canService: true,
  });
  const errors: string[] = [];
  const auto = new PitStopManager(lane, "soft");
  auto.update(frame(90, 60));
  if (auto.limiterOn) errors.push("on before the entry line");
  auto.update(frame(101, 60));
  if (!auto.limiterOn) errors.push("not on past the entry line");
  auto.update(frame(499, 60));
  auto.update(frame(501, 60));
  if (auto.limiterOn) errors.push("still on past the exit line");
  const manual = new PitStopManager(lane, "soft");
  manual.update(frame(50, 60));
  manual.toggleLimiter();
  if (!manual.limiterOn) errors.push("the key does not switch it on before the line");
  manual.update(frame(101, 60));
  manual.update(frame(501, 60));
  if (manual.limiterOn) errors.push("one switched on before the entry line is still on past the exit line");
  manual.toggleLimiter();
  if (!manual.limiterOn) errors.push("the key does not switch it on again past the exit line");
  const fast = new PitStopManager(lane, "soft");
  let calledAt = -1;
  for (let i = 0; i < 20; i++) if (fast.update(frame(101 + i, 64)).speeding && calledAt < 0) calledAt = i;
  if (calledAt < 0 || calledAt < 7) errors.push(`4 km/h over the limit is called after ${calledAt < 0 ? "never" : `${(calledAt + 1) * 0.05} s`}, not 0.4 s`);
  const slight = new PitStopManager(lane, "soft");
  for (let i = 0; i < 40; i++) if (slight.update(frame(101 + i, 62)).speeding) errors.push("2 km/h over the limit is called");
  if (errors.length) fail("pit limiter", errors.join("; "));
  else console.log("ok    pit limiter: on at the entry line, off at the exit line (a manual one too), a speeding call after 0.4 s over");
}

// Synthetic unit check for pitLaneWallExcluder (always runs even without hosted GLBs)
{
  const px: number[] = [];
  const pz: number[] = [];
  const cum: number[] = [];
  for (let m = 0; m <= 200; m += 2) {
    px.push(0);
    pz.push(m);
    cum.push(m);
  }
  const excluder = pitLaneWallExcluder({
    px,
    pz,
    cum,
    leaveM: 40,
    rejoinM: 160,
    boxes: [{ x: 3.2, z: 100, laneM: 100 }],
  });
  const makeWall = (ax: number, az: number, bx: number, bz: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([ax, 0, az, bx, 0, bz, bx, 3, bz, ax, 0, az, bx, 3, bz, ax, 3, az], 3));
    const mesh = new THREE.Mesh(g);
    mesh.name = "Track_Collider_Wall_Right";
    return mesh;
  };
  const root = new THREE.Group();
  // Return panel crossing straight across pit entry at z = 50
  root.add(makeWall(-4, 50, 4, 50));
  // Exit blocking panel 16 m past rejoinM (as seen on Okayama Drift / Piper)
  root.add(makeWall(-4, 176, 4, 176));
  // Wall segment cutting through a pit box at (3.2, 100)
  root.add(makeWall(3.2, 95, 3.2, 105));
  // Legitimate parallel pit wall on the track side (-4 m)
  root.add(makeWall(-4, 40, -4, 160));
  const unfiltered = TrackWallQuery.fromTrackRoot(root);
  const filtered = TrackWallQuery.fromTrackRoot(root, [], undefined, excluder);
  if (unfiltered.segmentCount !== 4 || filtered.segmentCount !== 1) {
    fail("pitLaneWallExcluder", `expected entry/exit/box panels stripped (4 -> 1), got ${unfiltered.segmentCount} -> ${filtered.segmentCount}`);
  } else {
    console.log("ok    pitLaneWallExcluder: strips entry, exit (+16 m) and pit-box walls while keeping parallel pit wall");
  }
}

if (!ids.length) console.log("SKIP  pit lanes (no circuits under public/tracks)");
if (failures) {
  console.log(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log(`\npit lanes: ${ids.length} circuits checked`);
