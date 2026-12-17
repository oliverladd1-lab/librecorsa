# How the code fits together

A map of the repository showing where each subsystem lives and how the parts connect. File header comments go deeper and take precedence if this page and the code disagree. For setup and running checks, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## In short

- **The game is a static site.** Next.js 16 exports it to `out/` (`output: "export"` in `next.config.ts`). There is no server-side rendering at runtime.
- **`/play` is the game.** `TrackGate` loads the circuit, `LibreCorsaSimulator` is the React shell (menus, settings, HUD), and `DriveSession` owns the renderer, scene, player's car, and frame loop.
- **Physics runs in a Web Worker by default** at 500 Hz in fixed 2 ms steps. The page renders with Three.js and sends inputs.
- **The online side is optional.** A Cloudflare Worker (`cloudflare/`) serves rooms, races, lap boards, accounts, and the usage counter. Without it, the game still supports peer-to-peer rooms and local lap times.
- **Hosted cars and circuits live outside git.** Two first-party CC0 test circuits are included in `public/tracks/`; other circuits (including RISE Motordrome) and cars (including the LC26 and LC25 Prototypes) are served from R2 on librecorsa.org. `npm run dev` fetches RISE Motordrome, the LC26, and the LC25 on demand, and `npm run fetch-dev-content` downloads them into `public/` for local scripts. Car physics live in code under `src/lib/sim/`.

## Where things are

| Folder | What's in it |
| :-- | :-- |
| `src/app/` | Pages (`/`, `/play`, `/stats`, `/press`, `/download`, `/privacy`, `/about`, `/account`, `/admin`) and static route handlers (`/build.json`, `/feed.xml`, `/.well-known/security.txt`, manifest, robots, sitemap) |
| `src/components/` | React components: game shell, `menu/`, `hud/`, `settings/`, `home/`, `account/`, and the UI kit in `ui/` |
| `src/lib/sim/` | Physics, cars, pit stops (`pit/`), race control, AI, laps, replays, weather, and multiplayer |
| `src/lib/sim/runtime/` | Sim worker and main-thread bridge |
| `src/lib/career/`, `src/lib/mods/` | Career mode ladders and state; data-only mod package loader, catalogue, and launcher bridge |
| `src/lib/render/`, `src/lib/display/`, `src/lib/vr/` | Lighting, sky, cameras, car models, graphics quality, triple screens, and WebXR VR |
| `src/lib/input/` | Bindings, gamepads, wheels, WebHID force feedback, and telemetry output |
| `src/lib/net/` | Wire formats, race schedule, results, and online config |
| `src/lib/audio/`, `src/lib/sim/CarAudio.ts` | Music and car sound |
| `src/i18n/` | Languages: messages, translator notes, and glossaries |
| `public/tracks/`, `public/cars/`, `public/ai/` | Circuit data, car files, and AI tuning |
| `cloudflare/` | Cloudflare Worker: `worker.js` serves the site, `api/` handles online endpoints, and `migrations/` holds D1 schemas |
| `scripts/` | `verify-*.ts` suites, circuit and car converters, reports, and the force-feedback bridge |
| `docs/`, `docs-site/` | Documentation pages and the Astro site that publishes them |
| `launcher/`, `android/` | Desktop app (Go server running the game locally, online or offline, with user mods) and Android app (opening `librecorsa.org/play`) |

## From /play to the first frame

1. **`src/app/play/page.tsx`** renders `TrackGate`. Nothing in the simulator loads before this.
2. **`src/components/TrackGate.tsx`** activates the circuit (`activateTrack` fetches its `track_data.json`) and mounts the simulator, remounting whenever the circuit changes. It also registers the service worker and checks `/build.json` for newer builds.
3. **`src/components/LibreCorsaSimulator.tsx`** is the React shell: title menu, settings, HUD, boards, and multiplayer. It creates one `DriveSession` per mounted circuit.
4. **`src/lib/drive-session.ts`** drives the per-frame loop: input, car state, cameras, replay, race control, weather visuals, audio cues, and HUD. State progresses loading → title → wizard → driving, with physics running only while driving. It uses `renderer.setAnimationLoop`, letting a VR headset drive the loop in VR.

The active circuit is stored as a module-level global (`src/lib/track-data.ts`), which is why `TrackGate` remounts the simulator on circuit changes instead of swapping it underneath a running session.

## Threads and the frame loop

- **Simulation mode** is chosen in `src/lib/sim/runtime/sim-mode.ts`. By default, the worker drives the player's car in practice and runs AI races on all devices. Online races run on the main thread, as does the full simulation if the worker cannot start or while WebHID force feedback is active (the page must emit torque within the current frame rather than waiting for a worker round-trip). Append `?sim=main` or `?sim=worker` to override.
- **The worker** (`runtime/sim-worker.ts`) ticks every 4 ms (`SIM_TICK_S`), catches up to wall-clock time, and pauses if the page goes silent for 250 ms. Its thread-free core lives in `runtime/sim-runtime.ts`, which `scripts/verify/verify-sim-runtime.ts` exercises directly.
- **Wheel input runs in frame lockstep:** each frame sends its controls with its elapsed time, and the worker advances the car immediately so laps match the main thread bit-for-bit (`scripts/verify/verify-wheel-sim-worker.ts`). Only when a frame arrives late does the worker step ahead on its own clock to keep force feedback continuous; the late frame then steps only its remaining time.
- **Bridge force feedback** is computed in the worker (`runtime/worker-ffb.ts`, sharing `input/ffb-shaper.ts` with the page) and sent over the worker's own socket. The page opens the connection first (in case the browser prompts for local-port access) and hands it off. If the worker cannot connect, the page keeps the socket and forwards the worker's torque samples.
- **Messages** use plain data structures defined in `runtime/sim-protocol.ts`. The page sends inputs, settings, and race commands; the worker returns car state (including steering-torque samples for force feedback) and AI field poses (`field-frame.ts`).
- **Main-thread shadow car:** the page maintains a mirror of the car (`runtime/sim-host.ts`, `remote-car.ts`). Setting changes propagate to the worker, and the page can reclaim simulation control at any time.
- **Extrapolation:** the page projects the latest state forward by velocity and yaw rate up to render time (`car-state.ts`), capped at 50 ms.
- **Physics step:** 2 ms with four sub-steps (2 kHz), set by `FIXED_DT` and `SUBSTEPS` in `f12026-car/VehiclePhysics.ts`. Each 4 ms worker tick runs two physics steps. Race AI cars can use a lighter two-sub-step path.
- **The frame-rate cap only skips drawing** (`render/frame-pacer.ts`): input, physics, networking, and lap timing keep running.
- **Other workers:** car LOD simplification (`render/car-lod-worker.ts`), the meshopt decoder, the KTX2 transcoder, and the service worker (`public/sw.js`).

## Physics

- **`src/lib/sim/simulator-car.ts`** defines the interface every car implements.
- **`src/lib/sim/f12026-car/VehiclePhysics.ts`** is the shared rigid-body model: a 6-DOF body on circuit collider meshes, with five ground samples per wheel, double-wishbone suspension, a thermal tyre model, aero maps, and drivetrain.
- **`f12026-car/F12026CarSim.ts`** wires that model into the game: track colliders, assists, DRS, and era overtaking rules.
- **Each car is a configuration** on that model: `f12026-car/` (LC26 Prototype), `f12025-car/` (LC25 Prototype), `f1-2007/` (F1 2007), `gt3/`, `proto/` (LMDh, MTR 496R), `classic/`, and `road/`. Each `*Sim.ts` pairs a vehicle configuration with its audio.
- **Car registry:** `src/lib/cars/car-registry.ts` pairs each car's body and audio with one of the vehicle models in `vehicle-models.ts`. Setups, telemetry, and lap boards are keyed by vehicle model.
- **Shared subsystems:** suspension kinematics, aero wake, brakes, gearbox, 2026 energy rules (`f12026-car/ers-2026.ts`), wet tyres, and realism levels (`sim-realism.ts`; automated checks test "full").
- **Ground queries:** `f12026-car/TrackColliderQuery.ts` answers raycasts against circuit collider meshes, and `sim/track-surfaces.ts` defines road, kerb, grass, and gravel properties.
- **Weather and track state:** `sim/weather.ts` (deterministic from conditions and seed, modelling water as film depth), `sim/track-environment.ts`, and `sim/track-evolution.ts` (rubber, marbles, track temperature, and car-to-car contact).

[Physics validation](physics/README.md) shows how the model is verified against real data.

## Circuits and their data

- **`public/tracks/index.json`** lists every circuit: id, layout, length, credit, kind, and data location.
- **`public/tracks/<id>/track_data.json`** holds circuit metadata, DRS zones, cameras, turns, sectors, grid, pit lane, track limits, and samples every few metres along the lap with racing lines. Its schema is defined in `src/lib/track-json.ts` (with RISE Motordrome's short layout as the reference) and read by `src/lib/track-data.ts`.
- **`src/lib/track-registry.ts`** lists and loads circuits. `src/lib/hosted-content.ts` controls which content a build exposes: everything when `NEXT_PUBLIC_HOSTED_CONTENT=1`, the two in-repo test circuits without it (no cars), plus RISE Motordrome, the LC26, and the LC25 under `npm run dev`. Every circuit's track data is fetched on open, including the default.
- **Converters** in `scripts/tracks/`: `port_ac_track.py` imports Assetto Corsa mods and `build_blender_track.py` exports circuits modelled in Blender. Both output the GLB and `track_data.json` and optimise racing lines. RISE Motordrome's Blender source lives with the hosted circuit outside the repository. See [Porting circuits](PORTING-TRACKS.md).

## Rendering

- **`src/lib/scene-builder.ts`** builds the circuit scene, showing a quick placeholder immediately and swapping in the circuit model once loaded.
- **Car models:** `src/lib/car-builder-2026.ts`, `ported-car-model.ts`, `ported-driver.ts` (skinned steering drivers and team helmets), `ac-digital-items.ts` (steering-wheel seven-segment LCDs), and livery painters in `render/`. GLBs use meshopt compression, and phones receive KTX2 textures (`render/ktx2.ts`).
- **Lighting and sky:** `render/golden-hour-environment.ts` (renderer, post-processing, graphics quality), `render/physical-sky.ts` (atmosphere and clouds on Medium and High), night lighting, rain, and headlights.
- **Graphics quality:** Low, Medium, or High. `render/adaptive-quality.ts` steps down for the active session when frames run long without altering saved settings. `render/gpu-health.ts` handles lost GPU contexts.
- **Cameras:** `render/camera-rig.ts` and adjacent camera modules.
- **HUD:** React mounted over the canvas. `src/components/F1TelemetryHud.tsx` reads from a live telemetry store without re-rendering the shell. Widgets live in `src/components/hud/`, layouts in `hud/styles/`, and the layout registry in `src/lib/settings/hud-layouts.ts`.

## Audio

- **`src/lib/sim/CarAudio.ts`** manages a single `AudioContext`, routing the engine voice (sample bank, recorded samples, or synth) through a compressor to the master gain.
- **`sim/lc26-audio.ts`** plays multi-layer banks (`manifest.json` plus ogg files in each car's `audio/` folder). `opponent-audio.ts` spatialises other cars in 3D, `contact-acoustics.ts` adds road, kerb, and stone noise, and `sim/spotter.ts` runs the optional Kokoro-82M voice spotter through a pit-wall radio filter.
- **Music:** `src/lib/audio/` selects and plays tracks across two decks that keep playing across circuit changes.

## Input, wheels and telemetry

- **`src/lib/input/bindings.ts`** manages rebindable controls. `device-input.ts` reads the Gamepad API, with separate modules for keyboard, touch, and gyro steering.
- **Force feedback:** `wheel-ffb.ts` either connects to the local bridge (`npm run ffb`, `scripts/ffb-bridge/ffb-bridge.ts`) or streams 500 Hz torque samples over WebHID. `webhid-ffb.ts` implements HID PID and classic Logitech commands, with separate files for Logitech HID++ and Thrustmaster. See [Porting wheels](PORTING-WHEELS.md).
- **Controllers:** rumble in `sim/gamepad-haptics.ts`, plus DualSense triggers, haptics, and LEDs over WebHID.
- **Telemetry output** (`input/telemetry-out.ts`): about 60 UDP JSON packets per second through the bridge, using stable field names.

## Race AI

- **`sim/ai-opponents.ts`** manages the field: race starts, traffic, contact, and standings. `sim/ai-race.ts` presents the same interface whether the field runs on the page or in the worker.
- **Driving:** `ai-mpc.ts` follows the racing line, `ai-racecraft.ts` handles spatial decisions around nearby cars (overlap, corner ownership), and `ai-learning.ts` lets each car adapt corner by corner during a session.
- **Planning:** `speed-profile.ts` and `sim/ai/` (grip limits, speed plan, and local planner).
- **Tuning** is data-driven in `public/ai/<class>.json`, with per-circuit and per-section overrides.
- **`npm run race:headless`** (`scripts/physics/race-headless.ts`) runs a full-physics race without rendering.

[Race AI](race-ai.md) explains how these layers work together.

## Races, laps and replays

- **Setup and start:** `race-setup.ts`, `race-rules.ts`, `race-start.ts` (jump starts and rolling-start speed gauge), `qualifying.ts`, `time-trial.ts`, and `pit/` (pit lane and stops).
- **Race control:** track limits, penalties (`penalty-ledger.ts`), blue and yellow flags, the Virtual Safety Car, and incidents.
- **Laps:** `lap-recorder.ts` records and validates laps and plays ghosts; `ghost-store.ts` persists them in IndexedDB; `lap-plausibility.ts` is shared with the Cloudflare Worker's lap check.
- **Replays:** `replay-buffer.ts`, a ring buffer of typed-array chunks.
- **Results** feed the HUD (`RaceResults`, `PodiumOverlay`), local history (`race-history.ts`), and one official result per race from the race server or room host (`net/official-result.ts`).

## Multiplayer

- **`src/lib/sim/multiplayer-sync.ts`** supports three transports: room codes over WebRTC (paired via the site's room server, or the public PeerJS broker without it), manual offer/answer copy-paste, or `BroadcastChannel` between local tabs.
- **Car states** broadcast at 60 Hz as binary packets (`src/lib/net/state-codec.ts`). Byte 0 is `PROTOCOL_VERSION`; hosts and the race server reject any mismatch.
- **Messages** (lobby, start, results) and their sanitisers live in `net/wire.ts`, which the Cloudflare Worker imports too.
- **Open races** follow a clock-derived schedule (`net/race-schedule.ts`) with circuit and car pairings from `net/race-rotation.ts`: an hourly timed long race (`sim/race-length.ts`) on the hour, the weekly challenge (`net/weekly-challenge.ts`) at half past, and a weekly shuffle of pairings in between (a daily one before 14 December 2026, `raceListAt`).

## The online side

- **`cloudflare/worker.js`** serves the static export first, then handles `/api/*` and large assets from the `librecorsa-assets` R2 bucket. `wrangler.jsonc` sits at the repository root.
- **`cloudflare/api/index.ts`** is the route table. Each feature (rooms, boards, races, usage, live count, accounts) has a toggle in `wrangler.jsonc`, read by the game at `/api/config`.
- **Durable Objects:** `RoomServer` (`room.ts`), `RaceServer` (`race.ts`), and `PresenceCounter` (`presence.ts`).
- **D1:** lap boards and results (`cloudflare/migrations/`) and accounts (`cloudflare/migrations-accounts/`).
- **Accounts:** server in `cloudflare/api/accounts/`, shared types in `src/lib/account/api-types.ts`, client in `src/lib/account/`, and screens in `src/components/account/`.
- **Usage counter:** `api/usage.ts`, with the client in `src/lib/net/usage.ts`. See the [privacy page](https://librecorsa.org/privacy) for what it records.

[cloudflare/README.md](../cloudflare/README.md) covers local setup and self-hosting.

## Menus, settings and languages

- **Menus** live in `src/components/menu/`: title menu, first-run wizard, circuit and car browsers, Engineer's Garage, race setup, and loading screen. `useMenuNav` and `useFocusNav` provide full controller navigation.
- **Settings:** `src/components/settings/SettingsScreen.tsx` and its panes. `src/lib/settings/player-settings.ts` validates saved settings field by field. `src/components/settings/storage.ts` lists every storage key, and `src/lib/account/save-model.ts` specifies which keys follow an account.
- **UI kit:** `src/components/ui/`, following `docs/DESIGN.md` and checked by `scripts/site/check-ui.mjs`.
- **Languages:** `src/i18n/runtime.ts` boots in English and switches after load. Messages live in `src/i18n/messages/<language>/<area>.json`. Code outside React reads text via `src/lib/text.ts`, which stays React-free so workers can import it. See [Translating](TRANSLATING.md).
- **Service worker** (`public/sw.js`) caches downloaded circuits, cars, and audio across deploys and revalidates each against the server by ETag.

## Tools and checks

- **`npm run verify`** (`scripts/verify/run-verify.mjs`) runs all `scripts/verify/verify-*.ts` suites in parallel, longest first. Suites skip checks needing hosted cars or circuits; most drive on RISE Motordrome, fetched via `npm run fetch-dev-content` (run automatically in CI). `npm run verify:laps` runs the slower full-pace lap check.
- **`npm run physics:report`** regenerates the physics validation page; `npm run race:headless` runs headless AI races.
- **Assets:** `npm run compress-tracks` compresses circuits while checking that physics meshes stay bit-exact. `npm run upload-hosted` uploads hosted files to R2.
- **CI:** `checks.yml` runs the typecheck, verification suites, and build on every pull request. `deploy-pages.yml` re-runs them on `main`, then builds with hosted content and deploys. `deploy-docs.yml` publishes these pages. `release-launcher.yml` builds the desktop app from a `launcher-v*` tag, and `release-android.yml` builds the Android app from an `android-v*` tag.
- **Hosting:** the site and online services run on Cloudflare (on startup credits until March 2027). Because Cloudflare's asset store caps files at 25 MiB, CI moves larger files into the `librecorsa-assets` R2 bucket alongside hosted cars and circuits, and the Worker serves both under the same URL. The old GitHub Pages address (`khazp.github.io/librecorsa/`) serves a redirect that keeps old links working and migrates returning players' saved settings, setups, and ghost laps (`cloudflare/old-site-redirect.html`, `cloudflare/worker.js`).

## Rules that keep players' data and races working

1. **Never rename persisted identifiers.** The `bugesera.*` storage keys and the `bugesera-laps` database hold players' settings and ghosts. The same applies to HUD layout ids, the first car id of each vehicle model, and entries in `circuit-board-resets.ts`. Change lap-board tables with a new migration in `cloudflare/migrations/`, never by editing an applied one.
2. **Register new storage keys in two places:** `STORAGE_KEYS` in `src/components/settings/storage.ts` and `KEY_CLASSES` in `src/lib/account/save-model.ts`.
3. **Bump `PHYSICS_VERSION`** (`src/lib/sim/lap-types.ts`) whenever a physics change makes old lap times incomparable, adding an entry in `PHYSICS_VERSIONS`. New laps go to fresh boards while old boards remain readable. Single-circuit changes go in `circuit-board-resets.ts` instead.
4. **Bump `PROTOCOL_VERSION`** (`src/lib/net/state-codec.ts`) on any wire-format change.
5. **Keep shared modules free of DOM and Three.js imports**, as the Cloudflare Worker or sim worker imports them. This includes `net/wire.ts`, `net/state-codec.ts`, `penalty-ledger.ts`, `official-result.ts`, `race-schedule.ts`, `weekly-challenge.ts`, `vehicle-class.ts`, `track-kinds.ts`, `text.ts`, and `runtime/sim-runtime.ts`.
6. **Maintain both simulation paths.** Every new member on `SimulatorCar` must be classified in `MEMBERS` in `runtime/remote-car.ts`, or it will not compile. Settings or calls that must mirror to the worker belong in `CAR_SETTABLE` or `CAR_CALLABLE` in `runtime/sim-protocol.ts`.
7. **Upload hosted files before deploying code that names them.** A deploy pointing at a file missing from R2 breaks that circuit or car for players.
8. **Update the privacy page in the same commit** whenever a change alters what the game stores or sends.
9. **Keep `npm run verify` passing on physics changes.** If a change intentionally moves a metric, update the check and explain why in the pull request.
