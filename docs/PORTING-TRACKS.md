# Porting circuits

A local clone of LibreCorsa includes two first-party CC0 test circuits; hosted circuits such as RISE Motordrome live in R2 and are gitignored. This guide explains how to convert an Assetto Corsa track mod for a local build, and how to model and build an original circuit from scratch in Blender.

For F1 25 `.erp` track archives, see [Porting a circuit from an F1 25 mod](PORTING-F1-MODS.md). For rFactor 1 circuit mods, see [Porting a circuit from an rFactor mod](PORTING-RFACTOR.md).

Most Assetto Corsa track mods convert without custom settings: of 260 circuit folders in one player's library, nearly nine in ten converted automatically, and most of the rest were not complete circuits ([Converter coverage](converter-coverage.md)). The hand-written entries and override keys below are for hosted circuits and mods that need adjustments. If you author circuit mods, see [Making a mod that converts cleanly](#making-a-mod-that-converts-cleanly).

## Prerequisites

- **Node.js:** Run `npm install` once for the simulator, racing-line optimiser, verification suites, and meshopt compressor.
- **[uv](https://docs.astral.sh/uv/):** Runs the Python pipeline with the pinned packages in `scripts/tracks/requirements.txt` (no virtualenv required; other Pillow or OpenCV versions also work, though encoded texture bytes may differ slightly).
- **For an Assetto Corsa mod:** The extracted track directory containing `.kn5` models, `models*.ini`, `data/`, and any layout subdirectories. You do not need Assetto Corsa installed.
- **For an original circuit:** [Blender](https://www.blender.org/) (developed against Blender 5.3).

## Converting an Assetto Corsa mod

### 1. Set up the circuit

A mod converts without a hand-written entry: pass a circuit ID and the track folder, and the converter reads settings directly from the mod (`scripts/tracks/ac_mod_entry.py`), including layouts, models in `models_<layout>.ini`, metadata (`name`, location, `pitboxes`, `author`, `tags`) from `ui_track.json`, and surface definitions in `data/surfaces.ini`. It prints every value with its source and flags anything guessed (altitude, layout name, description). Pass a JSON file with `--settings` to override any of the keys below:

```bash
uv run --python 3.14 --no-project --with-requirements scripts/tracks/requirements.txt \
  python -P scripts/tracks/port_ac_track.py my_circuit --src path/to/<track folder> [--layout <name>] [--settings my_circuit.json]
```

Multi-layout mods require `--layout` (either the layout folder name or its in-game name); omit it to list available layouts. `npm run mod -- import ac-track` runs the same conversion and packages the output ([docs/importing-mods.md](importing-mods.md)).

Hosted circuits have hand-written entries in `AC_TRACKS` at the top of `scripts/tracks/port_ac_track.py`, recording per-mod fixes and hosting licences. To add one, copy the closest existing entry:

- **Single layout:** `oschersleben`
- **Multi-layout track folder:** `okayama` / `okayama_piper`, or the `vir_*` entries
- **Street circuit:** `monaco` or `norisring`
- **Hill climb (point-to-point timed run):** `borgloh` or `goodwood`

Required fields:

- `folder`: Name of the source track directory.
- `layout_dir`: Layout subfolder name (`""` for single-layout tracks).
- `models_ini` (the layout's `models_*.ini`) or `kn5_files` (explicit list of `.kn5` files when no `.ini` exists).
- `name`, `layout`, `country`, `city`, `description`.
- `baseAltitudeM`: Elevation above sea level in metres (controls air density).
- `pitboxes`: Number of pit stalls.
- `credit`: `{ title, author, url, short, license, licenseUrl }` shown in the game's credits.
- `type` (`"street"` or `"hillclimb"`) and `pointToPoint: True` where applicable.

Optional override keys handle per-mod quirks (see inline comments on existing entries for examples):

- `physicsNodeOverrides`: Override surface classification when mesh names are ambiguous.
- `hideTextures`, `hideNodes`, `hideMaterials`: Exclude unwanted visual geometry.
- `sectionSkip`, `sectionNames`: Clean up or supply corner names.
- `closeBranches`, `openWalls`: Manage barriers where multiple layouts share asphalt.
- `bakeMultilayerMasks`: Bake splat/blend masks over blank base textures (common on LilSki circuits).
- `texturePatches`: Paint over specific regions of a billboard or sign atlas.
- `extraModels`: Import visual-only props from additional `.kn5` files (never added to physics colliders).
- `driftingObjects`: Import animated `DYNAMIC_OBJECT_n` balloons or blimps from `models.ini` (rendered via `src/lib/render/drifting-objects.ts`).

### 2. Point the converter at your track files

The converter resolves the source folder in this order:

1. `--src <folder>` on the CLI (applies to one folder at a time, across all of its layouts).
2. `scripts/tracks/sources.local.json` (gitignored), mapping folder names or circuit IDs to local paths, e.g., `{ "oschersleben": "/path/to/oschersleben" }`.
3. `$LIBRECORSA_AC_TRACKS/<folder>` (for example, pointing directly at Assetto Corsa's `content/tracks` directory).

### 3. Run the converter

```bash
uv run --python 3.14 --no-project --with-requirements scripts/tracks/requirements.txt \
  python -P scripts/tracks/port_ac_track.py <id> --src path/to/<track folder>
```

`<id>` can be a single circuit, a comma-separated list, or `all`. The command writes `public/tracks/<id>/track_data.json` and `public/tracks/<id>/<id>.glb`, registers the circuit in `public/tracks/index.json` and `scripts/tracks/tracks.json`, runs the lap-time racing-line optimiser for the F1 and GT3 cars (`scripts/ai/optimize-lines.ts`, which evaluates candidate lines on full physics laps and takes roughly 10–30 minutes per line depending on lap length; Qiddiya's 8.2 km layout took 20–25 minutes), and meshopt-compresses the GLB.

- One of the optimiser's starting points is an optimal-control solve of a single-track car (`scripts/ai/mintime/solve.py`, using CasADi and IPOPT via `uv`; packages download on first run). If `uv` is not on `PATH`, it logs a note and continues with the other starting points.
- `--no-line-opt`: Skips the racing-line optimiser (reuses previously optimised lines if sample counts match, otherwise computes a minimum-curvature line).
- `--no-glb`: Regenerates `track_data.json` only (also skips line optimisation, which requires the GLB).
- `--no-compress`: Writes an uncompressed GLB.
- `--extras-only`: Grafts only `extraModels` and `driftingObjects` into an existing GLB (`scripts/tracks/graft-track-extras.mjs`) without touching other geometry or `track_data.json`.
- `--no-register`: Leaves `public/tracks/index.json` and `scripts/tracks/tracks.json` untouched and writes a standalone `circuit.json` next to the build for packaging as a mod (see [Making mods](modding.md)).
- `--physics-only`: Rebuilds only the circuit's physics meshes, into `public/tracks/<id>/<id>.physics.glb`, and leaves `track_data.json` and the model alone. It also says how far its samples lie from the shipped track data's: the physics must be built on the same samples. `node scripts/tracks/swap-track-physics.mjs <id>.physics.glb <id>.glb <id>.ktx2.<build>.glb` then puts them into the built models (`--keep-others` keeps the model's physics nodes the file doesn't have). A KTX2 conversion's hash changes with it: list the new one in `src/lib/ktx2-models.ts` when the file is renamed for upload.
- `--shipped-samples` (with `--physics-only`): Builds the physics on the shipped track data's rows (centreline, profile, widths, kerbs, run-off and walls), for a circuit where today's converter no longer finds the same centreline. In the circuit's `remeasureEdgesAt` stretches (`[(from, to), ...]`, metres along the lap) it measures the run-off, gravel and walls again and writes those rows (`rL`/`rR`, `gL`/`gR`, `wL`/`wR`) into `public/tracks/<id>/track_data.json`; write that file again with `JSON.stringify` (node) before it ships, as the game's files are. `node scripts/tracks/merge-track-physics.mjs --track-data <track_data.json> --between <from>-<to>,... <id>.glb <id>.physics.glb <out>.physics.glb` then takes the rebuilt physics in those stretches only and the model's everywhere else, for `swap-track-physics.mjs`: the rest of the lap keeps the physics it shipped with.

Files consumed from the mod directory:

- `.kn5` models (visual geometry plus physics meshes identified by surface naming)
- `ai/fast_lane.ai` (centreline and track widths; a layout without one borrows another layout's lane on the same road, or traces a path along the road, and the import log reports which)
- `ai/pit_lane.ai` (optional pit lane spline)
- `data/surfaces.ini`, `sections.ini`, `drs_zones.ini`, `cameras.ini`, and `groove.ini` (all optional)

### Making a mod that converts cleanly

These guidelines come from converting every circuit in one player's Assetto Corsa library ([Converter coverage](converter-coverage.md)). Each item addresses either a value the converter has to guess or a reason a mod fails to convert.

To preview what the converter will make of a folder in a few seconds without converting it, run:

```bash
npm run mod -- inspect <track folder>
```

This lists each layout, every value read or guessed, any omitted models, and the reason if a folder cannot be converted.

- **Ship the whole circuit.** Roughly half of failed folders were not complete circuits, but add-ons or updates for a separately installed track (containing only an AI lane, settings, cameras, or extension configs without `.kn5` models). The converter rejects these and tells the player to convert the base circuit folder instead. If you distribute an update, include a `track_link.txt` pointing to the base circuit; the error message displays it.
- **Fill in `ui_track.json` for every layout.** The fields most often missing are:
  - **`author`:** Missing in about a third of layouts, forcing the converter to guess the credit.
  - **`description`:** Two thirds of layouts repeat only the circuit name.
  - **Layout `name`:** Missing in a quarter of layouts.
  - **`city`, `country`, `pitboxes`:** Populate these as well.
- **Include `ai/fast_lane.ai` for every layout.** Without one, the converter borrows another layout's lane on the same road, or traces the road centreline (which the player must drive once to verify). A layout with no lane whose road does not form a closed loop cannot be converted.
- **Mark point-to-point runs.** For a hill climb or rally stage:
  - Tag it `hillclimb`, `a2b`, or `point-to-point` (in `tags` or `run`).
  - Include Assetto Corsa start and finish gates (`AC_AB_START_*`, `AC_AB_FINISH_*`) in the models.
  - An AI lane whose endpoints are far apart converts as a point-to-point run; a hill climb with a looped lane and no gates converts as a closed circuit.
- **Describe surfaces accurately in `data/surfaces.ini`.** Each key is classified as road, kerb, run-off, grass, gravel, wall, or pit from its name (`KERB`, `SAND`, `GRASS`, `WALL`…), `IS_PITLANE`, `IS_VALID_TRACK`, `FRICTION`, and sound. A valid surface with friction of `0.9` or higher becomes road; below that, or off-track, it becomes run-off. The import log prints the chosen type for each key.
- **Static placed models convert; animated ones do not.** Models positioned in `models_<layout>.ini` with `POSITION` or `ROTATION` are placed in the scene and included in physics where applicable. The following are skipped and listed in the import log:
  - Moving and animated objects (`DYNAMIC_OBJECT`, `extension/`), present in roughly one circuit in four. Bake essential geometry into a `.kn5`.
  - Models referenced in the `.ini` that are missing from the folder. Match filename casing too, as Linux and macOS filesystems distinguish `Pit.kn5` from `pit.kn5`.
- **Do not encrypt models.** Encrypted `.kn5` files cannot be read or converted.
- **Keep the map to circuit scale.** Free-roam regional maps are built only along their course, and a course spanning more than roughly 8 by 9 km is too large to convert as a single circuit.

## Building a circuit in Blender

`scripts/tracks/build_blender_track.py` turns a Blender-authored circuit into LibreCorsa's runtime format using the same road, kerb, barrier, and racing-line pipeline, with no Assetto Corsa files needed.

### Try the worked example

`scripts/tracks/example_circuit.py` generates a 1.86 km test circuit (with a pit lane, hairpin, esses, and banked turn) as both a `.blend` and a `.glb`:

```bash
blender -b --factory-startup -P scripts/tracks/example_circuit.py -- ~/librecorsa-example
```

```bash
uv run --python 3.14 --no-project --with-requirements scripts/tracks/requirements.txt \
  python -P scripts/tracks/build_blender_track.py example_circuit --glb ~/librecorsa-example/example_circuit.glb
```

On macOS, invoke Blender via `/Applications/Blender.app/Contents/MacOS/Blender`. Open `example_circuit.blend` to inspect the mesh naming and layout conventions.

### Modelling conventions

Model in metres using Blender's standard `Z`-up orientation (glTF export converts to LibreCorsa's `Y`-up space):

- **Drivable surfaces and walls:** Name every physical mesh starting with `Road`, `Kerb`, `Runoff`, `Gravel`, `Grass`, `Wall`, or `PitLane`, either alone or followed by `.`, `_`, `-`, a space, or a digit (e.g., `Road.001`, `Kerb_T1`, `Wall 3`). Cars drive directly on these triangles and collide with walls. Any other mesh name is treated as visual-only scenery.
- **Road mesh and UVs:** Keep the road surface smooth with enough lateral subdivisions for clean camber, and unwrap its UVs so LibreCorsa's asphalt shader renders properly. Raise kerbs roughly `1 cm` above the road edge.
- **Materials:** Use Principled BSDF materials. Unless driven by a texture map, LibreCorsa only retains metalness (clamped up to `0.6`) on material names containing metal keywords (`metal`, `steel`, `armco`, `rail`, `guard`, `post`, `pole`, etc.), and enforces minimum roughness of `0.65` (`0.8` for ground surfaces such as asphalt, grass, kerbs, and gravel).
- **`Track_Centreline`:** A closed loop tracing the middle of the road, converted to a mesh (**Object > Convert > Mesh**). Vertical height is projected onto the `Road` mesh below, so the loop may float above the surface.
- **`Track_Start`:** A **Single Arrow** Empty placed on the start/finish line, rotated flat so the arrow points in the direction of travel. Leave roughly `180 m` of clear road behind it for the starting grid.
- **`Track_PitLane` (optional):** A loose-edge mesh line running down the middle of the pit lane from pit entry to pit exit.

> `build_blender_track.py` currently supports closed circuits only; point-to-point hill climbs still require the mod converter.

### glTF export settings

In Blender, open **File > Export > glTF 2.0** with these options:

- **Format:** glTF Binary (`.glb`)
- **Data > Mesh > Loose Edges:** **On** (required so `Track_Centreline` and `Track_PitLane` export)
- **Data > Mesh > Apply Modifiers:** **On** if your track uses modifiers such as Array or Curve (off by default)
- **Data > Draco Compression** and **Meshopt Compression:** **Off** (the build script handles meshopt compression separately)

### Settings JSON

Place a `.json` file next to your `.glb` with the same stem (or pass `--settings <file>`):

```json
{
  "name": "My Circuit",
  "layout": "Grand Prix",
  "country": "Somewhere",
  "city": "Some town",
  "baseAltitudeM": 120,
  "pitboxes": 20,
  "description": "One or two sentences for the circuit menu.",
  "credit": {
    "title": "My Circuit",
    "author": "Your name",
    "url": "https://…",
    "license": "CC BY 4.0",
    "licenseUrl": "https://…"
  }
}
```

Any applicable mod-converter setting also works here, such as `minWidthM` for roads narrower than `8.5 m` or `turns_override` for custom corner names.

### Running the Blender builder

```bash
uv run --python 3.14 --no-project --with-requirements scripts/tracks/requirements.txt \
  python -P scripts/tracks/build_blender_track.py <id> --glb path/to/circuit.glb
```

This writes `public/tracks/<id>/track_data.json` and `public/tracks/<id>/<id>.glb`, updates `public/tracks/index.json`, optimises racing lines, and compresses the GLB (supporting the same `--no-line-opt`, `--no-glb`, `--no-compress`, `--no-register`, `--physics-only`, and `--shipped-samples` flags). DRS zones are placed automatically on up to the three longest straights of at least `450 m`, TV cameras are distributed around the lap, and turns are numbered sequentially.

## Common issues and fixes

These fixes came out of porting Qiddiya Speed Park, which combines sharp elevation crests, tight banked corners, and night lighting. Add these keys to your circuit settings JSON; all work in both converters except `gridBoxes`, `defaultTimeOfDay`, `nightLighting`, and `sideRoadWidths` (`build_blender_track.py` only).

- **Sharp crests come out flattened:** By default, road elevation is smoothed over `1.5` samples (~`7.5 m`, `profileSmoothSamples`) and crests are eased to a `400 m` minimum radius (`crestMinRadiusM`) to suppress laser-scan noise. On a clean modelled circuit with an intentional sharp crest, this drops the physics surface below the visual road. Lower both values (Qiddiya uses `"crestMinRadiusM": 20` and `"profileSmoothSamples": 0.6`).
- **Car bounces every 5 m through tight banked corners:** The physics collider connects sample rows spaced `5 m` apart with straight chords. On steep, tight banking those chords sag a few centimetres beneath the curve sampled by the tyres, causing rhythmic bouncing. Set `"colliderRowsPerSample": 2` (or `4` for even smoother surfaces at the cost of a few extra megabytes) to place intermediate rows on the true curve. For rapidly twisting banking, also tighten `"roadTwistM"` (Qiddiya uses `0.005`).
- **A shipped circuit's corners feel bumpy:** Rebuilding it with `colliderRowsPerSample` also brings in every other change the converter has had since. `node scripts/tracks/refine-road-rows.mjs <id>.glb <id> 5 <out>.physics.glb` cuts the built road (`Track_Surface_Road`, `Track_Collider_Road`) into 1 m rows instead: every built row stays where it was, and the new rows curve through them. Put it into every model of the circuit (the full GLB, its KTX2 conversion and venue layout files) with `swap-track-physics.mjs --keep-others` (Grobnik: 0.27 to 0.12 g rms of vertical bumps along the racing line at 150 km/h, heights within 12 mm). It also takes a point-to-point course's road and a road already built finer (Sebring's 2.5 m rows: use `3`), but not one cut finer where it twists (Qiddiya).
- **The mod's road models the asphalt's own bumps:** Set `"modRoadSurface": true` to drive the mod's own road triangles in place of the rebuilt road. The run-off, grass and kerb colliders are moved onto its edge, by up to a few centimetres. Chang's is 296k triangles: about 3 MB more to download, 30 MB more memory and up to a second more loading. Look at the mod's road first: some are rougher than the real circuit.
- **An oval's banking comes out too flat:** The road's crossfall is held to `0.27` m a metre across (about 15°), and its height across to within `4 cm` of one fitted plane, which takes the humps out of a scan. Daytona's 31° banking and the flat apron below it need `"maxCrossfall": 0.7` (35°) and `"roadResidualM": 1.5`. With `maxCrossfall` set, the search for the first sample's height also widens with the crossfall, for a start line on a banked tri-oval.
- **An invisible wall stands in front of the drawn one:** Some mods' physics walls are faces 20-80 m tall that lean in over the road (Riverside's). The converter measures a leaning face where it stands 0.15-1.5 m above the road, and cuts the ground only under its foot. It used to measure the face by its top edge, so the collider stood up to 5 m inside the drawn wall, over drawn asphalt that drove as grass. `npx tsx scripts/tracks/barrier-offsets.ts <id> 0 <lap length>` lists where a collider stands inside the drawn barrier. It counts drawn faces at least 0.35 m tall, so an armco rail drawn in lower strips reads as the fence behind it. To fix a shipped circuit without moving the rest of the lap, list the stretches in `remeasureEdgesAt`, rebuild with `--physics-only --shipped-samples`, and merge them in with `merge-track-physics.mjs`, as above. Where the band freed is the mod's road out to the wall, with no edge line, `validRunoff` drives it as track.
- **An oval's outside wall goes missing on the banking:** A barrier counts as one where its face stands within about 33° of upright, and a barrier built square to a 31° banking leans in over the road a little further than that (Daytona's: 35°). With no wall found, the barrier collider stands far out beyond it. Set `"bankedWalls": true` to judge each barrier against the banked road's own plane instead (Daytona: the outside wall found 7 m from the centre on both bankings, where it had been missing).
- **The road has a crease the profile cuts:** The road's height across comes from nine fixed points (±2.5, ±5, ±8 and ±12 m and the centre), so a crease between them, such as an oval's flat apron meeting its banking, is cut short (by up to 26 cm at Daytona). Set `"modRoadSurface": "rows"` to keep the road's rows (1 m apart with `colliderRowsPerSample`) but give them the mod's own road heights: 13 points across, up to two of them on creases (Daytona's banking has two a metre apart: apron, a 16-21° transition strip, then the 31° banking; with one point, the other crease was cut by up to 37 mm). Each row's heights are found by marching across the mod's road from its middle, its paved run-off included, so a point near the edge is found even where the rebuilt road's height there is 0.3 m off the mod's. Across the road the road collider takes the same points: its three-point chord stood up to 0.9 m over Daytona's crease, which the ground query takes for a road under a bridge, and cars crashed on the banking's entries. The run-off, grass, kerb and the road collider's edges are moved onto the road's edge (twice the road's triangles).
- **The mod's road is bumpy at speed:** A banking modelled from flat triangles turns its slope along the lap every metre or two, a buzz at 270 km/h, and a mod's road can carry dips and waves over 10-30 m that hit hard at that speed. With `"modRoadSurface": "rows"`, set `"modRoadSmooth": {"facetM": 1.5, "waveM": 12, "toleranceM": 0.02, "roundM": 3}`: how far the road moved onto the mod's is smoothed along the lap over `facetM` (a Gaussian's sigma, m), then over `waveM` held within `toleranceM` of that, then over `roundM` (default `facetM`) to round the corners the long pass takes where it meets its bounds. The rebuilt road's own curves along the lap are kept. Daytona: along the racing line, 0.20 to 0.05 g rms of vertical bumps at 150 km/h (p99 0.95 to 0.22 g); on the bankings at 270 km/h, 0.7-1.2 to 0.1-0.2 g rms across the road; the road within 4.2 cm of the mod's (median 2 mm, p95 19 mm). What is left is where the mod's own crease wanders a few centimetres under the line.
- **A ditch along the foot of a banking:** The run-off, gravel and grass carry the road's own plane on for a metre past its edge and ease onto the scan over 4 m, and the sim fits them to that plane again at load (`conformSurfaces`). Where the road ends at a crease, such as the foot of an oval's banking above its flat apron, the banking's plane runs under the apron: a ditch 0.4 m deep a metre out. Set `"scanRunoff": true` for a road that is the mod's own at its edge (`modRoadSurface`): the run-off, gravel and grass take the mod's heights from the edge out, and the track data's `metadata.mesh.scanRunoff` tells the sim to fit only the road collider. With `modRoadSmooth`, they take the smoothing's change at the edge too, fading out over 2 m (carried a metre out in full, it put the bumps taken out of the road's edge onto Daytona's apron).
- **A side road joining the course puts the road's edge in the grass:** `build_blender_track.py` takes the road's width from the road mesh across the centreline, so a side road joining the course, or another layout's road beside it, widens it (20 m before Daytona's Turn 6, where the course is 11 m), and the edge on the far side lands in the grass. Set `"sideRoadWidths": true` to leave out a side further from the centreline than 1.25 times its median over 250 m, plus a metre, as the converter already does with its own raster's widths.
- **Side roads and loops off the lap drive as grass:** The run-off, gravel and grass bands take the kind of the mod's ground under each face's middle, but over the mod's road and kerbs a face keeps its band's kind, and a face can be 5 m across. Set `"pavedOffLap": true` to give the faces the kind under them piece by piece: paved run-off over the mod's road, kerbs and paving (off the lap's road those are a side road, or a loop the layout doesn't use), grass over its grass. A face over two kinds is cut down to 1 m pieces (0.5 m at the edge of a `pavingEdges` apron) and keeps its surface. A point over a gap in the mod's ground, such as a painted line laid in one, takes the kind around it. On Daytona, within 40 m of the centre, drawn paving that read as grass went from 25.9k m² to 9.3k m², 97 % of it within 0.5 m of a border between the mod's grass and its paving and nearly all the rest within 1.5 m. The cut pieces share their points, and the model got smaller (42.4 to 40.1 MB).
- **No ground past the bands:** The bands reach 12 m behind a barrier and 23-40 m out where there is none. Inside a bend they stop short of its turning radius, so a loop inside a hairpin can be left with no ground at all (Daytona's Horseshoe had a hole 4 m across). Set `"fillGround": 35` to lay the mod's own ground within that many metres of the lap's edge wherever no physics surface is: run-off over its paving, grass over its grass. Its triangles are cut where a surface covers part of one, and lie 2 cm under the mod's height so the surface is the ground where the two overlap at their edges. Flat faces standing 0.3 m or more over other ground are the tops of walls and posts (Daytona's SAFER barrier and posts), not ground. On Daytona, ground missing within 40 m of the centre went from 8.9k m² to 66 m² under drawn paving, and from 9.8k m² to 77 m² under drawn grass.
- **Drivers run out onto a side road that merges into the course:** The lap's edge is the road's own, so running out onto a side road merging beside it counts as off the track and deletes the lap, even where drivers use it to carry speed (past Daytona's International Horseshoe, over the yellow kerb of the gore between them). Set `"pavingEdges": [{"from": 1020, "to": 1100, "side": "left"}]` (m along the lap). Over that stretch the converter measures the paving beside the edge out to its far edge along the lap's normal (the mod's road, kerbs and paved run-off, gaps up to 0.75 m carried across, at most 25 m or `maxM`). It widens the road under that as far as its centre line, moved by half the widening, can bend (no tighter than a 50 m radius, leaning at most 0.25 m a metre), and keeps the other edge where it was. The paving past the widened edge, out to its far edge, becomes `Track_Surface_Apron`: track, at road grip. The racing lines and the AI use the wider road, and the side road further off stays paved run-off (with `pavedOffLap`). A rebuild with `--no-line-opt` carries the previous lines where they lay, not by their offsets from a centre that moved; the samples after the stretch slide along the lap (1.3 m at Daytona), and a line optimised on the old ones loses a little to the move (Daytona's GT3 0.07 s), so run the optimiser again.
- **An oval's edge is a painted line, not the end of the tarmac:** On an oval the apron below the banking is the same tarmac as the banking, and the lap's inside edge is a painted line (Daytona's double yellow line): a car with all four wheels below it is off. Built from the AIW's widths, Daytona's edge sat from 0.4 m below that line to 1.5 m above it. Set `"edgeLines": [{"material": "^YELLOWLINE$", "side": "left"}]` (a regex of material names, and the lap's side): the builder gathers that material's points from the model, and the converter takes, at each sample along the lap, the line's points within 1 m along it and within `reachM` (default 2 m) of the built edge, and moves the edge to the line's far edge from the centre, so the line itself is track. A sample with no line points takes its edge from its neighbours across a gap up to 60 m long and keeps its own past that. The road's heights and banking are sampled again on the moved edges. On Daytona's oval the line was found at 780 of 800 samples, and the edge sits within 6 cm of the line's inner edge (p1-p99).
- **Kerbs and painted lines Z-fight at distance:** Decals sitting a millimetre above asphalt fight the road surface in the depth buffer. Add a `depthOffset` glTF extra to those materials (Qiddiya uses `-2`; in Blender, add a custom property on the material and export with **Include > Data > Custom Properties** enabled). Materials with `depthOffset` also track road-mesh elevation adjustments so long asphalt triangles never swallow painted lines or kerbs.
- **A shipped circuit's road and ground look soft close up:** The converter caps textures at 1024 px (`MAX_TEX`), so a mod's 1024 x 4096 asphalt ships at 256 x 1024, and a baked multilayer ground (`bakeMultilayerMasks`) is baked at 1024 px. To ship one circuit's own larger textures without a re-port, run `scripts/tracks/hires_track_textures.py <id>.glb <out>.glb --src <mod folder> --circuit <id> --max-tex 2048 --only '<regex of image names>'`. With `--circuit`, it reads the textures as the converter reads that circuit's, paints its `texturePatches` on the larger originals, and bakes its multilayer ground again at `--max-tex`. Every other byte of the model stays as it was. Split the venue and convert its KTX2 set again from the result. On Riverside, 15 images went to 2048, the road from 15 to 30 texels a metre: +2 MB a layout, about +15 MB of GPU memory as KTX2.
- **Mesh complexity is too heavy:** Simplify geometry with UV preservation enabled so textures do not smear, and exclude thin painted lines from simplification so they do not collapse into jagged wedges.
- **Unwanted real-world branding:** Real logos and photos often hide inside generically named textures. Generate a contact sheet of every texture before publishing and paint over real sponsors, people, and recognisable places.
- **Start grid misaligned with painted grid boxes:** Supply `gridBoxes` with the model-space corner coordinates of each painted box so cars spawn directly inside the paint (`scripts/tracks/painted_grid.py`).
- **Night races and glowing materials:** Set `"defaultTimeOfDay": "night"` to default sessions to night, configure `nightLighting` to place floodlight masts and tunnel lights (see options at the top of `scripts/tracks/night_lighting.py`), and add `nightEmissive` glTF extras specifying `day` and `night` emissive intensities on materials that should illuminate after dark.
- **Custom corner names:** Use `turns_override` to label turns by lap distance in metres, e.g., `[[740, "The Blade"]]`.
- **Kart track hairpins cut across the apex:** The centreline is sampled every `5 m` and splined through those samples, so a 4–5 m radius hairpin loses its apex and shortens the lap. Lower `"sampleSpacingM"` (SpeedVegas uses `1.5`) and reduce `minWidthM`, `laneMinWidthM`, and `minHalfWidthM` to match the track's actual width.
- **Kart track racing line:** F1 and GT3 cars cannot lap a kart track for the line optimiser, and the minimum-curvature fallback hugs the inside of every bend. Set `"laneLine": {"edgeM": …, "wallM": …}` to use the mod's own `fast_lane.ai` line instead, keeping the kart's centre at least `edgeM` inside the track edges and `wallM` off the barriers (SpeedVegas uses `0.95` and `1.05`). This skips the optimiser; `scripts/tracks/verify-tracks.ts` tests circuits listed in `KART_CIRCUITS` with the KA100 kart.
- **Testing a hosted circuit privately:** Set `"unlisted": true` to hide the circuit from in-game menus while keeping it accessible via `?track=<id>`.

## Listing the circuit in a local clone

- Add your circuit ID to `REPO_TRACK_IDS` in `src/lib/hosted-content.ts` (local clones only display listed IDs; setting `NEXT_PUBLIC_HOSTED_CONTENT=1` displays every hosted circuit even if its files are absent).
- Run `npm run home-outlines` to regenerate the circuit outline map for the home page.
- Per-circuit AI tuning files in `public/ai` are optional.
- Both converters register new circuits in the tracked `public/tracks/index.json` file. Do **not** commit an `index.json` entry for a local-only circuit: a listed circuit without files will fail to load.

## Verification and compression

```bash
npx tsx scripts/tracks/verify-tracks.ts <id>
npm run dev
```

`verify-tracks.ts` runs the circuit through LibreCorsa's runtime loader, checks grid placement and GLB collider nodes, and simulates test laps in both F1 cars and the GT3. Start the dev server, select the circuit, and append `?colliders=1` to overlay physics surfaces on the 3D scene.

If you built with `--no-compress`, run `npm run compress-tracks` to meshopt-compress all uncompressed circuits and verify that hidden physics colliders remain bit-exact.

## Circuit file format

Every circuit lives under `public/tracks/<id>/` as two core files:

- **`<id>.glb`:** Must contain `Track_Collider_Road` (a clean drivable physics surface extending `1.6 m` past each road edge) and `Track_Collider_Wall` (barriers). Drivable and off-track meshes carry `userData.surface` (`road`, `kerb`, `sausage`, `runoff`, `pitlane`, `gravel`, or `grass`) and optional `userData.grip`, named `Track_Surface_Road`, `Track_Surface_Kerb`, `Track_Surface_Runoff`, `Track_Surface_Gravel`, and `Track_Surface_Grass` by the converters. See the header comment in `src/lib/sim/f12026-car/TrackColliderQuery.ts` for the full collider contract.
- **`track_data.json`:** Stores metadata, DRS zones, TV cameras, turn markers, sectors, starting grid, pit lane, and dense spline samples (position, width, banking, racing lines, kerbs, run-off, and wall offsets). See `src/lib/track-json.ts` (file schema) and `src/lib/track-data.ts` as the canonical reference, and RISE Motordrome for a complete example (`npm run fetch-dev-content` downloads it to `public/tracks/rwanda_official/`).

## Licences

- Only port circuits you have the right to use. A mod's terms apply, and a game's own assets usually cannot be redistributed.
- **Unlicensed or unauthorised mods are for local use only.** If a mod has no licence, or its author has not granted permission, keep it on your own machine: do not commit, upload, host, or share it in any form.
- **Releasing a ported circuit requires permission.** Before publishing one on a fork, your own site, or elsewhere, confirm that the licence allows redistribution or obtain the author's permission, and keep a record of it.
- Keep ported content local by default. `public/tracks/` is gitignored apart from RISE Motordrome and `index.json`; never commit circuit files. To submit a circuit you have permission to share, open a pull request with its entries and a download link to the files, as described in [Get involved](GET-INVOLVED.md#bring-a-circuit-or-a-car).
- Whenever you share a ported circuit, credit its author in the format used by `CREDITS.md`: title, author, link, licence, and what you changed.
