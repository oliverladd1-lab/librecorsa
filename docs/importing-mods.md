# Importing mods from other games

LibreCorsa can convert circuits and cars from Speed Dreams and Assetto Corsa, circuits modelled in Blender, and car models from Sketchfab or other glTF sources into [mod packages](modding.md). Each import converts the source assets, builds what the game needs (racing lines, AI plans, surfaces, and car rigs), validates the output as the game loads it, and writes a ready-to-drive package.

You can run an import in two ways:

- **In the offline launcher**, with no tools to install: drop the archive or folder into the import directory and click **Convert**. See [Converting in the launcher](#converting-in-the-launcher).
- **From the command line**, in a repository clone: `npm run mod -- import <importer> <folder>`. See [From the command line](#from-the-command-line).

Whether you may share the resulting package depends on the source's licence. Read [Licences at a glance](#licences-at-a-glance) before sharing anything.

## Converting in the launcher

The offline launcher converts circuits and cars from other games into mod packages on its own, with no git clone, Python, or Node.js installation required.

1. Place the circuit or car in `Documents/LibreCorsa/import` (or `launcher/import` when running from a git clone; the folder includes a README). Both forms work:
   - **Downloaded archive**, as-is: `.zip`, `.7z`, or `.rar`, with no need to extract first.
   - **Extracted folder**, copied from the source game:
     - Assetto Corsa: `content/tracks/<name>` or `content/cars/<name>`
     - Speed Dreams: `data/tracks/<category>/<name>` or `data/cars/models/<name>`
     - Blender circuit: a folder containing the `.glb` export and its settings `.json`
     - Sketchfab car: a `.glb` file on its own or in an archive; an optional same-name `.json` can select its wheels and class

   The content does not need to sit at the top level. The launcher searches inside wrapper folders, `content/cars/` or `content/tracks/`, folders alongside readmes or templates, and nested archives (see [Archives and folders the launcher reads](#archives-and-folders-the-launcher-reads)).
2. Open the **Mods** panel in the window launched by the desktop app (other windows or browsers cannot run conversions). Under **Convert from another game**, each folder and archive appears with the items detected inside. Packs holding multiple circuits or cars list each item with its own **Convert** button plus a **Convert all** action.
3. On first use, the panel asks to download the converter toolchain: pinned versions of `uv` and Node.js (each verified against a SHA-256 built into the launcher before every run), followed by Python 3.14 and its packages via `uv`. This is a one-time ~200 MB download stored in the launcher's own directory beside its browser profile. Nothing downloads without your confirmation.
4. During conversion, the panel displays a step checklist (unpacking or copying, converter steps, and validation), a progress bar for the current step, and any warnings for workarounds such as missing textures. **Details** shows the full converter output. A car typically takes about a minute; a circuit takes several minutes per layout because AI racing lines are computed on full-physics laps. Multi-layout circuits produce one package listing every layout.
5. Completed packages go into `Documents/LibreCorsa/mods` (`public/mods` in a clone) and are validated as the game loads them. The panel lists the circuits and cars added; click **Restart now** to load them in-game.

If a conversion fails, the panel leads with a plain-language reason (such as an encrypted model or missing file) and the step where it stopped. The full output, including any Python traceback, stays under **Details** for bug reports.

Converted packages preserve the source's credit and licence, shown when conversion finishes. Nothing in the import folder is ever executed: the launcher copies or extracts files into a temporary working copy before running the converter and deletes that copy afterwards. See [launcher/README.md](../launcher/README.md) for how the launcher keeps this safe.

**Import .zip** in the **Mods** panel (**Import .zip, .7z or .rar** in the launcher) is for LibreCorsa mod packages only, not files from other games. If you select an Assetto Corsa or Speed Dreams download there by mistake (including a 7z or RAR archive renamed to `.zip`), the panel identifies it and, in the launcher, offers **Put it in the import folder** to move it to **Convert from another game**.

### Archives and folders the launcher reads

- **Formats:** `.zip` (including legacy DOS code-page filenames), `.7z`, and `.rar` (RAR 4 and 5) are read directly by the launcher without 7-Zip or WinRAR installed. Formats are detected by file signature rather than extension, so a `.7z` renamed to `.zip` still opens. Other formats (`.tar.gz`, `.cab`) and split archives (`.7z.001`, `.part1.rar`, `.r00`) are not supported; extract those manually into a folder inside `import`.
- **Content discovery:** Circuits and cars are detected up to eight directory levels deep inside archives or folders, and up to two levels deep inside nested archives (such as a download bundling a readme and the car's `.rar`). Each discovered circuit or car is listed separately. Converting an item extracts only what it needs: its own folder plus any readme and licence files encountered along the path (read to determine licensing).
- **Rejected archives:** Password-protected archives (extract them yourself first), corrupted or truncated archives, and archives containing absolute paths or `../` traversal segments are refused with a clear reason.
- **Skipped entries and limits:** Symlinks inside archives are never extracted, and filenames invalid on Windows (`CON`, `a:b`) are skipped with a warning. Archives that expand beyond 200× their compressed size or past 48 GB are aborted.
- **Folders with symlinks:** Folders containing symbolic links to external locations are refused; copy the actual files instead.
- **Non-convertible downloads:** When an archive or folder holds no full circuit or car, the panel identifies what it found where possible: a car update (`data/` or `data.acd` without a `.kn5` model: copy it into the car's folder first), standalone liveries (`skins/`: copy them into the car's folder first), an Assetto Corsa app (`apps/`), an extension add-on (`extension/`), Content Manager presets, or a bare model missing car or circuit files.

Archives are scanned in the background: large archives briefly show as scanning before listing their contents.

### What the converter prints

The converter's output serves both human readers and the launcher UI. Alongside ordinary log lines, it emits structured status lines that the launcher parses:

| Line                     | Meaning                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `==> <step>`             | A step begins (for example, `==> Converting the model`). Shown in the panel checklist.       |
| `progress: <n>% <what>`  | Progress within the current step. Shown in the panel progress bar.                           |
| `warning: <sentence>`    | A workaround applied during conversion. Listed with the result.                              |
| `done: <summary>`        | Final line on success, summarising what was written (for example, `wrote … with 2 circuits: …`). |
| `failed: <reason>`       | Final line on failure, giving the reason in plain words. Shown first in the panel.           |
| `result: <sentence>`     | A finding of `npm run mod -- test` (a car drives sanely, the AI laps a circuit cleanly). Listed in the panel's test result. |
| `problem: <sentence>`    | What fails `npm run mod -- test`. Listed in red with the result.                           |

`npm run mod` ends every command with a `done:` or `failed:` line. If a converter fails without emitting `failed:`, the panel reports its error message (such as a Python exception's final line) rather than a raw traceback.

Circuit racing lines run as separate steps, `==> Finding the AI's racing line (F1)` and `(GT3)`, for each layout. Progress updates arrive every few seconds (for example, `progress: 42% racing line (F1), searching for the quickest line, about 35 s left`), never move backwards, hold at 99% while writing, and finish with `progress: 100% racing line (F1), done in 1 min`. Four warnings can be emitted:

- **the search was cut short:** the search hit its time limit (see [Racing lines](#racing-lines)), so the AI uses the best line found by then, which may cost a little lap time;
- **the test laps were cut short:** the full-physics verification laps hit their time limit, so unchecked candidates are skipped and the AI uses the best verified line (or the circuit's existing line);
- **the line found was not saved:** reloading the saved line failed validation, so the AI keeps its existing line;
- **the line could not be worked out:** the optimiser exited with an error, so the AI keeps its existing line.

## From the command line

In a clone of the repository, with Node.js and [uv](https://docs.astral.sh/uv/) installed (car imports also need `ffmpeg` on your `PATH` to convert custom audio, otherwise falling back to a built-in car's sound; Speed Dreams `--fetch` imports require `git`):

```bash
npm run mod -- import                     # list the importers
npm run mod -- import <name> --help       # one importer's options
npm run mod -- import <name> <folder>     # convert and package
```

| Importer        | Converts                                                         |
| --------------- | ---------------------------------------------------------------- |
| `sd-track`      | a Speed Dreams circuit (its folder, or `--fetch <circuit>`)      |
| `sd-car`        | a Speed Dreams car (its folder, or `--fetch <car>`)              |
| `ac-track`      | an Assetto Corsa circuit mod (its track folder)                  |
| `ac-car`        | an Assetto Corsa car mod (its `content/cars/<car>` folder)        |
| `blender-track` | a circuit you modelled in Blender (its `.glb` and settings JSON) |
| `sketchfab-car` | a Sketchfab or other glTF car model (`.glb`, with optional settings JSON) |

Every importer also accepts:

- `--package <author.name>`, `--name`, and `--version`: override the package ID, display name, and version (defaults are derived from the source).
- `--out <folder>`: output directory. Defaults to `public/mods/`, which both the dev server and launcher serve (run `npm run dev` to load the package in-game).
- `--keep-build`: retain intermediate working files for debugging (circuit builds in `public/tracks/` or the car's temporary working folder).

### Sketchfab and glTF cars

Import a standalone binary glTF car model (`.glb`) with `npm run mod -- import sketchfab-car car.glb`. The launcher also detects GLB files in folders and supported archives. A same-name `.json` file is optional; the importer reads embedded title, author, source URL, and licence metadata, packages the converted model with a suitable base physics model and sound, and retains nearby readme/licence statements.

The importer recognizes common wheel-node names and tyre/tire material names. If automatic detection picks the wrong wheel meshes, put a settings file beside the model:

```json
{
  "format": 1,
  "name": "Example GT car",
  "class": "gt3",
  "year": 2024,
  "rootNode": "RootNode",
  "scale": 1,
  "wheelNodes": {
    "LF": "WHEEL_LF",
    "RF": "WHEEL_RF",
    "LR": "WHEEL_LR",
    "RR": "WHEEL_RR"
  },
  "tyreMaterials": ["EXT_Tyre"],
  "credit": {
    "author": "Model creator",
    "url": "https://sketchfab.com/3d-models/example",
    "license": "CC BY 4.0"
  }
}
```

`wheelNodes` values may be a node name or a list of names for each corner. `rootNode` selects the model subtree when the file has wrapper transforms; otherwise the active scene is used. `scale` applies a positive scale to the source dimensions. Set `class` to one of the game's classes (`f1`, `gt3`, `hypercar`, `proto`, `stock`, `classic`, `road`, or `fs`) and optionally `base` to a matching physics model. The importer infers `hypercar` for recognizable LMDh/LMH/hypercar names and otherwise defaults to `gt3`; `--class` and `--base` can override the settings. Use `--help` for package and ID options.

The importer carries a licence text only when the source's terms allow redistribution. Non-commercial or unclear terms, such as CC BY-NC-SA, are marked for personal use and must not be shared. Always verify the source's attribution and licence before distributing a converted package.

### Racing lines

Circuit imports compute F1 and GT3 AI racing lines by testing candidate lines on full-physics laps. By default, the importer runs the optimiser in light mode: a single sweep without the optimal-control warm start used for built-in circuits. On E-track-4, this runs in roughly a third of the full-run time while leaving the AI about two seconds per lap slower. The optimiser uses all CPU cores minus one; a light run takes about a minute per line even on the 20.8 km Nordschleife. Searches cap at 3 minutes and verification laps at 10 minutes so an import never hangs.

The game samples circuits at 1,200 points, or one point every 5 m on circuits longer than 6 km (4,160 points for the Nordschleife), preserving racing-line detail on long tracks.

- `--best-lines`: run the full optimiser used for built-in circuits (several times slower than light mode).
- `--no-line-opt`: skip optimisation. The import finishes in about a minute, and the AI follows the noticeably slower minimum-curvature line.

In the launcher, the **Mods** panel's **Racing lines for the AI** setting chooses between **Quick** (`--no-line-opt`, ~1 minute per circuit, noticeably slower AI), **Good** (light run), and **Best** (`--best-lines`). **Quick** is the default, and the launcher remembers your choice. The API accepts `{"lines": "quick" | "good" | "best"}` in the request body and defaults to `good` when omitted.

The optimiser (`scripts/ai/optimize-lines.ts`) distributes searches and test laps across worker threads (one per core minus one; `--jobs N` sets the count, with `0` running single-threaded, producing identical output). Light mode allocates 300 s per line (`--time-limit 300`): searches stop at 60% of the limit and test laps stop at twice the limit from the line's start (always reserving at least half the limit after search), emitting a warning if cut short. On hill climbs, any test car that fails to move 10 m within a minute of driving is aborted immediately. On a 20-core machine, a 21 km circuit takes about a minute per line, so only slower hardware or much longer circuits hit the limit.

Once a circuit is built, its AI drive plans are checked as the game's own circuits' are:

- The LC26, the F1 Teams car and the AMG GT3 each drive a flying lap on their plan, on the full physics (`scripts/ai/check-lines.ts`). This takes about a minute per layout.
- The checks go into the circuit's data. In the game a car drives its plan where its lap was clean (finished, no barrier hit, at most 12 frames off the road, never 3 m off its line), and its own, more careful driver elsewhere.
- The step `==> Checking the AI's laps` shows the result in plain words, for example `The AI laps it cleanly on its plan: Proto 26 1:17.2, F1 Teams 1:15.4, GT3 1:35.5.`
- Point-to-point runs aren't checked. `--no-ai-check` skips the check, and every car then drives its own way round.

Imports never modify built-in circuits or cars. To check a package as players will drive it, run `npm run mod -- test public/mods/<package>` ([Making mods](modding.md#checking-packing-and-importing-with-the-cli)). To share a package, pack it with `npm run mod -- pack public/mods/<package>` and optionally host it via [a catalogue](modding.md#sharing-packages-through-a-catalogue).

### How circuits are built

Every circuit importer builds with these settings, unless the circuit's own settings (`--settings`) set them otherwise:

- **The road's physics in rows 1 m apart** (`"colliderRowsPerSample": 5` on the builder's 5 m samples), with heights curved through the samples. Built from 5 m rows, every drivable surface was a run of flat 5 m pieces, and the fold at each row is a bump felt through every corner. The game's own circuits were rebuilt the same way: on Okayama, vertical bumps along the racing line at 150 km/h went from 0.19 to 0.10 g rms. It adds about a fifth to the circuit's model (Bridgehampton: 19.8 to 24.2 MB). Point-to-point runs keep 5 m rows; `"colliderRowsPerSample": 1` builds the old 5 m rows on any circuit.
- **An oval's banking as steep as it is.** For a circuit tagged as an oval (Assetto Corsa's tags, Speed Dreams' speedways) the builder also gets:
  - `"maxCrossfall": 0.7` (about 35°, where other roads are held to 15°);
  - `"roadResidualM": 1.5` (the flat apron below the banking);
  - `"bankedWalls": true` (the outside wall judged against the banking's plane).

  Daytona's 31° banking needed all three.

The log's `built with …` line says which were used. [Porting circuits](PORTING-TRACKS.md#common-issues-and-fixes) lists the settings for other cases, such as a mod's own road surface or paved run-off off the lap.

For how the importers work internally and how to add a new one, see [scripts/mods/README.md](../scripts/mods/README.md).

## From Speed Dreams

[Speed Dreams](https://www.speed-dreams.net/) is a free racing simulator with over 70 circuits and 90 cars, most licensed under the Free Art License. Because that licence permits sharing modified copies with attribution and under the same licence, Speed Dreams content can be packaged and redistributed.

### Circuits

```bash
npm run mod -- import sd-track --fetch brno                                 # one of Speed Dreams' own circuits, by its folder name
npm run mod -- import sd-track ~/speed-dreams/data/tracks/circuit/brno      # a circuit folder you already have
```

`--fetch` downloads the circuit using Speed Dreams' own source list, verifies it against a pinned hash in `scripts/mods/importers/sd-track.circuits.json`, and caches it in `scripts/mods/.cache/speed-dreams/`. Shared surfaces and textures come from `speed-dreams-data` at the commit pinned in `scripts/cars/speed-dreams-cars.json`, fetched once, verified, and reused.

**What you get:** a `sd.<circuit>` package in `public/mods/`. Road, kerbs, run-off, grass, gravel, pit lane, and barriers are rebuilt from the track definition so the driving surface matches Speed Dreams, while buildings, trees, and terrain come from the 3D model. The package bundles the circuit's readme, licence files, and the full text of every applicable licence.

Options: `--id`, `--country`, and `--city` (Speed Dreams files omit location metadata), `--sd-data <folder>` to point at a local Speed Dreams data directory, and the standard package options.

**Limits:** closed circuits only. Grip values map to LibreCorsa's surface types rather than Speed Dreams' own values, pit lane paths are approximate, and baked shadows on buildings are dropped. Check textures for real sponsor logos before publishing.

### Cars

```bash
npm run mod -- import sd-car --fetch ls2-cavallo-360r                       # one of the cars Speed Dreams lists
npm run mod -- import sd-car ~/speed-dreams/data/cars/models/<car>          # a car folder you already have
```

Fetched cars come from Speed Dreams' repositories at forge.a-lec.org at the revision pinned in `scripts/cars/speed-dreams-cars.json` and are cached in `scripts/mods/.cache/speed-dreams/`. Category definitions and shared assets (wheels, engine samples) come from `speed-dreams-data` at the same pinned commit. Nothing is unpacked or used before passing pin verification, and any car or circuit containing symlinks or paths escaping its folder is rejected.

The `sd.<car>` package contains:

- the 3D car model with driver, steering wheel, wheels, liveries, and preview image;
- a sound bank built from its engine sample, pitched across the rev range to match Speed Dreams;
- a physics patch built on the closest built-in car (GTs on the AMG GT3, modern open-wheelers on the 2026 F1 car, road cars on the Scirocco or Liana), converting weight, engine, gearbox, brakes, tyres, suspension, and aero (`CONVERSION.md` in the package documents every converted value and anything omitted);
- readme and licence files for the car and its liveries, plus full licence texts.

Before packaging, the importer tests the car in the simulator: a flat-out straight run, full braking, and a lap of RISE Motordrome. Cars that spin, cannot reach a sensible top speed, or fail to stop are rejected.

Options: `--base <model>` sets the base physics model, `--class` (any of the game's classes) and `--year` control menu placement, `--id` sets the internal car ID, and `--category <file>` locates the category file if it is not beside the car in `cars/categories/`. Its wheel force is fitted as an Assetto Corsa car's is (below).

### Licences

The importer reads every readme, licence, credits, and authors file in the circuit or car folder, along with header notices in its XML (and category XML for cars), and converts the asset only if they collectively permit sharing modified copies (see [What counts as shareable](#what-counts-as-shareable)). Otherwise it refuses with the reason. The official catalogue's licence applies only to `--fetch` downloads at the pinned revision when the folder has no readme or licence file of its own; local folders never inherit it.

Liveries with their own readme (`<car>-<livery>-readme.txt`, `<Car>_<Livery>_readme.txt`) must also be shareable or they are omitted. The same applies to shared wheels and engine samples from Speed Dreams data (covered by the Free Art License unless `data/sound/SoundCredits.txt` says otherwise): unshareable audio samples are replaced with built-in game sounds.

Pass `--personal` to convert non-shareable content for personal use only. Its licence is set to `"unknown"` and its credit reads **"For personal use only: the author's permission is needed to share it"**. Do not redistribute these packages. The same restriction applies if any bundled livery or sample is non-shareable.

## From Assetto Corsa

Most Assetto Corsa mods do not permit redistribution, and a converted circuit or car is a derivative copy. The importers always build a playable package for you and flag when you may not share it (see [Licences](#licences-1) below). Kunos's own cars and circuits also convert from your copy of the game, strictly for personal use.

### Circuits

```bash
npm run mod -- import ac-track <track folder> [--layout <name>] [--settings <overrides.json>]
```

Pass the circuit's folder from Assetto Corsa's `content/tracks` (containing the `.kn5` models, `ui/`, and either `data/` or layout subfolders). Conversion takes a few minutes per layout, mostly spent optimising racing lines (see [Racing lines](#racing-lines)).

No manual configuration is required. The importer extracts track metadata automatically and logs where each value came from:

- **Layouts:** Detected from folders containing an AI lane (`ai/fast_lane.ai`) or listed by Assetto Corsa (`ui/<layout>/ui_track.json` paired with a `data/` or `ai/` folder). When layout subfolders exist, the root track folder counts as a layout only if it has its own `ui/ui_track.json` (an orphaned root lane without one is ignored as a leftover from a single-layout release). All layouts convert into one package, grouped onto a single card in-game (and listed by layout in the launcher). Duplicate layouts (such as a wet or "rare" variant of the same road) are converted once, and if one layout fails it is reported while the rest still package. Use `--layout` to convert a single layout by folder name or display name.
- **Course:** Derived from the layout's AI lane. If a layout lacks a usable lane, it borrows another layout's lane along the same road, or traces a closed loop along the road geometry (with a warning to test-drive and verify it). An open-ended lane converts as a point-to-point hill climb.
- **Models:** Loads every model listed in `models_<layout>.ini` at its configured position and rotation. Repositioned or rotated models (helicopters, trackside marshals, start gantries) are placed for every instance and included as drivable physics surfaces where marked; the import lists them. Dynamic moving objects (balloons, flying planes) and animated extension objects are skipped with a notice.
- **Name, country, city, pitboxes, length, author, version, and link:** Read from `ui_track.json`. Circuits tagged as street, hill climb, or oval receive the corresponding track type.
- **Surfaces:** Surface definitions in `data/surfaces.ini` are classified by grip, track flag, audio surface, and pit-lane flag. If the AI lane crosses a non-road surface (such as wet-layout asphalt with run-off grip, rallycross dirt, or a road surface missing from `surfaces.ini`), that surface is promoted to drivable road and logged.
- **Size:** Large free-roam region maps are cropped to the course corridor. Courses spanning more than roughly 8.5 × 8.5 km cannot be converted, as building them would exceed the converter's ~12 GB memory cap (chosen to fit on a 16 GB machine).
- **Author and licence:** Read from `ui_track.json`, falling back to readme files.

Guessed values are tagged `GUESSED`: altitude (`0 m`, which sets air density), layout name for single-layout tracks, missing country or city (`"Unknown"`), and description when the mod only repeats its name. Override any field by passing a JSON file via `--settings`, using the same keys as circuit entries in `scripts/tracks/port_ac_track.py`:

```json
{ "name": "Motorsport Arena Oschersleben", "layout": "Grand Prix layout", "baseAltitudeM": 88,
  "credit": { "author": "Mitja Bonca" } }
```

The package ID is generated from the author and circuit name (override with `--package`), the circuit ID from the layout folder (`--id`), and the version from the mod. Each package stores its source folder name in `imported-from.txt`, so a second mod of the same circuit by the same author (for example `ks_barcelona` and `fn_barcelona`) receives its own folder-named package rather than overwriting the first.

### Cars

```bash
npm run mod -- import ac-car <car folder> [--class <class>] [--base <model>] [--no-physics] [--skins all|<skin,skin,…>]
```

Pass the car's folder (`content/cars/<car>`) containing `data/` or `data.acd`. Preserve the original folder name, as packed `data.acd` archives are keyed by it. When both exist, `data.acd` is read first (matching Assetto Corsa), falling back to `data/` only if `data.acd` cannot be read.

One command builds the complete package:

- **Body:** Converts the 3D model to LibreCorsa's car rig. If a preset exists in `scripts/cars/port_ac_car.py`, it is used; otherwise the importer detects tyres (via tyre shader, name, or outermost wheel ring), paint (via material name and skin overrides), and windscreen glass automatically and logs its choices. If any detection is wrong, add a preset in `scripts/cars/port_ac_car.py` (see [Porting cars](PORTING-CARS.md)).
- **Liveries:** Converts every skin, or only those listed in `--skins` (the first becomes the model's baked default paint). Each skin's `preview.jpg` serves as its thumbnail, and the first skin's preview (or the car badge) serves as the car thumbnail.
- **Sound:** Converts the FMOD bank in `sfx/` by matching sample names. Without a bank or `ffmpeg`, the car uses its base model's sound.
- **Physics:** Converts the car's data into a physics patch on a built-in base model (see [Custom physics patches](modding.md#custom-physics-patches)). The base model is selected from drivetrain, class, tags, year, mass, and power: four-wheel-drive cars always use `nissan-r32-jtcc` and front-wheel-drive cars use `liana` or `vw-scirocco-gtx`; street cars with no race-class tags (such as a McLaren F1 or 911 GT3 RS) map to road cars; remaining cars map by class (open-wheelers to `f12026-car`, prototypes to `lc-lmdh` or `mtr-496r`, modern GTs to `amg-gt3`, 1990s GTs to `nissan-r33-jgtc`, classic racers to `porsche-934-rsr` or `bmw-m1-procar`, and road cars to `liana` or `vw-scirocco-gtx`). Use `--base` to override. The importer logs any unsupported values, then runs a headless test drive (top speed, full braking, and an autopilot lap of RISE) to verify stability. If the car's brake bias causes a spin under heavy braking or mid-lap, the importer shifts bias forward (up to 75% front) to the first stable value and logs the adjustment. If it still fails, the importer tries other base models with the same driven wheels and reports which one succeeded. A car that fails on every base still imports using the first base model's unmodified physics, with a warning. When `--base` is specified explicitly, the importer keeps that base and stops if the test fails; try another `--base` or pass `--no-physics` to use the base model's physics directly.
- **Class:** The class the car joins in the menus comes from what kind of car it is: its class, tags and name in `ui_car.json`, not its base model.
  - A street car is a road car.
  - An open-wheeler is open-wheel (a Formula Student car is Formula Student).
  - A prototype is a prototype, and a Le Mans Hypercar, LMDh or GTP is a Hypercar.
  - A modern GT is a GT, and a GT from before 2000 is a classic.
  - Any other car takes its base's class.

  `--class <class>` sets the class yourself. Without `--base`, a rear-driven car's physics then start on that class's base model (see [`classId`](modding.md#cars-cars)). Online rooms judge a car by its base, so the log says when the two differ.
- **Driver aids:** The car races at Pro with the aids its data gives it, at levels set as the game's own cars' are.
  - Where `electronics.ini` has no ABS or no traction control (`PRESENT=0`, or no section), it has none at Pro, even if its base model does. A player who turns one on in another preset gets the game's driver aid for cars without their own, which stops a little longer than a factory ABS.
  - Where it has one, the Pro level is the level nearest its data's `SLIP_RATIO_LIMIT`. Each level is a share of the car's own tyre's peak slip, read from the tyres it converts. The Audi R8 Hypercar's data (ABS 15 %, TC 20 %) gives ABS 1 and TC 2, as the game's own R8 has.
  - Its TC levels are built on its own tyre's peak drive slip, with TC 1 at its switch's loosest position (`[TRACTION_CONTROL] CURVE`), so TC 3 means the same on it as on every car in the game.
  - ABS stays off at Pro on an open-wheel base, as the game races that class without it.
- **Wheel force:** The wheel's full force is fitted to the car as the game's own cars are fitted. On its autopilot lap of RISE, the lap's 98th-percentile steering force is set at 0.6 of full force (`config.chassis.ffbReferenceNm`). Without it, a heavy car with downforce clipped the wheel through fast corners and a light one barely moved it. The lap needs RISE Motordrome's circuit data. A clone with `npm run fetch-dev-content` reads its own copy; the launcher's converter carries none and fetches it from the launcher's copy of the site (kept there for offline play), else from librecorsa.org, holding it in memory only. If neither can be reached, the car keeps its base model's force and the import says why.
- **Locked physics:** Cars with locked data (Content Manager or extension data protection, or a `data.acd` keyed differently) still import with their own body, liveries, and sound. They run on the unmodified physics of the base model matched from `ui_car.json` (class, tags, power, weight), and the importer logs a warning.
- **Name and ID:** Read from `ui/ui_car.json` (name, brand, year, power). The package ID is built from the author and car name, or the folder name if another car already claims that ID (as with circuits). Override with `--package`, `--name`, and `--id`.

### Licences

- Kunos's own cars and circuits (base game and DLC `ks_` folders), and mods derived from them, convert from your local copy of Assetto Corsa (sounds included) for personal use only. Their licence is always `"unknown"` with the credit **"For personal use only: the author's permission is needed to share it"**, regardless of any file in the folder, and the import prints `"Kunos Simulazioni's own car (…): converted from your copy of Assetto Corsa, for your own use only"` (or circuit). **Keep these packages on your own machine: never share, upload, or host them.** Catalogues reject them automatically.
- Encrypted models (shipped by some paid mods) are the only assets refused outright, as they cannot be read. The importer and launcher panel report this directly.
- The importer scans every text file in the mod folder (including circuit layout folders and car skin folders) plus `ui_car.json` licence fields. If they collectively permit sharing modified copies (see [What counts as shareable](#what-counts-as-shareable)), the package carries that licence and its full text. Any clause forbidding redistribution anywhere overrides all licences.
- Otherwise, the licence is set to `"unknown"` with the credit **"For personal use only: the author's permission is needed to share it"**, and the importer prints the text that triggered this. Keep the package local: do not upload, host, or share it.
- If an author grants permission to share a circuit, add it to your settings JSON and re-import (for example, `{"credit": {"license": "Used with permission"}}` or the granted licence such as `"CC BY 4.0"`), and keep a record of the permission. Setting a non-shareable licence (such as `"All rights reserved"` or a no-derivatives licence) or adding a custom note still retains the personal-use notice.
- The mod's original readme and licence files are always included in the package.
- LibreCorsa bundles a few Assetto Corsa circuits with their authors' direct permission. That permission covers only LibreCorsa itself, not your local conversion; the importer warns you when converting one of them.

## Your own circuit from Blender

```bash
npm run mod -- import blender-track path/to/circuit.glb [--settings circuit.json]
```

Model the circuit as described in [Porting circuits](PORTING-TRACKS.md) (surface meshes named `Road`, `Kerb`, `Runoff`, `Gravel`, `Grass`, `Wall`, or `PitLane`, plus `Track_Centreline` and `Track_Start`), export as `.glb`, and place a settings JSON file beside it with name, location, and credit details. The package carries the credit and licence specified in your settings.

## Licences at a glance

| Source                    | What the import does                                                                                          | Sharing the package                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Speed Dreams              | Converts only content under a licence that allows sharing a changed copy; `--personal` converts the rest       | Yes, with the credit and licence the package carries    |
| Assetto Corsa             | Always converts (except encrypted models), marking anything without a sharing licence "for personal use only" | Only when the package names a licence that allows it; never Kunos's own content |
| Your own Blender circuit  | Converts with the licence your settings give                                                                  | Your call                                               |

### What counts as shareable

Every importer evaluates licences using the same rules. A converted package may be shared only under a licence that permits modification and redistribution for any purpose, and whose full text LibreCorsa can bundle:

- **Free Art License 1.3** (including readmes that omit the version, as Speed Dreams files do, or cite an earlier 1.x "or later");
- **CC BY** and **CC BY-SA** (versions 3.0 and 4.0) and **CC0 1.0**;
- **GNU GPL** (version 2.0 or 3.0, "only" or "or later").

Versions are never guessed: `"CC-BY"` or `"the GNU General Public License"` without a version is insufficient, as are versions whose text is not bundled (`"CC BY 2.0"`, `"Free Art License 1.1"` without `"or later"`). `"GPL"` alone in a readme is ignored because it often refers to Grand Prix Legends. MIT, LGPL, and other licences are not bundled, so content under them stays personal-use only, as does `"public domain"` without CC0 1.0.

Every licence and restriction across all files is checked, and a single conflict blocks sharing: non-commercial or no-derivatives terms (`NC`, `ND`, in any spelling), disclaimed licences (`"not under the GPL"`), uncertain entries marked with `?` or `*`, unspecified `"Creative Commons"`, and restrictive phrases such as `"all rights reserved"`, `"personal use"`, `"do not upload"`, `"without my permission"`, `"logos are property of their owners"`, `"ripped from"`, or `"restricted"`.

Shareable content is credited with its licences and includes their full texts (`LICENSE-<id>.txt`) alongside the source's own readme and licence files. Non-shareable content gets `"unknown"` as its licence, the note `"For personal use only: the author's permission is needed to share it"`, and no licence text or link.

Regardless of what the importer reports, you are responsible for what you distribute. Mod packages contain data only, so they cannot harm another player's computer, but they can contain someone else's work.
