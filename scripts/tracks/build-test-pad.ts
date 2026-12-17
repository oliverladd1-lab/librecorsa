/**
 * Deterministically generates one of two dev-only flat synthetic circuits and its CC0 1.0 licence file.
 *
 * The Test Pad is a closed 1.80 km clockwise loop with eight corners. Speed Test Circuit scales the same layout
 * uniformly to 7.20 km, including a roughly 2 km start/finish straight for maximum-speed runs. No 3D mesh URL is
 * emitted; the simulator renders each with the procedural stand-in.
 *
 *   npx tsx scripts/tracks/build-test-pad.ts test_pad
 *   npx tsx scripts/tracks/build-test-pad.ts speed_test
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const TRACKS = {
  test_pad: { name: "Test Pad", targetLengthM: 1800 },
  speed_test: { name: "Speed Test Circuit", targetLengthM: 7200 },
} as const;
const TRACK_ID = process.argv[2] || "test_pad";
const TRACK = TRACKS[TRACK_ID as keyof typeof TRACKS];
if (!TRACK) throw new Error(`Unknown test circuit "${TRACK_ID}" (choose ${Object.keys(TRACKS).join(" or ")})`);
const OUT_DIR = path.join(ROOT, "test-content/tracks", TRACK_ID);
const TARGET_LENGTH_M = TRACK.targetLengthM;
const SAMPLE_SPACING_M = 5;
const NUM_SAMPLES = TARGET_LENGTH_M / SAMPLE_SPACING_M;
const ROAD_WIDTH_M = 14;
const HALF_WIDTH_M = ROAD_WIDTH_M / 2;
const LAT_PROFILE_OFFSETS = [-12, -8, -5, -2.5, 0, 2.5, 5, 8, 12];
/** The game's default grid (`DEFAULT_GRID_SLOTS` in src/lib/net/grid-slots.ts), so the circuit needs no entry there */
const GRID_SLOTS = 20;
const GRID_SPACING_M = 8;
const GRID_POLE_BACK_M = 6;
const GRID_LATERAL_M = 2.8;

const DEG = Math.PI / 180;
const round = (n: number, dp = 3): number => {
  const f = 10 ** dp;
  const v = Math.round(n * f) / f;
  return Object.is(v, -0) ? 0 : v;
};

type Segment =
  | { kind: "straight"; len: number; label: string }
  | {
      kind: "turn";
      number: number;
      name: string;
      complexName: string;
      radiusM: number;
      /** Signed angle in degrees (+ right, - left) */
      angleDeg: number;
      /** Cosine-bell curvature ramp length at entry and exit (m) */
      rampM: number;
      sector: 1 | 2 | 3;
    };

/**
 * Unscaled segment blueprint. Heading theta = 0 is East (+X); positive turns rotate right toward South (+Z).
 * The sum of turn angles is +360 degrees (clockwise). `mainLen` (heading 0) and `westLen` (heading 270) are solved
 * analytically for exact loop closure before uniform scaling to TARGET_LENGTH_M.
 */
function buildBlueprint(mainLen: number, westLen: number): Segment[] {
  return [
    { kind: "straight", len: mainLen, label: "main_straight" },
    {
      kind: "turn",
      number: 1,
      name: "Turn 1 - East Sweeper",
      complexName: "East Sweeper",
      radiusM: 75,
      angleDeg: 90,
      rampM: 22,
      sector: 1,
    },
    { kind: "straight", len: 215, label: "east_link" },
    {
      kind: "turn",
      number: 2,
      name: "Turn 2 - South Hairpin",
      complexName: "South Hairpin",
      radiusM: 22,
      angleDeg: 145,
      rampM: 14,
      sector: 1,
    },
    { kind: "straight", len: 70, label: "hairpin_exit" },
    {
      kind: "turn",
      number: 3,
      name: "Turn 3 - Chicane Entry",
      complexName: "Infield Chicane",
      radiusM: 36,
      angleDeg: -65,
      rampM: 12,
      sector: 2,
    },
    { kind: "straight", len: 18, label: "chicane_link" },
    {
      kind: "turn",
      number: 4,
      name: "Turn 4 - Chicane Exit",
      complexName: "Infield Chicane",
      radiusM: 36,
      angleDeg: 35,
      rampM: 10,
      sector: 2,
    },
    { kind: "straight", len: 75, label: "back_approach" },
    {
      kind: "turn",
      number: 5,
      name: "Turn 5 - Fast Kink",
      complexName: "Fast Kink",
      radiusM: 165,
      angleDeg: -25,
      rampM: 24,
      sector: 2,
    },
    { kind: "straight", len: 215, label: "back_straight" },
    {
      kind: "turn",
      number: 6,
      name: "Turn 6 - West Sweeper",
      complexName: "West Sweeper",
      radiusM: 56,
      angleDeg: 90,
      rampM: 20,
      sector: 3,
    },
    { kind: "straight", len: westLen, label: "west_straight" },
    {
      kind: "turn",
      number: 7,
      name: "Turn 7 - Final Corner Entry",
      complexName: "Final Corner",
      radiusM: 44,
      angleDeg: 50,
      rampM: 18,
      sector: 3,
    },
    { kind: "straight", len: 20, label: "final_corner_link" },
    {
      kind: "turn",
      number: 8,
      name: "Turn 8 - Final Corner Exit",
      complexName: "Final Corner",
      radiusM: 44,
      angleDeg: 40,
      rampM: 14,
      sector: 3,
    },
  ];
}

interface TracePoint {
  s: number;
  x: number;
  z: number;
  theta: number;
  k: number;
  turn: number;
  sector: 1 | 2 | 3;
}

interface TurnSpan {
  seg: Extract<Segment, { kind: "turn" }>;
  startS: number;
  endS: number;
  apexS: number;
}

/**
 * Integrates a blueprint using fine RK4 steps (0.1 m) with raised-cosine curvature ramps on every turn so heading
 * and curvature are C1 continuous. Returns the trace, total length, end coordinates, and per-turn s ranges.
 */
function integrateBlueprint(segments: Segment[]): {
  pts: TracePoint[];
  turns: TurnSpan[];
  totalLen: number;
  endX: number;
  endZ: number;
  endTheta: number;
} {
  const stepTarget = 0.1;
  let s = 0;
  let x = 0;
  let z = 0;
  let theta = 0;
  let currentSector: 1 | 2 | 3 = 1;
  const pts: TracePoint[] = [{ s: 0, x: 0, z: 0, theta: 0, k: 0, turn: 0, sector: 1 }];
  const turns: TurnSpan[] = [];

  for (const seg of segments) {
    if (seg.kind === "straight") {
      if (seg.label === "back_approach") currentSector = 2;
      if (seg.label === "west_straight") currentSector = 3;
      if (seg.label === "main_straight") currentSector = 1;
      const n = Math.max(1, Math.round(seg.len / stepTarget));
      const ds = seg.len / n;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);
      for (let i = 0; i < n; i++) {
        s += ds;
        x += cx * ds;
        z += cz * ds;
        pts.push({ s, x, z, theta, k: 0, turn: 0, sector: currentSector });
      }
    } else {
      currentSector = seg.sector;
      const sign = Math.sign(seg.angleDeg);
      const totalAngle = Math.abs(seg.angleDeg) * DEG;
      const kMax = 1 / seg.radiusM;
      const coreLen = totalAngle / kMax - seg.rampM;
      if (coreLen < 0) {
        throw new Error(`Turn ${seg.number} rampM (${seg.rampM}) exceeds arc length (${(totalAngle / kMax).toFixed(1)})`);
      }
      const segLen = coreLen + 2 * seg.rampM;
      const startS = s;
      const n = Math.max(4, Math.round(segLen / stepTarget));
      const ds = segLen / n;
      const kAt = (u: number): number => {
        if (u <= 0 || u >= segLen) return 0;
        if (u < seg.rampM) return sign * kMax * 0.5 * (1 - Math.cos((Math.PI * u) / seg.rampM));
        if (u > segLen - seg.rampM) return sign * kMax * 0.5 * (1 - Math.cos((Math.PI * (segLen - u)) / seg.rampM));
        return sign * kMax;
      };
      const theta0 = theta;
      for (let i = 0; i < n; i++) {
        const u0 = i * ds;
        const uMid = u0 + 0.5 * ds;
        const u1 = u0 + ds;
        const k0 = kAt(u0);
        const km = kAt(uMid);
        const k1 = kAt(u1);
        // RK4 integration of (x', z', theta') = (cos theta, sin theta, k(u))
        const th1 = theta;
        const th2 = theta + 0.5 * ds * k0;
        const th3 = theta + 0.5 * ds * km;
        const th4 = theta + ds * km;
        x += (ds / 6) * (Math.cos(th1) + 2 * Math.cos(th2) + 2 * Math.cos(th3) + Math.cos(th4));
        z += (ds / 6) * (Math.sin(th1) + 2 * Math.sin(th2) + 2 * Math.sin(th3) + Math.sin(th4));
        theta += (ds / 6) * (k0 + 4 * km + k1);
        s += ds;
        pts.push({ s, x, z, theta, k: k1, turn: seg.number, sector: seg.sector });
      }
      // Lock exact heading after the turn so floating-point integration drift cannot accumulate
      theta = theta0 + sign * totalAngle;
      turns.push({ seg, startS, endS: s, apexS: startS + segLen * 0.5 });
    }
  }

  return { pts, turns, totalLen: s, endX: x, endZ: z, endTheta: theta };
}

/** Solve `mainLen` (East, +X) and `westLen` (North, -Z) for exact closed loop, then scale to TARGET_LENGTH_M. */
function buildClosedLoop() {
  const probe = integrateBlueprint(buildBlueprint(0, 0));
  // Going East (+X) moves endX by +mainLen; going North (-Z) moves endZ by -westLen
  const mainLen = -probe.endX;
  const westLen = probe.endZ;
  if (mainLen < 350 || westLen < 30) {
    throw new Error(`Invalid solved straights: mainLen=${mainLen.toFixed(1)}, westLen=${westLen.toFixed(1)}`);
  }
  const closed = integrateBlueprint(buildBlueprint(mainLen, westLen));
  const closureErr = Math.hypot(closed.endX, closed.endZ);
  if (closureErr > 1e-4) {
    throw new Error(`Loop did not close cleanly: error=${closureErr}`);
  }

  const scale = TARGET_LENGTH_M / closed.totalLen;
  const scaledMainLen = mainLen * scale;
  const scaledWestLen = westLen * scale;

  // Place s = 0 (start/finish line) on the main straight, 225 m after Final Corner exit so all 20 grid slots
  // (spanning 6 + 19*8 = 158 m) sit cleanly on the dead-straight main straight.
  const startOffsetM = 225;
  if (scaledMainLen - startOffsetM < 250) {
    throw new Error(`Main straight (${scaledMainLen.toFixed(1)} m) too short for grid and run to Turn 1`);
  }

  // Resample onto uniform 5 m spacing starting at startOffsetM, shifted so s = 0 is at (0, 0, 0)
  const sampleAtRawS = (rawS: number): TracePoint => {
    const wrapped = ((rawS % closed.totalLen) + closed.totalLen) % closed.totalLen;
    // Binary search on pts.s
    const pts = closed.pts;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].s <= wrapped) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const b = pts[hi];
    const span = Math.max(1e-9, b.s - a.s);
    const t = Math.min(1, Math.max(0, (wrapped - a.s) / span));
    return {
      s: wrapped,
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      theta: a.theta + (b.theta - a.theta) * t,
      k: a.k + (b.k - a.k) * t,
      turn: t < 0.5 ? a.turn : b.turn,
      sector: t < 0.5 ? a.sector : b.sector,
    };
  };

  const origin = sampleAtRawS(startOffsetM / scale);
  const samples: {
    s: number;
    x: number;
    z: number;
    tx: number;
    tz: number;
    rx: number;
    rz: number;
    k: number;
    turn: number;
    sector: 1 | 2 | 3;
  }[] = [];

  for (let i = 0; i < NUM_SAMPLES; i++) {
    const sM = i * SAMPLE_SPACING_M;
    const rawS = ((startOffsetM + sM) / scale) % closed.totalLen;
    const pt = sampleAtRawS(rawS);
    const x = (pt.x - origin.x) * scale;
    const z = (pt.z - origin.z) * scale;
    const tx = Math.cos(pt.theta);
    const tz = Math.sin(pt.theta);
    // Horizontal right vector = (-tz, tx)
    const rx = -tz;
    const rz = tx;
    samples.push({
      s: sM,
      x,
      z,
      tx,
      tz,
      rx,
      rz,
      k: pt.k / scale,
      turn: pt.turn,
      sector: pt.sector,
    });
  }

  // Recompute scaled turn spans shifted by startOffsetM
  const wrapS = (v: number) => ((v % TARGET_LENGTH_M) + TARGET_LENGTH_M) % TARGET_LENGTH_M;
  const turns = closed.turns.map((t) => ({
    ...t,
    scaledRadiusM: t.seg.radiusM * scale,
    startS: wrapS(t.startS * scale - startOffsetM),
    endS: wrapS(t.endS * scale - startOffsetM),
    apexS: wrapS(t.apexS * scale - startOffsetM),
  }));

  // Verify minimum clearance between non-adjacent track stretches (>= 60 m apart along the lap)
  let minGapM = Infinity;
  for (let i = 0; i < NUM_SAMPLES; i++) {
    for (let j = i + 1; j < NUM_SAMPLES; j++) {
      const dsLap = Math.min((j - i) * SAMPLE_SPACING_M, TARGET_LENGTH_M - (j - i) * SAMPLE_SPACING_M);
      if (dsLap < 90) continue;
      const d = Math.hypot(samples[i].x - samples[j].x, samples[i].z - samples[j].z);
      if (d < minGapM) minGapM = d;
    }
  }
  if (minGapM < 45) {
    throw new Error(`Track stretches pass too close to each other: minGap=${minGapM.toFixed(1)} m`);
  }

  return { samples, turns, scale, scaledMainLen, scaledWestLen, minGapM };
}

/**
 * Smooth minimum-curvature racing line offset (m, + right) by iterative Gauss-Seidel relaxation of the discrete
 * lateral curvature `k_line(i) ≈ k(i) - (ro[i+1] - 2*ro[i] + ro[i-1]) / ds^2`, clamped well inside the road edges.
 */
function computeRacingLine(
  samples: { x: number; z: number; rx: number; rz: number; k: number }[],
  maxOffsetM: number
): number[] {
  const n = samples.length;
  const ds = SAMPLE_SPACING_M;
  const ro = new Float64Array(n);

  // Minimize sum_i (k(i) - (ro[i+1] - 2*ro[i] + ro[i-1])/ds^2)^2 + reg * ro[i]^2 via gradient descent
  // Keep a small regularizer so straights drift smoothly back toward the middle
  const reg = 2e-6;
  const step = 0.08 * ds * ds * ds * ds;
  const grad = new Float64Array(n);
  const kLine = new Float64Array(n);

  for (let iter = 0; iter < 1500; iter++) {
    for (let i = 0; i < n; i++) {
      const im = (i - 1 + n) % n;
      const ip = (i + 1) % n;
      kLine[i] = samples[i].k - (ro[ip] - 2 * ro[i] + ro[im]) / (ds * ds);
    }
    const invDs2 = 1 / (ds * ds);
    for (let i = 0; i < n; i++) {
      const im = (i - 1 + n) % n;
      const ip = (i + 1) % n;
      // d/d(ro[i]) of sum kLine^2 = 2 * (-kLine[im] + 2*kLine[i] - kLine[ip]) / ds^2
      grad[i] = 2 * (-kLine[im] + 2 * kLine[i] - kLine[ip]) * invDs2 + 2 * reg * ro[i];
    }
    for (let i = 0; i < n; i++) {
      let v = ro[i] - step * grad[i];
      if (v > maxOffsetM) v = maxOffsetM;
      else if (v < -maxOffsetM) v = -maxOffsetM;
      ro[i] = v;
    }
  }

  // Light periodic smoothing [1, 2, 1] x 4 so derivatives are silky smooth
  const tmp = new Float64Array(n);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < n; i++) {
      tmp[i] = 0.25 * ro[(i - 1 + n) % n] + 0.5 * ro[i] + 0.25 * ro[(i + 1) % n];
    }
    ro.set(tmp);
  }
  return Array.from(ro);
}

/** Simple quasi-steady speed profile (km/h) for sample `v`, `gas`, `brk` and turn apex estimates */
function computeSimpleSpeedProfile(
  samples: { x: number; z: number; rx: number; rz: number }[],
  ro: number[]
): { vKmh: number[]; gas: number[]; brk: number[] } {
  const n = samples.length;
  const ds = SAMPLE_SPACING_M;
  const rxPts = samples.map((s, i) => [s.x + s.rx * ro[i], s.z + s.rz * ro[i]] as const);

  // Measure curvature of the racing line
  const vMaxMs = 92; // ~331 km/h
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p0 = rxPts[(i - 2 + n) % n];
    const p1 = rxPts[i];
    const p2 = rxPts[(i + 2) % n];
    const ax = p1[0] - p0[0];
    const az = p1[1] - p0[1];
    const bx = p2[0] - p1[0];
    const bz = p2[1] - p1[1];
    const al = Math.hypot(ax, az) || 1;
    const bl = Math.hypot(bx, bz) || 1;
    const cross = (ax * bz - az * bx) / (al * bl);
    const dot = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (al * bl)));
    const dTheta = Math.abs(Math.atan2(cross, dot));
    const chord = Math.hypot(p2[0] - p0[0], p2[1] - p0[1]) || 1;
    const k = dTheta / (0.5 * chord);
    if (k < 1e-4) {
      v[i] = vMaxMs;
    } else {
      // Aero-assisted lateral acceleration rises with speed: iterate 3 times
      let vi = Math.sqrt(18 / k);
      for (let it = 0; it < 4; it++) {
        const aLat = 18.5 + 0.0042 * vi * vi;
        vi = Math.min(vMaxMs, Math.sqrt(aLat / k));
      }
      v[i] = vi;
    }
  }

  // Forward acceleration pass (2 full laps to settle periodic boundary)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const vi = v[i];
      const aLong = Math.max(1.5, 13.5 * (1 - (vi / vMaxMs) ** 1.6));
      const vNext = Math.sqrt(vi * vi + 2 * aLong * ds);
      if (vNext < v[next]) v[next] = vNext;
    }
  }
  // Backward braking pass (2 full laps)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const prev = (i - 1 + n) % n;
      const vi = v[i];
      const aBrk = 22 + 0.0045 * vi * vi;
      const vPrev = Math.sqrt(vi * vi + 2 * aBrk * ds);
      if (vPrev < v[prev]) v[prev] = vPrev;
    }
  }

  const vKmh: number[] = [];
  const gas: number[] = [];
  const brk: number[] = [];
  for (let i = 0; i < n; i++) {
    const v0 = v[i];
    const v1 = v[(i + 1) % n];
    const dv = v1 - v0;
    vKmh.push(round(v0 * 3.6, 1));
    if (dv < -0.35) {
      gas.push(0);
      brk.push(1);
    } else if (dv < 0.05 && v0 < vMaxMs - 2) {
      gas.push(0.5);
      brk.push(0);
    } else {
      gas.push(1);
      brk.push(0);
    }
  }
  return { vKmh, gas, brk };
}

function estimateGear(speedKmh: number): number {
  if (speedKmh < 85) return 2;
  if (speedKmh < 125) return 3;
  if (speedKmh < 165) return 4;
  if (speedKmh < 210) return 5;
  if (speedKmh < 255) return 6;
  if (speedKmh < 295) return 7;
  return 8;
}

function buildTrackJson() {
  const { samples, turns, scaledMainLen, scaledWestLen, minGapM } = buildClosedLoop();

  // Compute smooth racing line inside the road (margin 2.3 m from road edge)
  const ro = computeRacingLine(samples, HALF_WIDTH_M - 2.3);
  const { vKmh, gas, brk } = computeSimpleSpeedProfile(samples, ro);

  // Sector boundaries on straights:
  // Sector 1: s = 0 .. after T2 hairpin exit
  // Sector 2: after T2 .. after T5 fast kink
  // Sector 3: after T5 .. TARGET_LENGTH_M
  const t2 = turns.find((t) => t.seg.number === 2)!;
  const t5 = turns.find((t) => t.seg.number === 5)!;
  const sec2Start = Math.round((t2.endS + 25) / SAMPLE_SPACING_M) * SAMPLE_SPACING_M;
  const sec3Start = Math.round((t5.endS + 25) / SAMPLE_SPACING_M) * SAMPLE_SPACING_M;

  const sectorOfS = (s: number): 1 | 2 | 3 => (s < sec2Start ? 1 : s < sec3Start ? 2 : 3);

  const sampleAtS = (s: number) => {
    const w = ((s % TARGET_LENGTH_M) + TARGET_LENGTH_M) % TARGET_LENGTH_M;
    const idx = Math.round(w / SAMPLE_SPACING_M) % NUM_SAMPLES;
    return samples[idx];
  };

  const gateAt = (s: number) => {
    const pt = sampleAtS(s);
    return {
      s: round(s, 1),
      left: [round(pt.x - pt.rx * HALF_WIDTH_M), 0, round(pt.z - pt.rz * HALF_WIDTH_M)],
      right: [round(pt.x + pt.rx * HALF_WIDTH_M), 0, round(pt.z + pt.rz * HALF_WIDTH_M)],
      normal: [round(pt.tx, 5), 0, round(pt.tz, 5)],
    };
  };

  const sectors = [
    { id: 1, startS: 0, endS: sec2Start, gate: gateAt(0) },
    { id: 2, startS: sec2Start, endS: sec3Start, gate: gateAt(sec2Start) },
    { id: 3, startS: sec3Start, endS: TARGET_LENGTH_M, gate: gateAt(sec3Start) },
  ];

  // Checkpoints every 180 m (10 evenly spaced gates around the 1800 m lap)
  const checkpoints = [];
  for (let id = 0; id < 10; id++) {
    const s = id * 180;
    const g = gateAt(s);
    checkpoints.push({ id, s: g.s, left: g.left, right: g.right, normal: g.normal });
  }

  // 20 staggered grid slots behind the start/finish line on the main straight
  const spawnGrid = [];
  for (let i = 0; i < GRID_SLOTS; i++) {
    const slot = i + 1;
    const s = TARGET_LENGTH_M - GRID_POLE_BACK_M - i * GRID_SPACING_M;
    const lateral = slot % 2 === 1 ? GRID_LATERAL_M : -GRID_LATERAL_M;
    // On the main straight (s in [TARGET_LENGTH_M - 225, TARGET_LENGTH_M]), centerline runs exactly along +X at z = 0
    const pt = sampleAtS(s);
    const x = pt.x + pt.rx * lateral;
    const z = pt.z + pt.rz * lateral;
    const yawRad = Math.atan2(pt.tx, pt.tz);
    spawnGrid.push({
      slot,
      s: round(s, 2),
      lateral: round(lateral, 2),
      position: [round(x), 0, round(z)],
      yawRad: round(yawRad, 5),
      forward: [round(pt.tx, 5), 0, round(pt.tz, 5)],
    });
  }

  // Turn metadata
  const turnMetadata = turns.map((t) => {
    const apexIdx = Math.round(t.apexS / SAMPLE_SPACING_M) % NUM_SAMPLES;
    let minV = vKmh[apexIdx];
    const startIdx = Math.floor(t.startS / SAMPLE_SPACING_M);
    const endIdx = Math.ceil(t.endS / SAMPLE_SPACING_M);
    for (let i = startIdx; i <= endIdx; i++) {
      const vi = vKmh[((i % NUM_SAMPLES) + NUM_SAMPLES) % NUM_SAMPLES];
      if (vi < minV) minV = vi;
    }
    const dir = t.seg.angleDeg > 0 ? "right" : "left";
    const r = Math.round(t.scaledRadiusM);
    const deg = Math.round(Math.abs(t.seg.angleDeg));
    const apexKmh = Math.round(minV);
    const gear = estimateGear(apexKmh);
    return {
      number: t.seg.number,
      name: t.seg.name,
      complexName: t.seg.complexName,
      sector: sectorOfS(t.apexS),
      elevationM: 0,
      bankingDeg: 0,
      apexSpeedKmh: apexKmh,
      gear,
      direction: dir,
      radiusM: r,
      angleDeg: deg,
      description: `${dir === "right" ? "Right" : "Left"}-hander, ${deg} deg at R=${r} m, apex ${apexKmh} km/h in gear ${gear}.`,
      sApprox: Math.round(t.apexS),
    };
  });

  // One DRS zone on the start/finish straight (detection before Final Corner, active from s=20 m to s=270 m)
  const drsZones = [
    {
      id: "DRS_1",
      detection: round((TARGET_LENGTH_M - 300) / TARGET_LENGTH_M, 4),
      start: round(20 / TARGET_LENGTH_M, 4),
      end: round(270 / TARGET_LENGTH_M, 4),
    },
  ];

  // Trackside TV cameras: 6 cameras evenly spaced around the lap, elevated 8 m outside the road
  const numCams = 6;
  const cameras = [];
  for (let c = 0; c < numCams; c++) {
    const inPoint = round(c / numCams, 4);
    const outPoint = round((c + 1) / numCams, 4);
    const midS = ((c + 0.5) / numCams) * TARGET_LENGTH_M;
    const pt = sampleAtS(midS);
    const lookPt = sampleAtS(midS - 35);
    const side = pt.k >= 0 ? -1 : 1; // outside of corners
    const camX = pt.x + pt.rx * side * 20;
    const camY = 8;
    const camZ = pt.z + pt.rz * side * 20;
    const dx = lookPt.x - camX;
    const dy = 1 - camY;
    const dz = lookPt.z - camZ;
    const dl = Math.hypot(dx, dy, dz) || 1;
    cameras.push({
      name: `CAM_${c + 1}`,
      position: [round(camX), camY, round(camZ)],
      forward: [round(dx / dl, 5), round(dy / dl, 5), round(dz / dl, 5)],
      up: [0, 1, 0],
      minFov: 16,
      maxFov: 46,
      inPoint,
      outPoint,
    });
  }

  // Kerbs on corner apexes (inside) and corner exits (outside, for 20 m past apex)
  const kL = new Uint8Array(NUM_SAMPLES);
  const kR = new Uint8Array(NUM_SAMPLES);
  for (const t of turns) {
    const isRight = t.seg.angleDeg > 0;
    const insideArr = isRight ? kR : kL;
    const outsideArr = isRight ? kL : kR;
    const sIn0 = Math.floor((t.startS + 10) / SAMPLE_SPACING_M);
    const sIn1 = Math.ceil((t.endS - 5) / SAMPLE_SPACING_M);
    for (let i = sIn0; i <= sIn1; i++) {
      insideArr[((i % NUM_SAMPLES) + NUM_SAMPLES) % NUM_SAMPLES] = 1;
    }
    const sOut0 = Math.floor((t.endS - 15) / SAMPLE_SPACING_M);
    const sOut1 = Math.ceil((t.endS + 25) / SAMPLE_SPACING_M);
    for (let i = sOut0; i <= sOut1; i++) {
      outsideArr[((i % NUM_SAMPLES) + NUM_SAMPLES) % NUM_SAMPLES] = 1;
    }
  }

  const leftBnd: number[][] = [];
  const rightBnd: number[][] = [];
  const wallLeftBnd: number[][] = [];
  const wallRightBnd: number[][] = [];
  const rawSamples = [];

  // Smooth wall distances from centreline: 19.5 m on straights/outsides, tucked safely inside tight apexes so
  // the inner barrier never bunches or self-intersects around the hairpin (R ~ 23 m).
  const rawWallL = new Float64Array(NUM_SAMPLES);
  const rawWallR = new Float64Array(NUM_SAMPLES);
  for (let i = 0; i < NUM_SAMPLES; i++) {
    const k = samples[i].k;
    // Left side is inside when k < 0; right side is inside when k > 0
    rawWallL[i] = k < -1e-4 ? Math.min(19.5, Math.max(HALF_WIDTH_M + 4, 0.65 / Math.abs(k))) : 19.5;
    rawWallR[i] = k > 1e-4 ? Math.min(19.5, Math.max(HALF_WIDTH_M + 4, 0.65 / Math.abs(k))) : 19.5;
  }
  const smoothWall = (arr: Float64Array): Float64Array => {
    const out = new Float64Array(arr);
    const tmp = new Float64Array(arr.length);
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < arr.length; i++) {
        tmp[i] = 0.25 * out[(i - 1 + arr.length) % arr.length] + 0.5 * out[i] + 0.25 * out[(i + 1) % arr.length];
      }
      out.set(tmp);
    }
    return out;
  };
  const wallLArr = smoothWall(rawWallL);
  const wallRArr = smoothWall(rawWallR);

  for (let i = 0; i < NUM_SAMPLES; i++) {
    const pt = samples[i];
    const rOff = ro[i];
    const wallL = round(wallLArr[i], 2);
    const wallR = round(wallRArr[i], 2);
    const runoffL = round(wallL - HALF_WIDTH_M, 2);
    const runoffR = round(wallR - HALF_WIDTH_M, 2);
    const sec = sectorOfS(pt.s);

    leftBnd.push([round(pt.x - pt.rx * HALF_WIDTH_M), 0, round(pt.z - pt.rz * HALF_WIDTH_M)]);
    rightBnd.push([round(pt.x + pt.rx * HALF_WIDTH_M), 0, round(pt.z + pt.rz * HALF_WIDTH_M)]);
    wallLeftBnd.push([round(pt.x - pt.rx * wallL), 0, round(pt.z - pt.rz * wallL)]);
    wallRightBnd.push([round(pt.x + pt.rx * wallR), 0, round(pt.z + pt.rz * wallR)]);

    rawSamples.push({
      s: pt.s,
      p: [round(pt.x), 0, round(pt.z)],
      r: [round(pt.x + pt.rx * rOff), 0, round(pt.z + pt.rz * rOff)],
      t: [round(pt.tx, 5), 0, round(pt.tz, 5)],
      yProf: [0, 0, 0, 0, 0, 0, 0, 0, 0],
      ro: round(rOff, 3),
      w: ROAD_WIDTH_M,
      b: 0,
      g: 1,
      v: vKmh[i],
      gas: gas[i],
      brk: brk[i],
      sec,
      turn: pt.turn,
      zone: pt.turn === 0 ? "main_straight" : "runoff",
      kL: kL[i],
      kR: kR[i],
      rL: runoffL,
      rR: runoffR,
      gL: 0,
      gR: 0,
      wL: wallL,
      wR: wallR,
      roGt3: round(rOff, 3),
    });
  }

  const data = {
    metadata: {
      name: TRACK.name,
      shortName: TRACK.name,
      description: `Flat ${(TARGET_LENGTH_M / 1000).toFixed(2)} km synthetic eight-turn circuit generated from code (scripts/tracks/build-test-pad.ts): ${Math.round(scaledMainLen)} m main straight, medium sweeper, hairpin, S-chicane and fast kink.`,
      country: "LibreCorsa",
      city: "Proving Ground",
      lengthMeters: TARGET_LENGTH_M,
      widthMeters: `${ROAD_WIDTH_M}m`,
      pitboxes: 0,
      direction: "clockwise",
      geotags: [],
      author: "LibreCorsa (scripts/tracks/build-test-pad.ts)",
      originOffset: [0, 0, 0],
      latProfileOffsets: LAT_PROFILE_OFFSETS,
      sampleSpacingM: SAMPLE_SPACING_M,
      elevationRangeM: [0, 0],
      baseAltitudeM: 0,
      surfaces: {
        roadGrip: 1,
        tarmacGrip: 0.78,
        kerbGrip: 0.96,
      },
      surfaceTable: {
        kerb: {
          bumpHeightM: 0.016,
          bumpLengthM: 0.8,
          bumpRise: 0.8125,
        },
      },
      otherLayoutRoads: [],
    },
    drsZones,
    cameras,
    turns: turnMetadata,
    sectors,
    checkpoints,
    spawnGrid,
    pitLane: { none: true },
    boundaries: {
      spacingM: SAMPLE_SPACING_M,
      left: leftBnd,
      right: rightBnd,
      wallLeft: wallLeftBnd,
      wallRight: wallRightBnd,
    },
    samples: rawSamples,
  };

  return { data, scaledMainLen, scaledWestLen, minGapM };
}

const LICENSE_TEXT = `# ${TRACK.name} licence

The ${TRACK.name} circuit (\`test-content/tracks/${TRACK_ID}/track_data.json\`) was created for LibreCorsa and generated from code by \`scripts/tracks/build-test-pad.ts\`.

It is dedicated to the public domain under **CC0 1.0 Universal (CC0 1.0) Public Domain Dedication**:
https://creativecommons.org/publicdomain/zero/1.0/

To the extent possible under law, the LibreCorsa contributors have waived all copyright and related or neighboring rights to this circuit data. You can copy, modify, distribute and perform the work, even for commercial purposes, all without asking permission.
`;

function main(): void {
  const { data, scaledMainLen, scaledWestLen, minGapM } = buildTrackJson();
  mkdirSync(OUT_DIR, { recursive: true });
  const trackFile = path.join(OUT_DIR, "track_data.json");
  const licenseFile = path.join(OUT_DIR, "LICENSE.md");
  writeFileSync(trackFile, `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(licenseFile, LICENSE_TEXT);

  console.log(`Wrote ${path.relative(ROOT, trackFile)} (${data.samples.length} samples, ${data.metadata.lengthMeters} m)`);
  console.log(`Wrote ${path.relative(ROOT, licenseFile)}`);
  console.log(
    `Layout: main straight ${scaledMainLen.toFixed(1)} m, west straight ${scaledWestLen.toFixed(1)} m, min clearance ${minGapM.toFixed(1)} m, ${data.turns.length} turns, ${data.spawnGrid.length} grid slots`
  );
  for (const t of data.turns) {
    console.log(`  T${t.number} ${t.complexName.padEnd(16)} ${t.direction.padEnd(5)} ${String(t.angleDeg).padStart(3)} deg  R=${String(t.radiusM).padStart(3)} m  s=${String(t.sApprox).padStart(4)} m  apex~${t.apexSpeedKmh} km/h (G${t.gear})`);
  }
}

main();
