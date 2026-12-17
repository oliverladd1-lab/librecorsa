/**
 * Speed Test Circuit: the local-only 7.2 km, eight-turn circuit with a nearly 2 km straight.
 * Requires `npx tsx scripts/tracks/build-test-pad.ts speed_test` first.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { REPO_TRACK_IDS } from "../../src/lib/hosted-content";
import { createLc25Sim } from "../../src/lib/sim/f12025-car/Lc25Sim";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../../src/lib/track-data";
import { TRACKS, type TrackInfo } from "../../src/lib/track-registry";
import trackIndex from "../../public/tracks/index.json";

const ROOT = path.resolve(__dirname, "../..");
const ID = "speed_test";
const DATA_PATH = path.join(ROOT, "test-content/tracks/speed_test/track_data.json");
const HOSTED = process.env.NEXT_PUBLIC_HOSTED_CONTENT === "1";
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(64)} ${detail}`);
  if (!ok) failed++;
}

console.log("Speed Test Circuit registry and files");
const publicIndex = trackIndex as TrackInfo[];
const entry = TRACKS.find((track) => track.id === ID);
check("local-only, not published in the public track index", !publicIndex.some((track) => track.id === ID) && !REPO_TRACK_IDS.has(ID));
check("hidden when hosted content is enabled", HOSTED ? !entry : Boolean(entry));
check("generated track data exists", existsSync(DATA_PATH));
check("CC0 licence exists", existsSync(path.join(ROOT, "test-content/tracks/speed_test/LICENSE.md")));

const raw = JSON.parse(readFileSync(DATA_PATH, "utf8")) as RawTrackJson;
setActiveTrack(ID, raw);
const track = getActiveTrackData(1200);
const sampleSpacing = raw.metadata.sampleSpacingM;
const sampleRuns = raw.samples.map((sample) => sample.turn === 0);
let longestStraightSamples = 0;
for (let start = 0; start < sampleRuns.length; start++) {
  if (!sampleRuns[start] || sampleRuns[(start - 1 + sampleRuns.length) % sampleRuns.length]) continue;
  let length = 0;
  while (length < sampleRuns.length && sampleRuns[(start + length) % sampleRuns.length]) length++;
  longestStraightSamples = Math.max(longestStraightSamples, length);
}
const longestStraightM = longestStraightSamples * sampleSpacing;

console.log("\nTrack length, turns and speed-test straight");
check("track is 7.2 km and matches its local registry entry", raw.metadata.lengthMeters === 7200 && track.totalLengthM === 7200 && (!entry || entry.lengthM === 7200), `${track.totalLengthM} m`);
check("eight turns in track data and registry", raw.turns.length === 8 && (!entry || entry.turns === 8), `${raw.turns.length} turns`);
check("longest straight is at least 1.8 km", longestStraightM >= 1800, `${longestStraightM.toFixed(0)} m`);
check("track uses procedural rendering", !track.meshUrl);

console.log("\nHeadless LC25 autopilot full lap");
const sim = createLc25Sim(track, null);
sim.assistPreset = "pro";
sim.resetToStartGrid(true);
sim.aiAutopilot = true;
const dt = 1 / 60;
const maxSteps = 60 * 300;
let offTrackFrames = 0;
let maxAbsLateralM = 0;
let maxSpeedKmh = 0;
let finite = true;
let timedLapMs: number | null = null;
let lastLapCount = 0;

for (let step = 0; step < maxSteps; step++) {
  sim.step(dt, {});
  const telemetry = sim.telemetry;
  if (!Number.isFinite(sim.worldPosition.x) || !Number.isFinite(sim.worldPosition.z) || !Number.isFinite(telemetry.speedKmh)) {
    finite = false;
    break;
  }
  const projection = track.projectWorldToTrack(sim.worldPosition.x, sim.worldPosition.z, sim.sMeters);
  maxAbsLateralM = Math.max(maxAbsLateralM, Math.abs(projection.lateralOffset));
  if (telemetry.offTrack) offTrackFrames++;
  maxSpeedKmh = Math.max(maxSpeedKmh, telemetry.speedKmh);
  if (telemetry.lapCount > lastLapCount && telemetry.lastLapTimeMs !== null) {
    lastLapCount = telemetry.lapCount;
    timedLapMs = telemetry.lastLapTimeMs;
    if (telemetry.lapCount >= 2) break;
  }
}

check("physics stayed finite", finite);
check("LC25 completes a timed lap", timedLapMs !== null && timedLapMs > 60_000 && timedLapMs < 200_000, timedLapMs === null ? `no timed lap (lapCount=${sim.telemetry.lapCount})` : `${(timedLapMs / 1000).toFixed(1)} s`);
check("autopilot stays on the track", offTrackFrames === 0 && maxAbsLateralM <= track.samples[0].width * 0.5 + 0.25, `${offTrackFrames} off-track frames, max lateral ${maxAbsLateralM.toFixed(2)} m`);
check("LC25 reaches 300 km/h for high-speed testing", maxSpeedKmh >= 300, `${maxSpeedKmh.toFixed(0)} km/h`);

console.log(failed ? `\n${failed} speed-test check(s) failed.` : "\nAll speed-test checks passed.");
if (failed) process.exit(1);
