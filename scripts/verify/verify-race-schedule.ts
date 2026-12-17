/**
 * Checks of the scheduled races' timetable (src/lib/net/race-schedule.ts) and of which circuit and car each race is on
 * (src/lib/net/race-rotation.ts): 15-minute slots, the hourly long race at the top of every hour (30 to 45 minutes on a
 * pair of the long races' pool, #413), the weekly challenge's pair at half past (a list pair in a week whose pair has no
 * AI plan), a shuffled list in between with no venue and no car twice in a row (a week-long deck from RACE_PAIRS_FROM_MS,
 * the races before it as they were dealt), races that fit their slot, and the
 * list's pairs, the long races' pool, the weeks' pairs and the grid caps (grid-slots.ts) against the circuits' track
 * files where those are on this machine.
 *
 *   npx tsx scripts/verify/verify-race-schedule.ts
 *   LC_TRACK_FILES=<dir>[:<dir>…] npx tsx scripts/verify/verify-race-schedule.ts   (folders of <id>/track_data.json)
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_RACE_SLOT_S,
  nextRaceSlot,
  RACE_COUNTDOWN_MS,
  RACE_JOIN_CUTOFF_MS,
  raceSlot,
  START_GRID_MS,
} from '../../src/lib/net/race-schedule';
import {
  DRIVER_PACE,
  isLongRaceSlot,
  isWeeklySlot,
  LONG_RACE_MINUTES,
  LONG_RACE_PAIRS,
  longRaceLapsFor,
  longRaceOf,
  longRacePoolAt,
  pairsClash,
  planKeyOf,
  RACE_MIN_SEATS,
  RACE_PAIRS,
  RACE_PAIRS_BEFORE_2026_W51,
  RACE_PAIRS_FROM_MS,
  RACE_TARGET_S,
  raceListAt,
  raceLapsFor,
  racesFrom,
  scheduledRace,
  SLOW_PACE,
  venueOf,
  WEEKLY_PAIRS_WITHOUT_PLAN,
  weeklyRaceRuns,
  type RacePair,
  type ScheduledRace,
} from '../../src/lib/net/race-rotation';
import { raceSeatsOn, STRAIGHT_GRID_CARS } from '../../src/lib/net/grid-slots';
import { tracksOwnPlanChecks } from '../../src/lib/sim/ai/plan-tracking';
import { challengeAt, challengeRaceLapS, CHALLENGE_ROTATION } from '../../src/lib/net/weekly-challenge';
import { isVehicleModelId } from '../../src/types/f1';
import { CARS } from '../../src/lib/cars/car-registry';
import { vehicleClassOf } from '../../src/lib/net/wire';
import { TIMED_RACE_MAX_LAPS } from '../../src/lib/sim/race-length';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(70)} ${detail}`);
  if (!ok) failures.push(name);
};

const S = DEFAULT_RACE_SLOT_S;
const DAY_MS = 86_400_000;
const pairKey = (p: Pick<RacePair, 'trackId' | 'vehicle' | 'car'>) => `${p.trackId}|${p.car ?? p.vehicle}`;
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16);

// The slots
{
  check('slots: one race every 15 minutes', S === 900);
  const monday = Date.UTC(2026, 11, 7);
  const first = nextRaceSlot(monday - RACE_JOIN_CUTOFF_MS, S);
  check('slots: on :00, :15, :30 and :45', [0, 1, 2, 3, 4].map((i) => clock(raceSlot(first.index + i, S).startsMs)).join() === '00:00,00:15,00:30,00:45,01:00');
  const at = raceSlot(first.index + 5, S);
  check(
    'slots: entries close 35 s before the lights, the grid forms 30 s before (kept)',
    RACE_JOIN_CUTOFF_MS === 35_000 && START_GRID_MS === 30_000 && RACE_COUNTDOWN_MS === START_GRID_MS &&
      nextRaceSlot(at.startsMs - RACE_JOIN_CUTOFF_MS, S).index === at.index && nextRaceSlot(at.startsMs - RACE_JOIN_CUTOFF_MS + 1, S).index === at.index + 1,
  );
  // A 20-minute race's number and a 15-minute one's never meet: the old numbers stand for times years back
  const old = nextRaceSlot(Date.UTC(2026, 11, 1, 12), 1200);
  check('slots: a 20-minute race\'s number is a 15-minute race long past', raceSlot(old.index, S).startsMs < Date.UTC(2026, 11, 1) - 365 * DAY_MS);
  // The hour's first race is the long race, the first from half past on the weekly one, at any slot length (with
  // slots of an hour every race is the hour's first: a long race, no weekly)
  const kinds = (slotS: number, n: number) => {
    const at = nextRaceSlot(monday - RACE_JOIN_CUTOFF_MS, slotS).index;
    return Array.from({ length: n }, (_, i) => (isLongRaceSlot(at + i, slotS) ? 'L' : isWeeklySlot(at + i, slotS) ? 'W' : '-')).join('');
  };
  check(
    'slots: the hour\'s first is the long race, the first from half past the weekly one, at any slot length',
    kinds(900, 8) === 'L-W-L-W-' && kinds(600, 7) === 'L--W--L' && kinds(1200, 6) === 'L-WL-W' && kinds(1800, 4) === 'LWLW' && kinds(3600, 3) === 'LLL',
    `15 ${kinds(900, 8)} 10 ${kinds(600, 7)} 20 ${kinds(1200, 6)} 30 ${kinds(1800, 4)} 60 ${kinds(3600, 3)}`,
  );
}

// Five weeks of races, from a Monday, across a week's turn and the turn of the days
const FROM = Date.UTC(2026, 10, 30);
const WEEKS = 5;
const firstIndex = Math.ceil(FROM / (S * 1000));
const races: ScheduledRace[] = racesFrom(firstIndex, (WEEKS * 7 * DAY_MS) / (S * 1000), S);
{
  const clashes = races.slice(1).flatMap((r, i) => (pairsClash(r, races[i]) ? [`${clock(r.startsMs)} ${new Date(r.startsMs).toISOString().slice(0, 10)} ${pairKey(races[i])} -> ${pairKey(r)}`] : []));
  check('shuffle: no venue and no car twice in a row, over five weeks (day and week turns included)', clashes.length === 0, clashes.slice(0, 3).join('; '));

  const minute = (r: ScheduledRace) => new Date(r.startsMs).getUTCMinutes();
  const long = races.filter((r) => minute(r) === 0);
  const weekly = races.filter((r) => minute(r) === 30);
  const notWeekly = races.filter((r) => minute(r) !== 30);
  // The dealt races: neither the long race nor the weekly slot's
  const dealt = races.filter((r) => minute(r) === 15 || minute(r) === 45);
  check(
    'long: every :00 race is a long race of 30-45 min on a pair of the pool, its laps the estimate at a good pace',
    long.length === WEEKS * 7 * 24 &&
      long.every(
        (r) =>
          r.raceMinutes !== undefined &&
          (LONG_RACE_MINUTES as readonly number[]).includes(r.raceMinutes) &&
          longRacePoolAt(r.startsMs).some((p) => pairKey(p) === pairKey(r) && p.lapS === r.lapS) &&
          r.laps === longRaceLapsFor(r.raceMinutes, r.lapS) &&
          r.laps <= TIMED_RACE_MAX_LAPS &&
          !r.weekly &&
          r.fixedSetup === undefined,
      ),
  );
  check('long: and no other race is timed', races.every((r) => (r.raceMinutes !== undefined) === (minute(r) === 0)));
  const lengths = new Map<number, number>();
  for (const r of long) lengths.set(r.raceMinutes ?? 0, (lengths.get(r.raceMinutes ?? 0) ?? 0) + 1);
  check(
    'long: the length varies, every length of the four comes up in about a quarter of the hours',
    lengths.size === LONG_RACE_MINUTES.length && [...lengths.values()].every((n) => n > long.length * 0.18 && n < long.length * 0.32),
    JSON.stringify(Object.fromEntries(lengths)),
  );
  const twice = long.slice(1).filter((r, i) => pairKey(r) === pairKey(long[i]));
  check('long: no pair two hours running', twice.length === 0, twice.slice(0, 3).map((r) => `${new Date(r.startsMs).toISOString().slice(0, 16)} ${pairKey(r)}`).join('; '));
  const onWeek = long.filter((r) => weeklyRaceRuns(r.startsMs) && planKeyOf(r) === planKeyOf(challengeAt(r.startsMs).race));
  check('long: never on the week\'s own pair, which races at half past', onWeek.length === 0, onWeek.slice(0, 3).map(pairKey).join());
  const longAfterSwitch = long.filter((r) => r.startsMs >= RACE_PAIRS_FROM_MS);
  const longRuns = new Map<string, number>();
  for (const r of longAfterSwitch) longRuns.set(pairKey(r), (longRuns.get(pairKey(r)) ?? 0) + 1);
  check(
    'long: every pair of the pool runs, in fair shares',
    longRuns.size === LONG_RACE_PAIRS.length && Math.min(...longRuns.values()) >= (longAfterSwitch.length / LONG_RACE_PAIRS.length) * 0.7,
    JSON.stringify(Object.fromEntries(longRuns)),
  );
  check(
    'long: worked out from its slot alone, cold, in any order, as the schedule has it',
    [long[40], long[3], long[400]].every((r) => {
      const l = longRaceOf(r.index, S);
      return pairKey(l.pair) === pairKey(r) && l.minutes === r.raceMinutes && JSON.stringify(scheduledRace(r.index, S)) === JSON.stringify(r);
    }),
  );
  check(
    'shuffle: every :30 race is the weekly challenge\'s pair, and says so (in a week whose pair has an AI plan)',
    weekly.every((r) => {
      const w = challengeAt(r.startsMs).race;
      if (!weeklyRaceRuns(r.startsMs)) return true;
      return r.weekly && r.trackId === w.trackId && r.vehicle === w.vehicle && r.car === w.car && r.week === challengeAt(r.startsMs).id;
    }),
  );
  // 7 Dec 2026 (W50): the Liana at Monaco, which has no AI plan there. The :30 races are dealt from the list
  const w50 = weekly.filter((r) => r.week === '2026-W50');
  check(
    'swap: in W50 (the Liana at Monaco, no AI plan) every :30 race is a list pair, not called the weekly race',
    w50.length === 7 * 24 && !weeklyRaceRuns(Date.UTC(2026, 11, 7)) &&
      w50.every((r) => !r.weekly && !(r.trackId === 'monaco' && r.vehicle === 'liana') && raceListAt(r.startsMs).pairs.some((p) => pairKey(p) === pairKey(r)) && r.week === '2026-W50'),
    `${new Set(w50.map(pairKey)).size} different pairs at :30`,
  );
  check(
    'swap: and the weeks either side of it race their own pair (W51 at RISE) or a list pair (W49, the MTR at Chang, no plan)',
    weekly.filter((r) => r.week === '2026-W51').every((r) => r.weekly && r.trackId === 'rwanda_official') &&
      weekly.filter((r) => r.week === '2026-W49').every((r) => !r.weekly && !(r.trackId === 'chang' && r.vehicle === 'mtr-496r')),
  );
  check(
    'shuffle: and no other race is on it (it runs once an hour)',
    notWeekly.every((r) => {
      const w = challengeAt(r.startsMs).race;
      return !r.weekly && !(r.trackId === w.trackId && r.vehicle === w.vehicle);
    }),
  );

  // Every pair, every week (but the week's own pair, if listed), a swapped week's :30 races included: a week deals 336
  // races (504 in a swapped week) from the list in force then, so a pair may sit a day out, never a week. Every dealt
  // race is next to the weekly race (:15 before it, :45 after it), so in a week whose race runs the other pairs of its
  // car and of its circuit sit the week out (the week's own runs every hour, and the long races have theirs)
  const weeks = new Map<string, Map<string, number>>();
  for (const r of races.filter((x) => !x.weekly && x.raceMinutes === undefined)) {
    if (!weeks.has(r.week)) weeks.set(r.week, new Map());
    const m = weeks.get(r.week)!;
    m.set(pairKey(r), (m.get(pairKey(r)) ?? 0) + 1);
  }
  const missing = [...weeks].flatMap(([week, seen]) => {
    const w = challengeAt(races.find((r) => r.week === week)!.startsMs).race;
    const weekRuns = weeklyRaceRuns(races.find((r) => r.week === week)!.startsMs);
    const list = raceListAt(races.find((r) => r.week === week)!.startsMs).pairs;
    return list.filter((p) => !(weekRuns && pairsClash(p, w)) && (seen.get(pairKey(p)) ?? 0) < 3).map((p) => `${week} ${pairKey(p)} ${seen.get(pairKey(p)) ?? 0}`);
  });
  check('shuffle: every pair of the list runs three times a week or more (but those of the week\'s car and circuit)', missing.length === 0, missing.slice(0, 3).join('; '));

  // The same clock time on different days: different races (the old rotation's fault)
  const byTime = new Map<string, Set<string>>();
  const timesOfPair = new Map<string, Set<string>>();
  for (const r of dealt.slice(0, 28 * 48)) {
    const t = clock(r.startsMs);
    if (!byTime.has(t)) byTime.set(t, new Set());
    byTime.get(t)!.add(pairKey(r));
    if (!timesOfPair.has(pairKey(r))) timesOfPair.set(pairKey(r), new Set());
    timesOfPair.get(pairKey(r))!.add(t);
  }
  const fewest = Math.min(...[...byTime.values()].map((s) => s.size));
  check('shuffle: over four weeks each clock time sees at least 10 different pairs', byTime.size === 48 && fewest >= 10, `fewest ${fewest} at one of ${byTime.size} times`);
  // Most of a pair's races are at a clock time it hadn't had yet (a pair runs about 48 / pairs times a day)
  const runsOf = new Map<string, number>();
  for (const r of dealt.slice(0, 28 * 48)) runsOf.set(pairKey(r), (runsOf.get(pairKey(r)) ?? 0) + 1);
  const spread = [...timesOfPair].map(([k, s]) => s.size / (runsOf.get(k) ?? 1));
  const narrowest = Math.min(...spread);
  // (two dealt races an hour since the long race: 48 clock times a day, half the old 72's spread is the floor)
  check(
    'shuffle: and each pair runs at a different clock time in half of its races or more',
    RACE_PAIRS.every((p) => timesOfPair.has(pairKey(p))) && narrowest >= 1 / 2,
    `narrowest ${(narrowest * 100).toFixed(0)} %`,
  );
  const dayOrder = (d: number) => dealt.filter((r) => Math.floor(r.startsMs / DAY_MS) === d).map(pairKey).join();
  const d0 = Math.floor(FROM / DAY_MS);
  check('shuffle: two days never run in the same order', new Set(Array.from({ length: 28 }, (_, i) => dayOrder(d0 + i))).size === 28);
  // The same pair again within six races only when nothing else fits
  let soon = 0;
  for (let i = 0; i < dealt.length; i++) {
    for (let j = Math.max(0, i - 4); j < i; j++) if (pairKey(dealt[j]) === pairKey(dealt[i])) soon++;
  }
  check('shuffle: a pair seldom comes back within the next four shuffled races', soon <= dealt.length * 0.01, `${soon} of ${dealt.length}`);
}

// Every week of the rotation, round once: no clash anywhere (a swapped :30 race and the long races included, and around
// every week's and day's turn), the weekly race only in a week whose pair has a plan, and a sane deal on every day
{
  const n = CHALLENGE_ROTATION.length;
  const from = Math.ceil(Date.UTC(2026, 10, 9) / (S * 1000));
  const all = racesFrom(from, (n * 7 * DAY_MS) / (S * 1000), S);
  const clashes = all.slice(1).flatMap((r, i) => (pairsClash(r, all[i]) ? [`${new Date(r.startsMs).toISOString().slice(0, 16)} ${pairKey(all[i])} -> ${pairKey(r)}`] : []));
  check(`rotation: no venue and no car twice in a row over all ${n} weeks`, clashes.length === 0, clashes.slice(0, 3).join('; '));
  const swapped = new Set<string>();
  const wrong: string[] = [];
  for (const r of all) {
    const top = new Date(r.startsMs).getUTCMinutes() === 30;
    const w = challengeAt(r.startsMs).race;
    const runs = !WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf(w));
    if (runs !== weeklyRaceRuns(r.startsMs)) wrong.push(`${r.week}: weeklyRaceRuns`);
    if (top && runs && !(r.weekly && r.trackId === w.trackId && r.vehicle === w.vehicle)) wrong.push(`${r.week} ${clock(r.startsMs)}: not the week's pair`);
    if (top && !runs) {
      swapped.add(r.week);
      if (r.weekly || !raceListAt(r.startsMs).pairs.some((p) => pairKey(p) === pairKey(r))) wrong.push(`${r.week} ${clock(r.startsMs)}: ${pairKey(r)} weekly=${r.weekly}`);
    }
    if (!top && r.weekly) wrong.push(`${r.week} ${clock(r.startsMs)}: weekly off the hour`);
  }
  const swapWeeks = CHALLENGE_ROTATION.filter((c) => WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf(c.race))).length;
  check(
    'rotation: the :30 race is the week\'s pair where it has a plan, else a list pair not called weekly',
    wrong.length === 0 && swapped.size === swapWeeks,
    `${swapped.size} of ${n} weeks swap; ${wrong.slice(0, 3).join('; ')}`,
  );
  // Before RACE_PAIRS_FROM_MS a day deals 48 races from the list (72 in a swapped week): no pair twice in a day while
  // others sit it out, and a swapped week's day deals every pair
  const perDay = new Map<number, Map<string, number>>();
  const perWeek = new Map<string, Map<string, number>>();
  for (const r of all) {
    if (r.weekly || r.raceMinutes !== undefined) continue;
    const d = Math.floor(r.startsMs / DAY_MS);
    if (!perDay.has(d)) perDay.set(d, new Map());
    const m = perDay.get(d)!;
    m.set(pairKey(r), (m.get(pairKey(r)) ?? 0) + 1);
    if (raceListAt(r.startsMs).deal !== 'week') continue;
    if (!perWeek.has(r.week)) perWeek.set(r.week, new Map());
    const k = perWeek.get(r.week)!;
    k.set(pairKey(r), (k.get(pairKey(r)) ?? 0) + 1);
  }
  const badDays = [...perDay].filter(([d]) => raceListAt(d * DAY_MS).deal === 'day').flatMap(([d, m]) => {
    const w = challengeAt(d * DAY_MS).race;
    const want = raceListAt(d * DAY_MS).pairs.filter((p) => !(p.trackId === w.trackId && p.vehicle === w.vehicle)).length;
    const counts = [...m.values()];
    const races = counts.reduce((a, b) => a + b, 0);
    // (fewer races than pairs: each at most once, but for a deck topped up at the day's end; more: every pair)
    const ok = races < want ? m.size >= races - 2 && Math.max(...counts) <= 2 : m.size === want && Math.max(...counts) - Math.min(...counts) <= 3;
    return ok ? [] : [`${new Date(d * DAY_MS).toISOString().slice(0, 10)} ${races} races ${m.size} pairs ${Math.min(...counts)}-${Math.max(...counts)}`];
  });
  check('rotation: before the week-long deal a day deals different pairs (every pair in a swapped week, each within 3 races of the others)', badDays.length === 0, badDays.slice(0, 3).join('; '));
  // From RACE_PAIRS_FROM_MS a week deals 336 races (504 in a swapped week) from RACE_PAIRS in week-long decks: every pair
  // the week's race leaves free (not of its car or circuit, when it runs) three times or more in every week of the
  // rotation, the most dealt within WEEK_SPREAD races of the least, and none more than twice in a day
  const WEEK_SPREAD = 4;
  const weekly3 = [...perWeek].flatMap(([week, seen]) => {
    const startsMs = all.find((r) => r.week === week)!.startsMs;
    const w = challengeAt(startsMs).race;
    const runs = weeklyRaceRuns(startsMs);
    const counts = RACE_PAIRS.filter((p) => !(runs && pairsClash(p, w))).map((p) => seen.get(pairKey(p)) ?? 0);
    const extra = [...seen.keys()].filter((k) => !RACE_PAIRS.some((p) => pairKey(p) === k && !(runs && pairsClash(p, w))));
    return Math.min(...counts) >= 3 && Math.max(...counts) - Math.min(...counts) <= WEEK_SPREAD && extra.length === 0
      ? []
      : [`${week} ${Math.min(...counts)}-${Math.max(...counts)}${extra.length ? ` and ${extra.join()}` : ''}`];
  });
  const weekDayMax = Math.max(...[...perDay].filter(([d]) => raceListAt(d * DAY_MS).deal === 'week').flatMap(([, m]) => [...m.values()]));
  check(
    `rotation: from ${new Date(RACE_PAIRS_FROM_MS).toISOString().slice(0, 10)} every free pair runs 3 times or more in each of the ${perWeek.size} weeks, the most within ${WEEK_SPREAD}, at most twice a day`,
    perWeek.size >= n - 6 && weekly3.length === 0 && weekDayMax <= 2,
    `${weekly3.slice(0, 3).join('; ')} most in a day ${weekDayMax}`,
  );
  const keys = new Set(CHALLENGE_ROTATION.map((c) => planKeyOf(c.race)));
  const stale = [...WEEKLY_PAIRS_WITHOUT_PLAN].filter((k) => !keys.has(k));
  const listed = RACE_PAIRS.filter((p) => WEEKLY_PAIRS_WITHOUT_PLAN.has(planKeyOf(p)));
  check('rotation: every pair without a plan is a week\'s pair, and none is on the list', stale.length === 0 && listed.length === 0, [...stale, ...listed.map(pairKey)].join());
  // A deal's first race (a long one) and the races either side of it are worked out the same from any deal: a day's
  // before RACE_PAIRS_FROM_MS, the switch itself, a week's after it, and a day's start inside a week
  const coldBad = [Date.UTC(2026, 11, 9), RACE_PAIRS_FROM_MS, Date.UTC(2027, 2, 1), Date.UTC(2027, 2, 4)].filter((ms) => {
    const at = all.findIndex((r) => r.startsMs === ms);
    const cold = [at - 1, at, at + 1].map((i) => scheduledRace(from + i, S, [...raceListAt(all[i].startsMs).pairs]));
    return at < 1 || JSON.stringify(cold) !== JSON.stringify(all.slice(at - 1, at + 2));
  });
  check('rotation: a deal\'s first race and the race before it are the same worked out cold (day, switch, week)', coldBad.length === 0, coldBad.map((ms) => new Date(ms).toISOString()).join());
  const longAll = all.filter((r) => r.raceMinutes !== undefined);
  const longTwice = longAll.slice(1).filter((r, i) => pairKey(r) === pairKey(longAll[i]));
  const longOnWeek = longAll.filter((r) => weeklyRaceRuns(r.startsMs) && planKeyOf(r) === planKeyOf(challengeAt(r.startsMs).race));
  check(
    `rotation: over all ${n} weeks the long race is never on a pair two hours running, nor on the week's own pair`,
    longAll.length === n * 7 * 24 && longTwice.length === 0 && longOnWeek.length === 0,
    [...longTwice, ...longOnWeek].slice(0, 3).map((r) => `${new Date(r.startsMs).toISOString().slice(0, 16)} ${pairKey(r)}`).join('; '),
  );
}

// The server works any race out alone: the same answer in any order, and a deal leans on no other (each race on a
// fresh copy of its list worked out cold, against the list in force, in the other order: before the switch, on its
// first day and later in its weeks)
{
  const at = firstIndex + 16 * 96 + 37;
  const copies = new Map<readonly RacePair[], RacePair[]>();
  const copyOf = (i: number) => {
    const list = raceListAt(raceSlot(i, S).startsMs).pairs;
    if (!copies.has(list)) copies.set(list, [...list]);
    return copies.get(list)!;
  };
  const later = [at + 96 * 10, at + 96 * 3, at + 1, at, at - 96, at - 96 * 7].map((i) => scheduledRace(i, S, copyOf(i)));
  const sooner = [at - 96 * 7, at - 96, at, at + 1, at + 96 * 3, at + 96 * 10].map((i) => scheduledRace(i, S)).reverse();
  check('server: a race is the same worked out cold, in any order', JSON.stringify(later) === JSON.stringify(sooner));
}

// The races fit their slot
{
  const slack = (S * 1000 - RACE_JOIN_CUTOFF_MS) / 1000;
  /** A slow driver's race: start and formation, then the laps at SLOW_PACE */
  const slowS = (lapS: number, laps: number) => 60 + laps * lapS * SLOW_PACE;
  const goodMin = (lapS: number) => (raceLapsFor(lapS) * lapS * DRIVER_PACE) / 60;
  const listBad = RACE_PAIRS.filter((p) => raceLapsFor(p.lapS) < 3 || goodMin(p.lapS) < 6.5 || goodMin(p.lapS) > 9.5 || slowS(p.lapS, raceLapsFor(p.lapS)) > slack - 120);
  check(
    'length: every listed pair is 3 laps or more and 6.5-9.5 min at a good pace, a slow driver done 2 min before entries close',
    RACE_TARGET_S === 480 && listBad.length === 0,
    listBad.map(pairKey).join(),
  );
  const weekBad = CHALLENGE_ROTATION.flatMap(({ race }) => {
    const lapS = challengeRaceLapS(race.trackId, race.vehicle);
    if (lapS === null) return [`${race.trackId}|${race.vehicle}: no lap estimate`];
    return slowS(lapS, raceLapsFor(lapS)) > slack - 120 || goodMin(lapS) > 9.5 ? [`${race.trackId}|${race.vehicle}`] : [];
  });
  check('length: every week\'s race at half past fits too (Le Mans in two laps)', weekBad.length === 0, weekBad.join());
  // The long race: a slow driver's last lap, then a lapped car's, inside the room's life (race.ts: its time + 20 min,
  // results read in the last ten); the lap estimate for an old build never past the wire's bound
  const longBad = LONG_RACE_PAIRS.filter((p) => (60 + 45 * 60 + 2 * p.lapS * SLOW_PACE) / 60 > 45 + 10 || longRaceLapsFor(30, p.lapS) < 10 || longRaceLapsFor(45, p.lapS) > TIMED_RACE_MAX_LAPS);
  check('length: a 45-minute long race on any pool pair ends with time to read the results, its laps 10-99', longBad.length === 0, longBad.map(pairKey).join());
}

// The list itself
{
  // (The car list is the hosted build's: NEXT_PUBLIC_HOSTED_CONTENT=1)
  const hosted = CARS.some((c) => c.physics === 'amg-gt3');
  // Few enough that a week deals each three times: a week has 336 dealt races (48 a day between the long and the weekly
  // races), and the deal's rules take some room (checked for every week of the rotation above)
  check(
    `list: ${RACE_PAIRS.length} pairs, at most 96 (a week's dealt races, three each and room to spare), each a known circuit id and car`,
    RACE_PAIRS.length >= 20 && RACE_PAIRS.length <= 96 && RACE_PAIRS.every((p) => isVehicleModelId(p.vehicle) && /^[a-z0-9_]+$/.test(p.trackId)),
  );
  // The races before the week-long deal are the races as they were dealt (from the list of 66 in day-long decks), so a
  // deploy before RACE_PAIRS_FROM_MS changes none that players already see: a frozen copy of the circuit, car and laps
  // of every race from Monday 30 Nov 2026 to it, as the build before the change worked them out (10 Dec 2026)
  {
    const fromIndex = Math.ceil(Date.UTC(2026, 10, 30) / (S * 1000));
    const toIndex = Math.ceil(Date.UTC(2026, 11, 14) / (S * 1000));
    const text = Array.from({ length: toIndex - fromIndex }, (_, i) => scheduledRace(fromIndex + i, S))
      .map((r) => [r.index, r.trackId, r.car ?? r.vehicle, r.laps, r.raceMinutes ?? ''].join(','))
      .join('\n');
    const hash = createHash('sha256').update(text).digest('hex');
    check(
      'list: the races before RACE_PAIRS_FROM_MS are the ones dealt before it (a frozen copy, 30 Nov to 14 Dec 2026)',
      RACE_PAIRS_FROM_MS >= Date.UTC(2026, 11, 14) &&
        challengeAt(RACE_PAIRS_FROM_MS).startsMs === RACE_PAIRS_FROM_MS &&
        RACE_PAIRS_BEFORE_2026_W51.length === 66 &&
        hash === '2a9d2a75226487463c6bac42d2f0ffcbf2841da99dfe14df33e51f7bc3a12761',
      `${toIndex - fromIndex} races, ${hash.slice(0, 12)}; the switch ${new Date(RACE_PAIRS_FROM_MS).toISOString()} (a Monday 00:00 UTC)`,
    );
  }
  check(
    `list: every car is on it${hosted ? '' : ' (skipped: no hosted car list)'}`,
    !hosted || CARS.every((c) => RACE_PAIRS.some((p) => p.vehicle === c.physics)),
    CARS.filter((c) => !RACE_PAIRS.some((p) => p.vehicle === c.physics)).map((c) => c.id).join(),
  );
  const perCircuit = new Map<string, number>();
  for (const p of RACE_PAIRS) perCircuit.set(p.trackId, (perCircuit.get(p.trackId) ?? 0) + 1);
  check('list: at most three pairs a circuit', [...perCircuit.values()].every((n) => n <= 3), JSON.stringify([...perCircuit].filter(([, n]) => n > 3)));
  check(
    `list: a named car is one of its vehicle's${hosted ? '' : ' (skipped: no hosted car list)'}`,
    !hosted || RACE_PAIRS.every((p) => p.car === undefined || CARS.some((c) => c.id === p.car && c.physics === p.vehicle)),
  );
  check('list: no pair twice', new Set(RACE_PAIRS.map((p) => `${p.trackId}|${p.vehicle}`)).size === RACE_PAIRS.length);
  // The long races' pool: pairs of the list (its AI checks, its lap), GT3s, the prototypes (the LMDh and the MTR), the
  // JGTC and JTCC touring cars and the single-seaters, no hill climb, kart track or drift layout; one pair a car at a
  // circuit, several cars and circuits
  const LONG_CARS = (v: string) =>
    vehicleClassOf(v as RacePair['vehicle']) === 'gt3' || vehicleClassOf(v as RacePair['vehicle']) === 'f1' || ['lc-lmdh', 'mtr-496r', 'nissan-r33-jgtc', 'nissan-r32-jtcc'].includes(v);
  const NOT_RACE_CIRCUITS = ['borgloh', 'goodwood', 'speedvegas_kart', 'okayama_drift'];
  const poolBad = LONG_RACE_PAIRS.filter(
    (p) => !RACE_PAIRS.some((l) => pairKey(l) === pairKey(p) && l.lapS === p.lapS && l.ownDriver === p.ownDriver) || !LONG_CARS(p.vehicle) || NOT_RACE_CIRCUITS.includes(p.trackId),
  );
  check(
    `long pool: ${LONG_RACE_PAIRS.length} pairs, each a list pair (same lap, same AI) of a GT3, a prototype, a touring car or a single-seater`,
    LONG_RACE_PAIRS.length >= 6 && poolBad.length === 0 && new Set(LONG_RACE_PAIRS.map(pairKey)).size === LONG_RACE_PAIRS.length,
    poolBad.map(pairKey).join(),
  );
  // A circuit opened by its link only (index.json `unlisted`) is not one players can find to practise on
  const indexed = JSON.parse(readFileSync('public/tracks/index.json', 'utf8')) as { tracks?: { id: string; unlisted?: boolean }[] } | { id: string; unlisted?: boolean }[];
  const listedIds = new Set((Array.isArray(indexed) ? indexed : (indexed.tracks ?? [])).filter((t) => !t.unlisted).map((t) => t.id));
  const unlistedPool = LONG_RACE_PAIRS.filter((p) => !listedIds.has(p.trackId));
  check('long pool: every circuit is in the circuit list (none opened by its link only)', unlistedPool.length === 0, unlistedPool.map(pairKey).join());
  check(
    'long pool: at least three cars and five circuits, no car on more than a third of it',
    new Set(LONG_RACE_PAIRS.map((p) => p.vehicle)).size >= 3 &&
      new Set(LONG_RACE_PAIRS.map((p) => venueOf(p.trackId))).size >= 5 &&
      [...new Set(LONG_RACE_PAIRS.map((p) => p.vehicle))].every((v) => LONG_RACE_PAIRS.filter((p) => p.vehicle === v).length <= Math.ceil(LONG_RACE_PAIRS.length / 3)),
  );
  const classes = new Map<string, number>();
  for (const p of RACE_PAIRS) classes.set(p.vehicle, (classes.get(p.vehicle) ?? 0) + 1);
  check('list: GT3 most, but under half (no car twice in a row)', (classes.get('amg-gt3') ?? 0) >= 5 && (classes.get('amg-gt3') ?? 0) < RACE_PAIRS.length / 2, JSON.stringify(Object.fromEntries(classes)));
  // Venues: layouts of one venue share the first word of their id, different venues never do
  const ids = [...new Set([...RACE_PAIRS.map((p) => p.trackId), ...CHALLENGE_ROTATION.map((c) => c.race.trackId)])];
  const VENUES: Record<string, string[]> = {
    rwanda: ['rwanda_official', 'rwanda_official_short'],
    okayama: ['okayama'],
    spielberg: ['spielberg', 'spielberg_south'],
    riverside: ['riverside', 'riverside_short'],
    watkins: ['watkins_glen', 'watkins_glen_short'],
    vir: ['vir', 'vir_north'],
    daytona: ['daytona', 'daytona_oval'],
  };
  check(
    'list: a venue\'s layouts count as one circuit',
    Object.entries(VENUES).every(([v, layouts]) => layouts.every((id) => venueOf(id) === v)) && ids.every((id) => ids.filter((o) => venueOf(o) === venueOf(id)).every((o) => o.startsWith(venueOf(id)))),
  );
}

// Against the circuits' files, where they are here: the car's plan check passed, the grid holds 24, the lap is the plan's;
// the weeks without a plan are the ones listed; the grid caps are what the files measure
{
  const dirs = (process.env.LC_TRACK_FILES ?? join(__dirname, '../../public/tracks')).split(':').filter((d) => d.length > 0);
  const fileOf = (id: string) => dirs.map((d) => join(d, id, 'track_data.json')).find((f) => existsSync(f));
  type Check = { ok: boolean; planLapS: number };
  type TrackFile = {
    metadata: { aiPlans?: Record<string, Check>; aiPlansByLine?: Record<string, Record<string, Check>>; sampleSpacingM: number; lengthMeters: number };
    samples: { t: [number, number, number] }[];
    spawnGrid: { s: number }[];
    pitLane?: unknown;
  };
  const files = new Map<string, TrackFile | null>();
  const load = (id: string): TrackFile | null => {
    if (!files.has(id)) {
      const file = fileOf(id);
      files.set(id, file ? (JSON.parse(readFileSync(file, 'utf8')) as TrackFile) : null);
    }
    return files.get(id)!;
  };
  /** The line each car's profile drives (its sim's `racingLine`): a road car drives the road line only where it passed */
  const PROFILE_LINE: Record<string, string> = {
    lc26: 'f1',
    lc25: 'f1',
    'f1-2007': 'f1',
    cat04: 'road',
    'bmw-m1-procar': 'road',
    'chaparral-2d': 'road',
    'chaparral-2d-67': 'road',
    'amg-gt3': 'gt3',
    'lc-lmdh': 'gt3',
    'mtr-496r': 'gt3',
    'zonda-c12r': 'gt3',
    'ligier-jsp4': 'gt3',
    'audi-r8-hit': 'gt3',
    'oreca-07': 'gt3',
    'vanwall-680': 'gt3',
    'nissan-r33-jgtc': 'gt3',
    'nissan-r32-jtcc': 'road',
    liana: 'road',
    'vw-scirocco-gtx': 'road',
    'porsche-934-rsr': 'road',
    'copa-montana': 'gt3',
    'bmw-m6-gt3': 'gt3',
    'mx5-gt4': 'gt3',
    'aston-vantage-gte': 'gt3',
    'porsche-911-rsr': 'gt3',
    'ferrari-488-gte': 'gt3',
    'nissan-gtr-gt1': 'gt3',
  };
  /** The car's plan check here, as `racingLineFor` and `planCheckFor` (track-data.ts) read it */
  const planOf = (data: TrackFile, vehicle: string): Check | undefined => {
    const m = data.metadata;
    let line = PROFILE_LINE[vehicle] ?? 'gt3';
    if (line === 'road') line = m.aiPlansByLine?.road?.[vehicle]?.ok === true ? 'road' : 'gt3';
    const own = m.aiPlansByLine?.[line]?.[vehicle];
    return own || line === 'road' || tracksOwnPlanChecks(vehicle) ? own : m.aiPlans?.[vehicle];
  };
  const headingAt = (data: TrackFile, s: number) => {
    const m = data.metadata;
    const n = data.samples.length;
    const t = data.samples[((Math.floor((((s % m.lengthMeters) + m.lengthMeters) % m.lengthMeters) / m.sampleSpacingM) % n) + n) % n].t;
    return Math.atan2(t[0], t[2]);
  };
  const turnDeg = (data: TrackFile, from: number, to: number) => (Math.abs(((headingAt(data, to) - headingAt(data, from) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) * 180) / Math.PI;

  let looked = 0;
  const bad: string[] = [];
  for (const p of RACE_PAIRS) {
    const data = load(p.trackId);
    if (!data) continue;
    looked++;
    const plan = planOf(data, p.vehicle);
    // On its own driver only where it has no passed plan (with one, the field drives the plan, at the plan's lap)
    if (p.ownDriver) {
      if (plan?.ok) bad.push(`${pairKey(p)}: has a passed plan check, listed as on its own driver`);
    } else if (!plan?.ok) bad.push(`${pairKey(p)}: no passed plan check`);
    else if (Math.abs(plan.planLapS - p.lapS) > 1) bad.push(`${pairKey(p)}: lap ${p.lapS} vs plan ${plan.planLapS.toFixed(1)}`);
    if (raceSeatsOn(p.trackId) < RACE_MIN_SEATS) bad.push(`${p.trackId}: the race seats ${raceSeatsOn(p.trackId)}`);
  }
  check(
    `track files: a plan pair's check passed and its lap is the plan's, an own-driver pair has no passed plan, every grid seats ${RACE_MIN_SEATS} (${looked} of ${RACE_PAIRS.length} pairs here)`,
    bad.length === 0,
    bad.join('; '),
  );

  // The long races' circuits have a pit lane (a real circuit, as a long race wants)
  const noPit = LONG_RACE_PAIRS.filter((p) => {
    const data = load(p.trackId);
    return data !== null && (data.pitLane === undefined || data.pitLane === null);
  });
  const poolHere = LONG_RACE_PAIRS.filter((p) => load(p.trackId) !== null).length;
  check(`track files: every long race circuit has a pit lane (${poolHere} of ${LONG_RACE_PAIRS.length} pairs here)`, noPit.length === 0, noPit.map(pairKey).join());

  // The weeks' pairs: listed as without a plan exactly where the car has no passed check on the circuit and is not on the
  // list on its own driver there
  const weekKeys = [...new Set(CHALLENGE_ROTATION.map((c) => planKeyOf(c.race)))];
  const weekBad: string[] = [];
  let weeksLooked = 0;
  for (const key of weekKeys) {
    const [trackId, vehicle] = key.split('|');
    const data = load(trackId);
    if (!data) continue;
    weeksLooked++;
    const passed = planOf(data, vehicle)?.ok === true || RACE_PAIRS.some((p) => p.ownDriver === true && planKeyOf(p) === key);
    if (passed === WEEKLY_PAIRS_WITHOUT_PLAN.has(key)) weekBad.push(`${key}: ${passed ? 'races (a passed plan, or its own driver on the list), listed as without' : 'no passed plan, not listed'}`);
  }
  check(`track files: the weeks' pairs without a passed plan check are the ones listed (${weeksLooked} of ${weekKeys.length} pairs here)`, weekBad.length === 0, weekBad.join('; '));

  // Every circuit here: the cars its grid holds before the road turns 20 degrees from the pole, at its own slots (and
  // every sample between), are what grid-slots.ts says
  const ids = [...new Set(dirs.flatMap((d) => (existsSync(d) ? readdirSync(d) : [])))].filter((id) => !id.startsWith('_') && fileOf(id) !== undefined).sort();
  const gridBad: string[] = [];
  const measured: string[] = [];
  for (const id of ids) {
    const data = load(id);
    if (!data || !Array.isArray(data.spawnGrid) || data.spawnGrid.length === 0) continue;
    const m = data.metadata;
    const pole = data.spawnGrid[0].s;
    const behind = (s: number) => (((pole - s) % m.lengthMeters) + m.lengthMeters) % m.lengthMeters;
    let turn = 0;
    let holds = 0;
    for (let i = 0; i < data.spawnGrid.length; i++) {
      const back = behind(data.spawnGrid[i].s);
      for (let x = 0; x <= back; x += m.sampleSpacingM / 2) turn = Math.max(turn, turnDeg(data, pole, pole - x));
      turn = Math.max(turn, turnDeg(data, pole, data.spawnGrid[i].s));
      if (turn < 20) holds = i + 1;
      else break;
    }
    const want = Math.min(holds, data.spawnGrid.length);
    const capped = holds < data.spawnGrid.length;
    if (capped) measured.push(`${id} ${holds}`);
    const listed = Object.hasOwn(STRAIGHT_GRID_CARS, id) ? STRAIGHT_GRID_CARS[id] : undefined;
    if (capped ? listed !== want : listed !== undefined) gridBad.push(`${id}: holds ${want} of ${data.spawnGrid.length}, listed ${listed ?? 'none'}`);
  }
  check(`track files: every grid's cap where it runs into a corner is the one listed (${ids.length} circuits here)`, gridBad.length === 0, gridBad.join('; ') || measured.join(', '));

  // Every circuit that races is on the list, except hill climbs, test circuits and layouts whose grid or lap doesn't fit.
  const LEFT_OUT = new Set(['borgloh', 'goodwood', 'speedvegas_kart', 'okayama_drift', 'dunsfold', 'vir_patriot', 'spielberg_inner', 'le_mans_82', 'test_pad', 'speed_test']);
  const offList = ids.filter((id) => !LEFT_OUT.has(id) && !RACE_PAIRS.some((p) => p.trackId === id));
  check(`track files: every circuit that races is on the list (${ids.length} circuits here)`, offList.length === 0, offList.join());
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nAll race schedule checks passed');
