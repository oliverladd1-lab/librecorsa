# Add cars to this fork

Put each complete, validated LibreCorsa car mod package in its own folder here:

```text
public/mods/
  yourname.car-name/
    mod.json
    cars/
      car-name/
        model.glb
        ...
```

The folder name must match the package ID in `mod.json` (`author.name`). A raw Assetto Corsa or Speed Dreams car is
not a ready-to-use package; convert it first with the desktop app's **Mods → Convert from another game** panel or the
import tools described in [`docs/importing-mods.md`](../../docs/importing-mods.md).

Before adding a package, check it and its assets are licensed for redistribution, then validate it:

```bash
npm run mod -- check public/mods/yourname.car-name
```

`public/mods/` is gitignored to keep local mods out of commits by default. To include a car in this fork's GitHub Pages
build, explicitly add the package:

```bash
git add -f public/mods/yourname.car-name
git commit -m "Add yourname car mod"
git push
```

The Pages workflow builds the mod index and publishes the package with the game. It is then available on the fork's
Pages site after deployment.
