# Painting liveries

You can paint custom liveries for five cars: the LC26 Prototype, the LC25 Prototype, the Mercedes-AMG GT3 Evo, the BMW M4 GT3 Evo, and the LC-LMDH. Because their bodywork has no UV map, a livery is not a wrapped texture like in most sims. Instead, it is one square image with flat views of the car (top, both sides, front, and rear, plus front wing endplates on the F1 cars), which the game projects onto the body from each direction like a slide projector.

Each car has its own template derived from its 3D model, so a livery painted for one car will not align on another, even between the two F1 cars.

The two F1 cars also offer a second template, [the unfolded body](#the-unfolded-body-lc26-and-lc25): the top and both sides laid out as one continuous area, like conventional livery templates, so stripes and decals carry across from the top to the sides without a seam. Choose one template per livery.

## The templates

Every car has two 2048 × 2048 pixel files (the native resolution the game uses):

- **Guide**: the car views laid out as the game reads them, with labels, outlines, and light fill. Paint over it or use it for planning.
- **Overlay**: the same outlines and panel borders on a transparent background, meant to sit as your top layer while painting.

| Car | Guide | Overlay |
| :--- | :--- | :--- |
| LC26 Prototype | [LC26 Prototype guide (PNG, 301 KB)](livery-templates/lc26/lc26-template.png) | [LC26 Prototype overlay (PNG, 270 KB)](livery-templates/lc26/lc26-overlay.png) |
| LC26 Prototype, unfolded body | [LC26 unfolded guide (PNG, 313 KB)](livery-templates/lc26/lc26-unfolded-template.png) | [LC26 unfolded overlay (PNG, 296 KB)](livery-templates/lc26/lc26-unfolded-overlay.png) |
| LC25 Prototype | [LC25 Prototype guide (PNG, 294 KB)](livery-templates/lc25/lc25-template.png) | [LC25 Prototype overlay (PNG, 264 KB)](livery-templates/lc25/lc25-overlay.png) |
| LC25 Prototype, unfolded body | [LC25 unfolded guide (PNG, 303 KB)](livery-templates/lc25/lc25-unfolded-template.png) | [LC25 unfolded overlay (PNG, 286 KB)](livery-templates/lc25/lc25-unfolded-overlay.png) |
| Mercedes-AMG GT3 Evo | [AMG GT3 Evo guide (PNG, 356 KB)](livery-templates/amg-gt3/amg-gt3-template.png) | [AMG GT3 Evo overlay (PNG, 320 KB)](livery-templates/amg-gt3/amg-gt3-overlay.png) |
| BMW M4 GT3 Evo | [M4 GT3 Evo guide (PNG, 310 KB)](livery-templates/bmw-m4-gt3/bmw-m4-gt3-template.png) | [M4 GT3 Evo overlay (PNG, 277 KB)](livery-templates/bmw-m4-gt3/bmw-m4-gt3-overlay.png) |
| LC-LMDH | [LC-LMDH guide (PNG, 294 KB)](livery-templates/lc-lmdh/lc-lmdh-template.png) | [LC-LMDH overlay (PNG, 266 KB)](livery-templates/lc-lmdh/lc-lmdh-overlay.png) |

Open a link and save the image (right-click, Save image as).

![The LC26 Prototype's guide. The top half shows the car from above with its nose to the right. Under it are the left side with the nose to the left and the right side with the nose to the right. Along the bottom are the rear view, the front view and the two front wing endplates. Each view is framed and labelled in capitals, the top and side views have an arrow pointing to the front, and dashed lines mark the centre line and the axles.](livery-templates/lc26/lc26-preview.webp)

How to read a guide:

- **Labels and arrows**: every view is labelled (`TOP VIEW`, `LEFT SIDE`, `RIGHT SIDE`, `REAR`, `FRONT`, plus `FW ENDPLATE L` and `R` on the F1 cars), and the top and side views have an arrow pointing to the front. `L` and `R` mark the car's left and right halves in the top, front, and rear views (on the overlay too). Name tags sit only on unused background areas, so they never obscure the car.
- **Body lettering**: markings like `"← FRONT · LEFT SIDE"` or `"REAR WING"` across the bodywork show where each region lands on the car. Paint directly over them.
- **Light fill**: shows where that view actually projects onto the car. Upward-facing surfaces take the top view and side-facing surfaces take a side view, so a sidepod's upper surface uses the top view even though its outline also appears in the side view.
- **Dashed lines**: mark the centre line and axles to help align stripes and numbers across views.
- **Hatched edges**: narrow hatched strips along a view border mark where part of the car extends past the frame. That area stretches the colour painted right at the edge, so keep plain colours there. The LC25 Prototype has hatched edges at its front wing tips, rear wing, and front wing endplates, and both F1 cars have them along their front and rear views.
- **Hatched areas on the AMG GT3 Evo**: mark the front splitter, which always stays bare carbon regardless of what you paint.

## How to paint one

1. Start from the guide, or create a 2048 × 2048 canvas with the overlay on top. Any layered editor works: Photoshop, GIMP, Krita, Affinity Photo, or Photopea.
2. Paint each view as you see the car from that side. The views are already oriented correctly, so upright text and numbers appear the right way round on the car: the left side view points nose-left, the right side view points nose-right, the top view points nose-right with the car's left side at the top, and the front and rear views face you directly.
3. Paint past the outlines and fill each view right to its frame. Where adjacent views meet (such as the top of a sidepod or edge of the engine cover), the projections blend, so bleed each colour slightly past the outline and line up stripes where they cross between views. Anything extending past a view's frame repeats the colour at the frame edge, so do not leave frame lines or guide background there.
4. Place text, numbers, and logos on surfaces facing a view squarely: sidepod sides, the engine cover and nose from above, the rear wing from behind, or GT3 doors and bonnets. On curved or steeply angled surfaces they will stretch.
5. Near-black renders as carbon fibre. Very dark greys and blacks (darker than about `#303030`) get a carbon-fibre weave in-game; use them for bare carbon and `#333333` or lighter for black paint.
6. Hide the guide layers and export as PNG (WebP and JPEG also work). Keep it at 2048 × 2048: the game accepts any square size from 1024 to 4096, though 2048 is the target resolution and phones load it at 1024.

Painting a quick test pattern first (view names, `L` and `R` markers, and a grid) and inspecting it on the car is the fastest way to learn a car's layout.

### Where views overlap

Each view projects onto every surface facing it along its line of sight, so overlapping parts share the same region:

- **Rear wing and deck below**: on the GT3s and LC-LMDH, paint on the rear wing in the top view also lands on the boot lid or engine cover below it, and appears faintly mirrored on the wing's underside. Match the wing to the deck colours, or put wing artwork on its rear face in the rear view instead.
- **Inner faces**: surfaces facing the centre of the car (the insides of front and rear wing endplates, and the inside of the LC25's sidepod channels) take the opposite side's view. Keep plain colours near those edges.
- **LC-LMDH fin**: in the side views, the shark fin overlaps the rear wheel arch, so both share the same area of the image.

## The unfolded body (LC26 and LC25)

![The LC26 Prototype's unfolded guide. The top two thirds is the body seen from above with its sides folded out flat: the nose points right, the dashed centre line runs along the middle, the car's left side is unfolded upward and its right side downward. Under it on the left are two narrow side views, left and right, holding only the parts that stand above the body: halo, mirrors, the fin, the rear wing endplates and the small fences on the floor. A box on the right explains how to read the body area. The bottom row is the same as in the other template: rear view, front view and both front wing endplates.](livery-templates/lc26/lc26-unfolded-preview.webp)

The unfolded template lays out the bodywork as one continuous piece. Picture viewing the car from above and folding its sides out flat like an open book: the dashed centre line runs along the top (nose, cockpit rim, engine cover), and moving outward crosses the top, down the side, and out onto the floor in one region. A stripe crossing from the top to a side is a single straight stroke, and both axes share the same scale so decals on flat or gently curved panels keep their proportions. Steeply sloped forward- or rear-facing surfaces (sidepod inlets, the front of the engine cover) still compress lengthwise, as on the standard template.

How to read it:

- **The two halves**: the upper half is the car's left side and the lower half is its right side, with the nose pointing right.
- **Upper-half text goes upside down:** folding the left side upward flips it, so rotate text and numbers on the upper half by 180° (the guide's body lettering shows the orientation). Text on the lower half (right side) is written upright.
- **Parts above the body** (halo, mirrors, engine cover fin, rear wing endplates, and floor fences ahead of the sidepods): their tops sit in the main body area, while their sides use the two narrow side views underneath (left side nose-left, right side nose-right, as on the standard template).
- **Undersides**: mirror the colour of the top surface above them, as on the standard template.
- **Rear, front, and front wing endplates**: the bottom row is identical to the standard template.
- **Seams**: where a wing, halo, or mirror meets the body, the projection blends between the body area and side view over a few centimetres, so keep plain colours there.
- **Steps and repeats**: lengthwise stripes or text step outward where the sidepod starts (as the body widens sharply behind the inlet) and dip toward the floor along the sidepod tail as the body narrows. A sidepod channel or undercut can also repeat and mirror what is painted directly above it. Place decals and text in clean zones like those used for the guide's lettering.

Painting follows the same rules: bleed past outlines, reserve near-black for carbon, and test in-game. Add `"layout": "unfolded"` to the livery entry in `mod.json`; without it, the game reads the image as the standard `views` template:

```json
{ "car": "lc26", "id": "teal-works", "name": "Teal Works", "swatch": ["#00a896", "#111827", "#f0f3bd"], "atlas": "atlas.png", "layout": "unfolded" }
```

### Car notes

- **LC26 Prototype and LC25 Prototype**: each uses its own template. The LC25 extends past the painting frame in a few spots (see hatched edges above).
- **GT3s and LC-LMDH**: windows, grilles, and vents are excluded from the views (shown as grey areas inside the outlines), so paint there never appears.

## Try it in the game

Custom liveries go in a mod package loaded by the [LibreCorsa desktop app](modding.md), or by a web build that bundles that package. On librecorsa.org, only packages bundled by the project are shared; a player's local imports stay on that device. A single-livery package for the LC26 Prototype looks like this:

```text
yourname.lc26-liveries/
  mod.json
  skins/teal-works/atlas.png       your painted atlas
  skins/teal-works/thumb.webp      optional preview for the livery picker
```

```json
{
  "format": 1,
  "id": "yourname.lc26-liveries",
  "name": "My 2026 liveries",
  "version": "1.0.0",
  "credit": { "author": "Your Name", "license": "CC BY 4.0", "licenseUrl": "https://creativecommons.org/licenses/by/4.0/" },
  "skins": [
    { "car": "lc26", "id": "teal-works", "name": "Teal Works", "swatch": ["#00a896", "#111827", "#f0f3bd"], "atlas": "atlas.png", "finish": "gloss" }
  ]
}
```

- `car`: `lc26` (LC26 Prototype), `lc25` (LC25 Prototype), `amg-gt3`, `bmw-m4-gt3`, or `lc-lmdh`.
- `swatch`: two or three main colours shown in the livery picker.
- `finish` (optional): `gloss` (default), `satin`, `matte`, `metallic`, or `chrome`.
- `layout` (F1 cars only): `unfolded` for the unfolded template, or omit (or set `views`) for the standard template.

In the desktop app, open **Mods**, select the folder, and pick your livery in the garage (F1 liveries appear under **Installed mods**). To validate the package and image dimensions beforehand, run `npm run mod -- check <folder>` from a repository clone. Mod liveries are visible only to you; online, other players see your car in one of the built-in liveries. See [Making mods](modding.md) for the full manifest reference.

## Send it in

If you would like your livery included in the game for everyone, open a [content request](https://github.com/librecorsa/librecorsa/issues/new?template=content-request.yml) with the image (or a link to it) and specify your licence (CC BY 4.0 is the simplest). You will be credited by name. Official liveries must be original designs without real teams', sponsors', or drivers' names or logos; fictional sponsors and inspired colour schemes are welcome. If you include any third-party logo, state its source and licence.

## Where the templates come from

`scripts/cars/build-livery-templates.ts` generates the standard templates directly from each car's 3D model using the same projection as the game, so they stay in sync. `scripts/cars/build-livery-unfolded-templates.ts` builds the unfolded templates from each F1 car's body envelope (baked from the model by `scripts/cars/build-livery-envelopes.ts` and shared with the game). The underlying 3D models, and the shapes in these templates, are the work of their respective authors:

- LC26 Prototype: [F1 2026 concept (polygon model)](https://qvistdesigns.framer.website/) by **Qvist Designs**, CC BY 4.0.
- LC25 Prototype: [F1 2025 McLaren MCL39](https://sketchfab.com/3d-models/f1-2025-mclaren-mcl39-c6194270002b401bb25be7e35ab56e34) by **shunqi**, CC BY 4.0.
- LC-LMDH: [LMDh prototype](https://sketchfab.com/models/d786aa263a804254aa92543dda11dba0) by **kilianhoffmann13**, CC BY 4.0.
- Mercedes-AMG GT3 Evo: [Mercedes-AMG GT3](https://sketchfab.com/3d-models/mercedes-amg-gt3-wwwvecarzcom-6a3f7e3455064721b74b7f0b66427a07) by **Vecarz**, CC BY-NC-SA 4.0.
- BMW M4 GT3 Evo: [2025 BMW M4 GT3 EVO G82](https://sketchfab.com/3d-models/2025-bmw-m4-gt3-evo-g82-113f83dd87064697a5ec2511d280b9d5) by **Ddiaz Design**, CC BY-NC-SA 4.0.

The two GT3 templates are shared under CC BY-NC-SA 4.0 like their models (non-commercial, share-alike, attribution required); the others are under CC BY 4.0.
