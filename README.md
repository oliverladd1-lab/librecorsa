<div align="center">

<img src="docs/media/banner.png" alt="LibreCorsa: open-source 500 Hz motorsport sim" width="100%" />

<p>
  <a href="https://librecorsa.org/"><b>▶&nbsp; Play in your browser</b></a>
  &nbsp;·&nbsp;
  <a href="https://librecorsa.org/download">Download</a>
  &nbsp;·&nbsp;
  <a href="https://librecorsa.org/cars">Cars</a>
  &nbsp;·&nbsp;
  <a href="https://librecorsa.org/circuits">Circuits</a>
  &nbsp;·&nbsp;
  <a href="https://librecorsa.org/stats">Stats</a>
  &nbsp;·&nbsp;
  <a href="https://docs.librecorsa.org/">Docs</a>
  &nbsp;·&nbsp;
  <a href="https://docs.librecorsa.org/faq/">FAQ</a>
  &nbsp;·&nbsp;
  <a href="https://www.reddit.com/r/librecorsa/">r/librecorsa</a>
  &nbsp;·&nbsp;
  <a href="#features">Features</a>
  &nbsp;·&nbsp;
  <a href="#controls">Controls</a>
  &nbsp;·&nbsp;
  <a href="#development">Development</a>
  &nbsp;·&nbsp;
  <a href="CREDITS.md">Credits</a>
  &nbsp;·&nbsp;
  <a href="https://librecorsa.org/support">Support</a>
</p>

<p>
  <a href="https://github.com/librecorsa/librecorsa/actions/workflows/deploy-pages.yml"><img alt="Build and deploy" src="https://github.com/librecorsa/librecorsa/actions/workflows/deploy-pages.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="AGPL-3.0 license" src="https://img.shields.io/badge/code-AGPL--3.0-CCFF00?labelColor=08090D" /></a>
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-F5F7FA?labelColor=08090D&logo=nextdotjs&logoColor=white" />
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-WebGL2-00E5FF?labelColor=08090D&logo=threedotjs&logoColor=white" />
  <img alt="Physics at 500 Hz" src="https://img.shields.io/badge/physics-500%20Hz-FF2A3C?labelColor=08090D" />
  <a href="https://buymeacoffee.com/alpyalayg"><img alt="Buy me a coffee" src="https://img.shields.io/badge/buy%20me%20a%20coffee-alpyalayg-FFDD00?labelColor=08090D&logo=buymeacoffee&logoColor=white" /></a>
</p>

</div>

<p align="center">
  <a href="https://librecorsa.org/media/librecorsa-trailer.mp4"><img src="docs/media/trailer-poster.jpg" alt="Watch the 40-second LibreCorsa trailer" width="100%" /></a>
</p>

**LibreCorsa** is an open-source racing simulator that runs straight in your browser. It combines 500 Hz vehicle dynamics and a thermal tyre model with 2026-, 2025-, and 2007-regulation open-wheelers, GT3s, prototypes, classic racers, and road cars across 24 circuits (40 layouts) and two hill climbs. Play career mode, time trials, AI races with pit stops, ghosts, lap telemetry, replays, peer-to-peer multiplayer, and scheduled open races every 15 minutes (including a 30 to 45 minute race on the hour), in 12 languages. Drive with a keyboard, gamepad, touch screen, or force-feedback wheel, with optional triple-monitor and WebXR VR support. Nothing to install: the simulator is a static site backed by an optional Cloudflare Worker for online features.

<p align="center">
  <img src="docs/media/race-grid-rise.jpg" alt="Lined up on the grid at RISE Motordrome against five AI cars" width="100%" />
</p>

<table>
  <tr>
    <td width="33%"><img src="docs/media/title-menu.jpg" alt="Title menu" /></td>
    <td width="33%"><img src="docs/media/on-track.jpg" alt="On track at RISE Motordrome" /></td>
    <td width="33%"><img src="docs/media/loading-rise.jpg" alt="Loading RISE Motordrome" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Title menu</sub></td>
    <td align="center"><sub>RISE Motordrome</sub></td>
    <td align="center"><sub>Every circuit draws itself while it loads</sub></td>
  </tr>
</table>

> LibreCorsa is an independent fan project, unaffiliated with Formula 1, the FIA, any team, or any circuit.
>
> The only official site is [librecorsa.org](https://librecorsa.org/). librecorsa.com and other sites using the name are unaffiliated.

---

## Download apps

Play straight in any modern browser at **[librecorsa.org](https://librecorsa.org/)**, or install an app from **[librecorsa.org/download](https://librecorsa.org/download)** or **[GitHub Releases](https://github.com/librecorsa/librecorsa/releases)**. The desktop app runs the live game when online, falls back to cached files offline, and updates itself. The Android app opens the live site, so updates arrive without reinstalling. See [Desktop and Android apps](docs/DOWNLOADS.md) for installation, updates, and verification.

| Platform | Package | Notes |
| :-- | :-- | :-- |
| **Windows (x64)** | `LibreCorsa-*-win-x64.zip` | Extract anywhere writable and run `LibreCorsa.exe`. Unsigned while SignPath setup finishes (*More info → Run anyway*) |
| **macOS** | `LibreCorsa-*-mac-arm64.dmg` / `mac-x64.dmg` | Apple Silicon and Intel. Drag `LibreCorsa.app` to Applications. Signed and notarised from 0.4.0 (no Gatekeeper warning) |
| **Linux (x64)** | `LibreCorsa-*-linux-x64.tar.gz` | Extract and run `librecorsa` inside its folder to launch and register the app menu entry |
| **Android (7+)** | `LibreCorsa-*-android.apk` | Signed fullscreen TWA (no browser bar, sticky-immersive, Game Mode, launcher shortcuts; requires Chrome) |

See [minimum and recommended system requirements](docs/PERFORMANCE.md#system-requirements) for desktop, mobile, and VR hardware guidance.

---

## Features

Highlights below. See the [full feature list](docs/FEATURES.md) for details and [docs.librecorsa.org](https://docs.librecorsa.org/) for player guides.

### Physics
- **500 Hz fixed-step physics** (four 2 kHz sub-steps) on a 6-DOF rigid body, with each wheel sampling the true track surface across its contact patch.
- **Thermal tyre model**: Pacejka-style slip curves across a three-strip contact patch that heats and grips strip by strip, temperature-driven pressure changes, and progressive wear. Includes soft, medium, and hard slicks plus intermediates and full wets that aquaplane when standing water exceeds clearance capacity.
- **Hardpoint suspension and steering**: double-wishbone geometry modelling camber, Ackermann, and bump steer, with steering rack torque derived from front tyre forces around the kingpin axes.
- **Dynamic aerodynamics**: ride-height sensitivity, air density, dirty air, 2026 active aero (Z-mode / X-mode), and 2025 DRS.
- **Weather and time of day**: rain that pools, drains, and dries on the racing line first, tyre spray, windscreen rain and wipers on closed-cockpit cars, dynamic rubbering-in, seven times of day, and a physically based sky with volumetric clouds on Medium and High graphics.
- **Assists and realism**: tunable traction control, ABS, and keyboard/gamepad steering assist, plus three realism presets (Casual, Standard, Full).

### Cars
| Car | Notes |
| :-- | :-- |
| **LC26 Prototype** (default) | 2026 rules: 1.6 L V6 turbo + 350 kW MGU-K, Boost and Overtake Mode, Z/X-mode active aero |
| **LC25 Prototype** | 2025 rules: V6 turbo with MGU-K and MGU-H, rear-wing DRS, ground-effect aero |
| **F1 2007** | The 2007 grid: 11 teams, 26 driver liveries, 2.4 L V8 to 19,000 rpm, grooved tyres |
| **Mercedes-AMG GT3 Evo**, **BMW M4 GT3 Evo** | 6.2 L V8, 6-speed sequential, multi-stage ABS and TC (the BMW drives on the Mercedes' physics) |
| **MTRacing 496R** | 2025 prototype: 4.0 L V8, heave springs, 20 liveries |
| **LC-LMDH** | LMDh prototype: twin-turbo V8 with the class's spec hybrid |
| **Nissan Skyline GT-R R33 JGTC** | 1998 GT500: twin-turbo straight six, rear-wheel drive |
| **Nissan Skyline GT-R R32 JTCC** | 1993 Group A: twin-turbo straight six, four-wheel drive |
| **BMW M1 Procar** | 1979 Procar: mid-mounted 3.5 L straight six |
| **Chaparral 2D**, **Chaparral 2D 427** | 1966 and 1967 sports prototypes: big V8s on a torque converter |
| **Porsche 934 Turbo RSR** | 1976 Group 4: 3.0 L turbo flat six |
| **Suzuki Liana 1.6** | 2002 road car: front-wheel drive, ABS and TC |
| **Volkswagen Scirocco GTX 16V** | 1985 road car: 1.8 L 16-valve four, front-wheel drive |

Each car has its own cockpit, steering wheel, shift lights and multi-layer sound bank.

### Circuits
Twenty-four circuits (40 layouts) and two hill climbs. **RISE Motordrome** (default) is an original build based on the planned Bugesera circuit beside Lake Kidogo in Rwanda, with short and Grand Prix layouts. All other circuits are community conversions, [credited below](#license--credits).

<details>
<summary><b>All circuits and hill climbs</b></summary>

| Circuit | Country | Length |
| :-- | :-- | --: |
| **RISE Motordrome** (default; short / Grand Prix lap) | Rwanda | 5.34 / 5.89 km |
| Chang International Circuit | Thailand | 4.57 km |
| Okayama International Circuit (GP / Piper / Formula Drift) | Japan | 3.71 / 1.97 / 1.97 km |
| Red Bull Ring, Spielberg (GP / South / Inner skill course) | Austria | 4.31 / 2.34 / 0.93 km |
| Automotodrom Grobnik | Croatia | 4.17 km |
| Motorsport Arena Oschersleben | Germany | 3.69 km |
| Circuit de Monaco | Monaco | 3.31 km |
| Istanbul Park | Turkey | 5.32 km |
| Dunsfold Aerodrome | United Kingdom | 2.88 km |
| Barbagallo Raceway | Australia | 2.39 km |
| Virginia International Raceway (Full / North / South / Grand East / Grand West / Patriot, both ways) | United States | 5.25 / 3.66 / 2.61 / 6.46 / 6.64 / 1.57 km |
| Sachsenring (GP / short course) | Germany | 3.66 / 1.52 km |
| Norisring | Germany | 2.16 km |
| Circuit de la Sarthe, 1982 | France | 13.65 km |
| Bridgehampton Race Circuit | United States | 4.54 km |
| SpeedVegas | United States | 1.84 km |
| Riverside International Raceway (Long / Short / NASCAR course) | United States | 5.23 / 4.03 / 4.15 km |
| Watkins Glen International (Grand Prix / Short course) | United States | 5.46 / 3.93 km |
| Willow Springs International Raceway (Big Willow) | United States | 3.94 km |
| Qiddiya Speed Park | Saudi Arabia | 8.16 km |
| Las Vegas Strip Circuit | United States | 6.17 km |
| Jeddah Corniche Circuit | Saudi Arabia | 6.20 km |
| Valencia Street Circuit | Spain | 5.41 km |
| Road America (Full circuit / Motorcycle course) | United States | 6.44 / 6.49 km |
| Sebring International Raceway | United States | 5.84 km |
| Daytona International Speedway (Road course / Oval) | United States | 5.75 / 4.00 km |

| Hill climb | Country | Run | Climb |
| :-- | :-- | --: | --: |
| Goodwood (Festival of Speed) | United Kingdom | 1.89 km | 94 m |
| Borgloh (Osnabrück hill climb) | Germany | 2.02 km | 76 m |

</details>

### Racing
- **Career mode**: regional and historic ladders from Club Cup to Grand Prix, with seasons, rivals, promotions, test days, and a TV-style pre-race broadcast.
- **AI races**: up to 11 AI drivers from Rookie to Alien, qualifying, standing or rolling starts, pit stops in each circuit's pit lane, flags, Virtual Safety Car, wet-weather tyre strategy, and an optional voice spotter.
- **Time trials and leaderboards**: Weekly Trial, Middle Gear Lap Board, and per-circuit/car online leaderboards where any lap can be loaded as a ghost.
- **Multiplayer**: private peer-to-peer rooms with full race rules and collisions, plus scheduled open races every 15 minutes (30 to 45 minute endurance races on the hour, weekly combo at half past).
- **Practice tools**: live delta, lap telemetry analysis, ghosts, flashback rewind, instant replay (up to 20 minutes), and shareable setups.
- **HUD, cameras, and languages**: 15 HUD layouts with a live editor and colour-blind palettes, cockpit, chase, and trackside TV cameras, and 12 languages.
- **Optional accounts** (Discord, Google, Steam, or passkey) sync your driver names, settings, setups, and personal bests. Anonymous daily totals power the public [stats page](https://librecorsa.org/stats); see the [privacy page](https://librecorsa.org/privacy) for details.

### Hardware
- **Wheels**: works with any steering wheel recognised as a game controller. Force feedback runs natively in Chrome/Edge over WebHID on supported wheelbases, or via a local Windows bridge started automatically by the desktop app. See [Supported wheels](docs/CONTROLS.md#supported-wheels).
- **Gamepads**: Xbox and PlayStation support with rumble, plus DualSense adaptive triggers, haptics, and gyro steering over WebHID.
- **Touch**: on-screen pedals and steering, or tilt steering, plus Home Screen installation on mobile.
- **Triple screens, VR, and telemetry**: off-axis triple-monitor rendering, WebXR headsets (in progress), and 60 Hz UDP telemetry output for dashboards and motion rigs.

---

## Physics validation

Physics is validated against real telemetry data, not just tuned by feel, and every chart is reproducible directly from the simulator code ([full report](docs/physics/README.md), `npm run physics:report`).

- **GT3 vs. real telemetry**: the Mercedes-AMG GT3 runs the same manoeuvres as reference GT3 Evo MoTeC logs (sustained cornering, braking, full-throttle g by speed, gearing, and understeer gradient). Every point sits within -13 % to +17 % of the logs, enforced in CI by `npm run verify`.
- **Tyre curves**: LC26 Prototype and GT3 force vs. slip angle across four vertical loads, plus grip vs. load, temperature, and pressure.
- **Known gaps**: the LC26 Prototype corners 14 % below its reference curve at 86 km/h (front-grip limited) and 4-17 % above it from 144 km/h upward. The report documents these openly.
- **Frame-rate independence**: fixed 2 ms steps (500 Hz, four 2 kHz substeps) keep a three-second launch within 0.3 km/h and 0.2 m across 30, 60, 144, and 240 fps.

<p align="center">
  <img src="docs/physics/gt3-lateral-g.svg" alt="GT3 sustained lateral g against speed: simulator line against MoTeC reference points, inside the shaded CI tolerance" width="49%" />
  <img src="docs/physics/tyre-fy-vs-slip-gt3.svg" alt="GT3 tyre lateral force against slip angle at 2, 4, 6 and 8 kN, each peaking near 6 degrees" width="49%" />
</p>

---

## Controls

| Input | Action |
| :-- | :-- |
| `W` / `↑` · `S` / `↓` | Throttle · brake (ramped like a pedal) |
| `F` · `G` | Half throttle · half brake |
| `A` / `D` or `←` / `→` | Steer (speed-sensitive on keyboard) |
| `E` / `Q` · `N` | Upshift / downshift · neutral |
| `Space` / `Shift` / `B` | Boost (hold / latch); overrides ERS cuts any time |
| `Z` | 2026 Overtake Mode toggle (in races, once earned within `1 s`) |
| `X` | Active aero (Z-mode / X-mode) or DRS |
| `\` | Pit speed limiter |
| `U` · `Y` | Headlights toggle · flash |
| `C` | Cycle driving cameras |
| `F7` | Free camera (`WASD` fly · `Q`/`E` height · drag look · scroll speed · `R` reset) |
| `F8` | Trackside TV cameras |
| `T` | Instant replay |
| `O` · `I` / `Insert` | Multi-function display (MFD) toggle · next MFD tab |
| `H` · `J` | Toggle HUD · toggle lap board |
| `R` | Racing and braking line |
| `P` | Racing-line autopilot |
| `V` | 1:1 mouse steering |
| `M` · `K` | Mute · skip music track |
| `Backspace` | Restart: from a flying lap outside a race, or the AI race from the start |
| `L` | Restart the lap from a flying start (outside a race) |
| `Esc` | Pause menu |
| **Gamepad** (GT style) | Left stick steer · `RT` / `R2` throttle · `LT` / `L2` brake · `A` / `✕` gear up · `X` / `□` gear down · `R3` boost · `L3` headlights (tap flash / hold toggle) · D-pad MFD |

Every binding can be changed under **Controls**.

---

## Development

```bash
npm install
npm run dev              # dev server at http://localhost:3000
npm run build            # static export into ./out
```

| Script | What it does |
| :-- | :-- |
| `npm run typecheck` | `tsc --noEmit` over the whole project |
| `npm run verify` | Every `scripts/verify/verify-*.ts` suite (physics, every car, input, lap tools, race session and race server, realism, weather, AI tuning, netcode, telemetry out, WebHID FFB and DualSense) |
| `npm run verify:laps` | Slow: player-style laps for every car and assist preset at full pace |
| `npm run physics:report` | Regenerate the [physics validation page](docs/physics/README.md): tyre curves, the GT3 against MoTeC logs, frame-rate checks |
| `npm run race:headless` | A full-physics AI race without rendering, faster than real time, with a results table. `-- --track rwanda_official --car amg-gt3 --weather heavy_rain --sweep skill` |
| `npm run compress-tracks` | Meshopt-compress the circuit GLBs and check the physics meshes are unchanged |
| `npm run ffb` | Local force-feedback (Windows) and telemetry bridge, for the game in a browser (the desktop app runs its own). Without a wheel, or with `-- --telemetry-only`, it relays telemetry only |
| `npm run upload-hosted -- <paths>` | Upload hosted-only cars or circuits to R2 ([Hosted content](docs/HOSTED-CONTENT.md)) |
| `npm run fetch-dev-content` | Fetch RISE Motordrome and the LC26 from librecorsa.org into `public/`, for the verify suites and headless races |
| `npm run car-thumbs [-- <car id> ...]` | Render the car browser's picture of each car beside its files (`public/cars/<id>/thumb.webp`; upload a hosted car's with `upload-hosted`) |
| `npm run home-outlines` | Redraw the home page's circuit maps (`src/lib/home/circuit-outlines.json`) after adding a circuit or changing its line |
| `npm run mod -- check\|pack\|index` | Check a mod package as the game will, zip it for the game's importer, or list `public/mods/` for the dev server ([Making mods](docs/modding.md)) |
| `npm run launcher:build` | Build the offline launcher for macOS, Windows and Linux (`-- --bundle` adds the game beside each, [launcher/README.md](launcher/README.md)) |

The tech is **Next.js 16** (static export), **React 19**, **Three.js** (WebGL2, AgX tone mapping, PBR), the **Web Audio API**, **WebRTC**, **WebHID** and **Tailwind CSS 4**.

### What's in the repository
A fresh clone includes two first-party CC0 test circuits: the Test Pad and Speed Test Circuit. Other circuits and cars (including **RISE Motordrome** and the **LC26** and **LC25 Prototypes**) are hosted on librecorsa.org in the `librecorsa-assets` R2 bucket, served by `cloudflare/worker.js`. Vehicle physics live in the repository under `src/lib/sim/`.

`npm run dev` fetches RISE Motordrome, the LC26, and the LC25 from librecorsa.org on demand. A static export includes the two test circuits but no cars, and displays a notice when no other content is available. Run `npm run fetch-dev-content` to download the hosted assets into `public/` for verification suites and headless races (otherwise tests that require them skip). See [Architecture](docs/ARCHITECTURE.md) for details.

To add a car or circuit, see [Porting a car](docs/PORTING-CARS.md) and [Porting a circuit](docs/PORTING-TRACKS.md). To distribute content without modifying the codebase, build a [mod package](docs/modding.md) (see also [Painting liveries](docs/LIVERIES.md)); players install mods in the desktop app, while librecorsa.org does not load user mods. To publish hosted content, upload its folder with `npm run upload-hosted -- public/cars/<id>` ([Hosted content](docs/HOSTED-CONTENT.md)) and push to `main` to refresh the edge cache.

### Offline play and deployment
After the first visit, the service worker (`public/sw.js`) caches the active build and downloaded assets for offline play. Every push to `main` runs typechecking and verification suites, builds `./out`, and deploys to Cloudflare at [librecorsa.org](https://librecorsa.org/) (`.github/workflows/deploy-pages.yml`). The documentation site at [docs.librecorsa.org](https://docs.librecorsa.org/) builds from `docs/` via `docs-site/`. See [Tools and checks](docs/ARCHITECTURE.md#tools-and-checks) for all workflows.

---

## Support

LibreCorsa is free, ad-free, and built solo. Voluntary tips and monthly support at **[librecorsa.org/support](https://librecorsa.org/support)** ([Buy Me a Coffee](https://buymeacoffee.com/alpyalayg)) help keep multiplayer, leaderboards, and car/circuit hosting running for everyone.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

The Windows desktop binary (`LibreCorsa.exe`) is built by GitHub Actions from this repository (`.github/workflows/release-launcher.yml`) whenever I push a `launcher-v*` tag, then published to [Releases](https://github.com/librecorsa/librecorsa/releases). SignPath Foundation signing is in progress; until complete, `LibreCorsa.exe` is unsigned.

- **Committers and reviewers:** [KhazP](https://github.com/KhazP) (Alp Yalay). I review every external pull request before merge.
- **Approvers:** [KhazP](https://github.com/KhazP). I approve every signing request manually.

**Privacy:** the desktop app loads [librecorsa.org](https://librecorsa.org/play) and uses the site's online services, so the [privacy policy](https://librecorsa.org/privacy) applies. Otherwise, the app only checks GitHub Releases for updates and, with your permission on first conversion, downloads converter tools (uv, Node.js, Python, and packages) from their official sources.

## License & credits

- **Code**: licensed under the [GNU Affero General Public License v3.0](LICENSE) or later (AGPL-3.0-or-later). You may use, modify, and host it; if you run a modified version for others, you must share its source under the same licence. Code released before 15 November 2026 remains under its original MIT License.
- **Attribution**: distributed or hosted copies must retain the "Powered by LibreCorsa" notice in About or Credits, per [additional terms](ADDITIONAL-TERMS.md) under AGPL section 7(b).
- **Name and logos**: excluded from the code licence per [additional terms](ADDITIONAL-TERMS.md) under AGPL section 7(e). Usage rules are in the [trademark policy](TRADEMARK.md).
- **3D models and audio**: non-commercial, personal, and educational use only; each asset keeps its own licence. This repository does not ship car or circuit models or audio (including RISE Motordrome and the LC26/LC25 Prototypes), which are hosted on librecorsa.org for online play.
- **Code contributors**: thank you to [**adamikoo**](https://github.com/adamikoo) for the Grand Prix HUD layout, the live HUD layout editor and start reaction timer, frame-loop scratches and Windows ARM GPU detection, live multiplayer livery sync, the voice spotter, lap telemetry analysis, Driver Profile 2.0 career totals, and HUD radar/panel visibility toggles ([#162](https://github.com/librecorsa/librecorsa/pull/162), [#182](https://github.com/librecorsa/librecorsa/pull/182), [#192](https://github.com/librecorsa/librecorsa/pull/192), [#193](https://github.com/librecorsa/librecorsa/pull/193), [#198](https://github.com/librecorsa/librecorsa/pull/198), [#200](https://github.com/librecorsa/librecorsa/pull/200), [#201](https://github.com/librecorsa/librecorsa/pull/201), [#202](https://github.com/librecorsa/librecorsa/pull/202)), [**dardalo-si**](https://github.com/dardalo-si) for the tyre gas law fix ([#17](https://github.com/librecorsa/librecorsa/pull/17)), [**hskl18**](https://github.com/hskl18) for Controls guide screenshots ([#205](https://github.com/librecorsa/librecorsa/pull/205)), and [**Ravi Giri**](https://github.com/Ravigiri2022) for the parallel verify runner ([#130](https://github.com/librecorsa/librecorsa/pull/130)).
- **Cars**: the LC26 Prototype's body is by **[Qvist Designs](https://qvistdesigns.framer.website/)** (CC BY 4.0), with the steering wheel from **DeX**'s AM26 model ([CC BY 4.0](https://skfb.ly/pKNCK)) and 2025 Pirelli tyres by **Purple Sector**, and the LC25 Prototype's body is by **shunqi** ([CC BY 4.0](https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34)). The Mercedes-AMG GT3 Evo is by **Vecarz** ([CC BY-NC-SA 4.0](https://sketchfab.com/3d-models/mercedes-amg-gt3-wwwvecarzcom-6a3f7e3455064721b74b7f0b66427a07)), the BMW M4 GT3 Evo by **Ddiaz Design** ([CC BY-NC-SA 4.0](https://sketchfab.com/3d-models/2025-bmw-m4-gt3-evo-g82-113f83dd87064697a5ec2511d280b9d5)), and the LC-LMDH's body by **kilianhoffmann13** ([CC BY 4.0](https://sketchfab.com/models/d786aa263a804254aa92543dda11dba0)). The F1 2007 grid's models, sounds and physics are by **Cimmerian Iter**, the MTRacing 496R by **[munyuturbo](https://www.patreon.com/cw/MTRacing651)**, the two Skyline GT-Rs by **[gregsediting](https://www.patreon.com/cw/gregsediting)**, the Suzuki Liana's physics by **alekabul**, the BMW M1 Procar, Volkswagen Scirocco and Porsche 934 by **Pfalzdriver**, the Chaparral 2Ds by **NPanic**, and the GT, prototype and classic racing tyre sidewalls by **sagatron918**, all used with permission.
- **Circuits**: Chang International Circuit, Okayama International Circuit, Spielberg (Red Bull Ring), Automotodrom Grobnik, Oschersleben and Circuit de Monaco are by **Mitja Bonca**, Barbagallo and VIR by **dazzyb2k3**, Sachsenring, Norisring, Le Mans 1982, Goodwood and Borgloh by **gunnar333**, Watkins Glen, Bridgehampton and Riverside by **LilSki**, Road America by **LilSki** and **Johnr777**, SpeedVegas by **Gogol**, Willow Springs, the Las Vegas Strip Circuit and the Jeddah Corniche Circuit by **Nukedrop** (with UI and sections by **Fanapryde** and helicopters by **Mascot**), Istanbul Park by **Enver Bozkaya** (SRTR), Qiddiya Speed Park by **Maxim555** (circuit) and **Zhenix** (scenery), the Valencia Street Circuit by **gonzaluigi**, Sebring International Raceway by **MadBrain**, and Daytona International Speedway by **joaozinfilipin373**, all used with permission. Dunsfold Aerodrome is by **ACU**.
- **RISE Motordrome**: the circuit, its buildings, stands and props are the project's own and [all rights reserved](docs/licenses/rise-motordrome.md). Play it in LibreCorsa, on librecorsa.org, or in Assetto Corsa from its [OverTake release](https://www.overtake.gg/downloads/rise-motordrome-bugesera-rwanda.88890/); anything else needs my permission. Its trees are the acacia by **evolveduk** and the shrub by **Natural_Disbuster (lemedesign)**, both CC BY 4.0.
- **Rights holders**: if you made a model, texture, sound or other asset used here and want it credited, corrected or removed, open a [**rights / takedown request**](https://github.com/librecorsa/librecorsa/issues/new?template=takedown-request.yml). It will be fixed or removed from the live site, usually within 7 days.

> [!CAUTION]
> **No Official Cryptocurrency:** LibreCorsa has no official token or cryptocurrency, and is not related to any third-party actors trying to profit off of this repo. Any coin on crypto sites using the LibreCorsa name, logo, or repository link is unauthorized and unaffiliated with the developer.

Full attribution and links are in [CREDITS.md](CREDITS.md).
