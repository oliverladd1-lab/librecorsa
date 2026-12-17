# Porting cars

A fresh clone of LibreCorsa includes two first-party CC0 test circuits and no built-in cars; `npm run dev` also lists RISE Motordrome and the LC26 and LC25 Prototypes, fetched from librecorsa.org. This guide covers porting additional cars into a local clone from two sources:

- **Car mods from other racing sims:** Folders containing `.kn5` geometry, skins, and FMOD `.bank` audio.
- **Sketchfab-style 3D models:** Standalone `.glb` / `.gltf` downloads.

Each porting script was written around specific source cars, so treat them as templates: you will usually need to inspect the source hierarchy and add or adjust a preset.

## Prerequisites

- **Node.js:** Run `npm install` once to enable the simulator, verification scripts, and GLB compressor.
- **[uv](https://docs.astral.sh/uv/):** Runs the Python converters with isolated `--with` dependencies; no virtualenv or Blender installation is needed (the scripts read and write GLB binaries directly).
- **Audio tools (for FMOD banks):** `ffmpeg` built with `libvorbis`, plus system `libvorbis` and `libogg` libraries (used by `python-fsb5` to decode Vorbis banks). The script looks for `/opt/homebrew/bin/ffmpeg` by default; override this with `--ffmpeg <path>`.

## Expected GLB rig

`src/lib/ported-car-model.ts` expects each ported car as a single `.glb` with this hierarchy:

```text
CAR                 root node storing vehicle measurements in glTF extras
  BODY              non-rotating meshes: chassis, cockpit, glass, lights, brake callipers
  STEER             steering wheel pivot, local +Z along the steering column into the dash (optional)
  WHEEL_RF          hub pivot centred on the tyre (same pattern for WHEEL_LF, WHEEL_RR, WHEEL_LR)
    WHEEL_RF_RIM    wheel rim, hub, and brake disc
    WHEEL_RF_TYRE   tyre mesh as a single primitive (required by the tyre deformation shader)
```

Coordinate system and metadata contract:

- **Units and orientation:** Metres, `+X` to the car's left, `+Y` up, `+Z` forward, lowest tyre point resting at `y = 0`, and `X` centred across the four wheels.
- **Root `extras`:** Must include `wheelCentres` (`WHEEL_RF`, `WHEEL_LF`, `WHEEL_RR`, `WHEEL_LR`), `tyreRadius` and `tyreHalfWidth` (`RF`, `LF`, `RR`, `LR`), `wheelbaseM`, and `cameras` (`cockpit`, `tcam`, `dash`, `bumper`, `nearChase`, `farChase`, each `{ pos, pitchDeg, fov }`).
- **Root discovery:** LibreCorsa finds the root node by checking for `wheelCentres` in its extras rather than by node name. All porting scripts below produce this structure.

## Route A: Porting a car mod from another sim

### Converting the 3D body

`scripts/cars/port_ac_car.py` reads the mod's main `.kn5` model and a chosen skin. It splits geometry by node hierarchy: meshes under `WHEEL_RF`/`LF`/`RR`/`LR` become wheels, `STEER_HR` becomes the steering wheel, and everything else goes into `BODY`. The cockpit eye position is read from `DRIVEREYES` in `car.ini` (inside `data/` or `data.acd`).

```bash
uv run --python 3.14 --no-project --with numpy --with pillow \
  python -P scripts/cars/port_ac_car.py \
  path/to/<car folder> public/cars/<id>/model/<id>.glb --skin <skin folder>
```

Useful options:

- `--car <preset>`: Override the preset (defaults to matching the folder name in `PRESET_BY_FOLDER`; `auto` builds an automatic one).
- `--kn5 <file>`: Specify the `.kn5` filename (defaults to `<folder name>.kn5`).
- `--max-tex`, `--small-tex`, `--normal-tex`: Texture resolution caps in pixels (defaults: `2048`, `1024`, `512`).
- `--jpeg-quality`: Texture compression quality (default: `88`).
- `--skins-out <folder>`: Export texture overrides for every skin in the mod folder.
- `--skins-only <a,b>`: Export only the named skins.
- `--report <file.json>`: Write a JSON summary of what the porter found and built.

Cars without a preset get an automatic one, and the porter prints what it detects:

- **Model:** `<folder name>.kn5`, falling back to `LOD_0` in `lods.ini`, then the largest `.kn5` that is neither a lower LOD nor a collider.
- **Tyres (under each `WHEEL_xx`):** Meshes drawn with Assetto Corsa's tyre shader (`ksTyres`), falling back to tyre-related names (`tyre`, `tire`, `gomma`, `rubber`… on the material, then the node), then shape (the outermost ring around the hub).
- **Paint:** The paint-named body material that covers the largest area and is replaced by the most skins.
- **Windscreen:** The glass intersected by the most sight lines from `DRIVEREYES`, preferring an outer pane over an inner layer or gauge glass.
- **Discs and exclusions:** Brake discs beside the wheels (`DISC_xx` at all four corners) spin with them. Broken glass, blurred rims, low-detail cockpits, and fastened seatbelts are excluded.
- **Materials and liveries:** Derived from shader values (as with `auto=True`), including metallic paint, chrome masks from `txMaps`, carbon-weave detail roughness, and per-skin body variants. Every texture replaced by a skin becomes a livery file, and the car name comes from `ui/ui_car.json`.
- **Drivers and steering-wheel LCDs:** `scripts/cars/ac_driver.py` ports skinned Assetto Corsa driver models, team helmets, and full-lock steering animations into the car GLB. `port_ac_car.py` reads `digital_instruments.ini` to map seven-segment wheel readouts and live per-livery mirrors.

> Keep the mod's original folder name intact: `data.acd` decryption derives its key from the folder name.

Automatic detection can guess wrong. To override it, add a preset in `PRESETS` by copying the closest existing entry and configuring:

- **`materials`:** Maps source material names to glTF names and PBR properties. Unlisted materials fall back to a plain diffuse surface. Setting `auto=True` leaves `materials` empty and derives PBR parameters from the mod's shader values, requiring only `paint` to be named. Material names matter: `src/lib/render/ported-car-materials.ts` assigns paint, rubber, metal, glass, and mirror shaders by name.
- **`tyre_prefix` or `tyre_materials`:** Identifies the tyre mesh under each `WHEEL_xx` node (for example, `object__90` on the Liana). One of the two is required, or the script aborts with `"expected one tyre under each WHEEL_xx"`. With `tyre_prefix`, each tyre must use a single material.
- **`skin_files` and `bake:` entries:** Bakes skin detail maps into paint textures (`auto=True` presets pick skin textures by filename instead). `--skin` falls back to the preset's `default_skin`.
- **`windscreen` and `title`:** `windscreen` names the glass material used to frame the dash camera; `title` populates `source.title` in glTF extras.

### Converting the FMOD sound bank

`scripts/audio/port_ac_bank.py` unpacks an FMOD `.bank` into RPM-anchored Ogg Vorbis loops, one-shots, and a `manifest.json` (see `public/cars/f12026/audio/` for a reference output).

```bash
# 1. List all samples in the bank (name, sample rate, channels, duration)
uv run --python 3.14 --no-project --with numpy --with scipy --with fsb5 \
  python -P scripts/audio/port_ac_bank.py --list "/path/to/car.bank"

# 2. Inspect RPM bands and natural pitch RPM for each sample
uv run --python 3.14 --no-project --with numpy --with scipy --with fsb5 \
  python -P scripts/audio/port_ac_bank.py --inspect "/path/to/car.bank"

# 3. Export public/cars/<id>/audio/ using your entry in car_configs.json
uv run --python 3.14 --no-project --with numpy --with scipy --with fsb5 \
  python -P scripts/audio/port_ac_bank.py --car <id>
```

Add an entry for your car in `scripts/audio/car_configs.json` (copy `f12026` as a template). For a quick start, `--auto <bank> --out <folder> --limiter <rpm> --idle <rpm>` generates an entry from the bank's sample names (matching interior/exterior, on/off throttle, and an RPM or label such as `onlow`, `offmedhigh`, or `idle`, spread across the idle-to-limiter range). Check the result by ear. Each entry holds:

- `outDir`: Target directory, e.g., `public/cars/<id>/audio`.
- `intBank` (and optional `extBank` when interior/exterior banks are separate): Absolute path or path relative to `$AC_BANKS_DIR` / `~/Downloads`.
- `sourceDescription`: Attribution metadata copied into `manifest.json`.
- `engine.int` and `engine.ext`: Each defines `on` (load) and `off` (coast) arrays of `{ "rpm", "rootRpm", "sample" }`, pairing anchor RPMs with natural pitch RPMs from `--inspect` (defaults to `rpm`) and sample names from `--list`.
- `throttleCurve` and `lift`: Copy from an entry with a similar engine architecture.
- Optional channels: `turbo`, `transmission`, `skid`, `tractionControl`, `oneshots`, `shiftFallbackSample`, and `limiterFallbackSample`.

Running `--car` deletes any stale `.ogg` files in `outDir` not referenced by the generated manifest.

### Making a car mod that converts cleanly

`npm run mod -- import ac-car` runs all of the above in one step without a preset ([Importing mods](importing-mods.md#cars)). It converted 637 of 645 car folders in one player's Assetto Corsa library; of the remaining eight, six were not cars, one had no model, and one had its wheels merged into the body ([Converter coverage](converter-coverage.md)). If you author car mods, the guidelines below help them convert cleanly.

To preview what the importer will make of a folder in a few seconds without converting it, run:

```bash
npm run mod -- inspect <car folder>
```

This prints the chosen base vehicle model, any physics values that are not carried over, and how the converted car's performance compares with its listed specs.

- **Keep the data readable.** Ship either a `data/` folder or a `data.acd` packed under the car's own folder name (the decryption key comes from that name), not both. Assetto Corsa and the importer prefer `data.acd`, so edits in a `data/` folder beside it are ignored. If the data is locked (by Content Manager or extension protection, or packed under a different folder name), the car still converts, but falls back to a stand-in physics base without its own parameters.
- **Fill in `ui_car.json`.** The importer picks a base vehicle model from the car's drivetrain, class, tags, year, mass, and power:
  - Include `specs`: `bhp`, `weight`, `topspeed`, and `acceleration` (0–100 km/h). The converted car's performance is checked against these figures.
  - Tag the drivetrain (`rwd`, `fwd`, `awd`) and class (`gt3`, `prototype`, `formula`…).
  - Include `year`, `brand`, and `author` (without `author`, the converter cannot credit you).
- **Name the model plainly.** Use `<folder name>.kn5`, or declare it as `LOD_0` in `lods.ini`. A variant of another car (`parent` in `ui_car.json`) can reuse its parent's model.
- **Use standard Assetto Corsa node names.** Name the wheels `WHEEL_LF`/`RF`/`LR`/`RR` and the steering wheel `STEER_HR`, draw tyres with `ksTyres` (or name them as tyres), and set `DRIVEREYES` in `car.ini`.
- **One car per folder.** Place each livery in `skins/<name>/` with a `preview.jpg`. Folders containing only liveries or only an `sfx/` sound bank are not cars; the importer reports this and skips them.
- **Expect some physics simplifications.** LibreCorsa's vehicle model does not carry every Assetto Corsa parameter, and the import log lists everything omitted. The most common are:
  - Aero ride-height and pitch tables are sampled once at static ride height.
  - A second turbo shares the first turbo's lag, and aerodynamic fins (yaw side force) are not modelled.
  - Tyre compounds beyond the base model's slots are dropped.
  - Suspension geometry falls back to the base model when the suspension type differs (double wishbone, strut, solid axle).

  [Converter coverage](converter-coverage.md#physics-the-games-model-doesnt-carry) lists each omitted parameter with how many cars it affects, alongside the parameters the converter carries over (launch RPM, separate rear-tyre values, bump stops, progressive springs, turbo lag, fuel tank, AWD coupling, and more).

## Route B: Porting a Sketchfab-style GLB

### Open-wheel cars

`scripts/cars/port_sketchfab_f1.py` bakes node transforms, detects tyres, rims, and steering wheels by material name, and writes a compliant rig:

```bash
uv run --python 3.14 --no-project --with numpy --with scipy --with opencv-python-headless --with pillow \
  python -P scripts/cars/port_sketchfab_f1.py \
  path/to/model.glb public/cars/<id>/model/<id>.glb
```

- **Auto-detection and presets:** Matches `CAR_PRESETS` by input/output filename or `--car <preset>`. For unknown models, it classifies materials automatically: names matching `tyre`, `tread`, or `sidewall` sitting more than `0.45 m` from the centreline become tyres; `rim`, `wheel_hub`, `disc`, or `brake` become rims; `steer`, `_sw`, or `lcd` attach to the steering wheel.
- **Manual overrides:** If heuristics miss, pass `--tyre-mats`, `--rim-mats`, or `--steer-mats` with explicit material lists, constrain the steering wheel with `--steer-box XMIN XMAX YMIN YMAX ZMIN ZMAX` (in metres), or pass `--no-steer` to keep the wheel inside `BODY`. If tyre detection fails (`"Could not find any tyre primitives"`), the error prints every material name it checked.
- **Scaling and textures:** Resize via `--scale <factor>` or `--wheelbase <metres>`, and adjust textures with `--max-tex`, `--small-tex`, and `--jpeg-quality` (defaults: `2048`, `1024`, `92`).
- **Orientation prerequisite:** The script does not rotate the model. Make sure the source GLB already uses standard glTF orientation (`+Z` forward, `+Y` up) and metric scale, because detection heuristics run before `--scale` is applied.

### GT3 and closed-wheel cars

`scripts/cars/port_sketchfab_gt3.py` contains two dedicated converters (`port_ddiaz_bmw` if the GLB has a `3DWheel Front L` node, otherwise `port_vtx_amg`) rather than a generic converter:

```bash
uv run --python 3.14 --no-project --with numpy --with scipy --with opencv-python-headless --with pillow \
  python -P scripts/cars/port_sketchfab_gt3.py path/to/model.glb public/cars/<id>/model/<id>.glb
```

To port another closed-wheel Sketchfab car, add a new `port_<model>` function modelled on the closer existing converter and dispatch to it in `main()`, reusing `GlbWriter`, `make_steer_frame`, and `copy_and_downscale_materials` from the same script.

## Registering the car

Once the model (and optional audio) are in `public/cars/<id>/`:

1. **`src/lib/cars/car-registry.ts`:** Add your ID to the `CarId` union and append an entry to `ALL_CARS`:
   - Metadata: `id`, `classId` (one of `CarClassId`: `"f1"`, `"gt3"`, `"proto"`, `"stock"`, `"classic"`, `"road"`, or `"fs"`), `title`, `sub`, `badge`, `year`.
   - Physics: `quality` (`"own"`, `"shared"`, or `"era"`) and `physics` (a `VehicleModelId` from `src/types/f1.ts`, such as `"lc26"`, `"f12026-car"`, `"amg-gt3"`, or `"liana"`).
   - Assets and attribution: `modelUrl: "/cars/<id>/model/<id>.glb"`, `sound` (a `CarSoundSource`), and `credit: { title, author, url, license, licenseUrl }`.
2. **`src/lib/hosted-content.ts`:** While testing locally, add your ID to `REPO_CAR_IDS` so it appears in the car selector, and leave that edit out of pull requests (the repository lists no cars of its own). Setting `NEXT_PUBLIC_HOSTED_CONTENT=1` instead exposes all hosted cars, including ones without local files.
3. **Exhaustive maps:** Add an entry to `EXPECTED_SOUNDS` (including `maxIdleRpm`) in `scripts/verify/verify-car-sounds.ts` and a dash camera entry to `OVER_WHEEL` in `src/lib/render/onboard-views.ts`. Both use `Record<CarId, ...>`, so TypeScript will flag missing entries.

Cars with `classId: "f1"` respect the menu's open-wheel physics toggle (`physics` determines which chassis the body fits). Cars using `amg-gt3` physics inherit the AMG GT3's camera rig framed around their own steering wheel.

## Wiring up sound

Declare a `CarSoundSource` in `src/lib/sim/CarAudio.ts` and reference it in your `ALL_CARS` entry:

```ts
export const MY_CAR_SOUND: CarSoundSource = {
  id: "<id>",
  assetDir: "/cars/<id>/audio/",
  limiterRpm: 12500,
};
```

Set `limiterRpm` to the recording's rev limiter. If the physics model revs to a different limit, also set `physicsLimiterRpm` so LibreCorsa rescales pitch to hit the limiter cleanly. If you have not ported an audio bank yet, reuse `F1_2026_SOUND` (included in the repository).

## Verification and compression

```bash
npx tsc --noEmit
npx tsx scripts/verify/verify-ported-roots.ts   # verifies every listed car GLB loads as the browser expects
npm run dev
```

Open `http://localhost:3000/?car=<id>` to inspect your port in-game. For `f1`-class cars, append `&f1physics=lc26` or `&f1physics=f12026-car` to test both open-wheel physics engines.

Although `scripts/verify/verify-ported-gt3.ts` targets the hosted GT3 models by name (and skips them in a local clone), it is a useful checklist for verifying your own port: GLB file size, single-primitive tyres, symmetrical wheel centres, ground clearance, and all six camera viewpoints.

Deployed car GLBs are meshopt-compressed (LibreCorsa loads both raw and compressed files). Keep raw GLBs locally while iterating, since the porters and verification tools expect uncompressed meshes. To check compressed size, run `node scripts/cars/compress-car-glb.mjs <file.glb>` on a copy (it overwrites the input file in place).

## Licences

- Only port models and sounds you have the right to use. A model's licence and a mod's terms apply, and a game's own assets usually cannot be redistributed.
- **Unlicensed or unauthorised mods are for local use only.** If a mod has no licence, or its author has not granted permission, keep it on your own machine: do not commit, upload, host, or share it in any form.
- **Releasing a ported car requires permission.** Before publishing one on a fork, your own site, or elsewhere, confirm that the licence allows redistribution or obtain the author's permission, and keep a record of it.
- Keep ported content local by default. `public/cars/` is gitignored; never commit car models or sounds. To submit a car you have permission to share, open a pull request with its code and a download link to the files, as described in [Get involved](GET-INVOLVED.md#bring-a-circuit-or-a-car).
- Whenever you share a ported car, credit its author in the format used by `CREDITS.md`: title, author, link, licence, and what you changed.
