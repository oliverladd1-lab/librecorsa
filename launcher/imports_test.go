package main

import (
	"archive/zip"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// importFixture lays out one folder of each kind (and some that aren't) in an import folder
func importFixture(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{
		"README.txt": "readme",
		// Assetto Corsa circuit: a model list and its menu page in a layout folder
		"ks_vallelunga/models_club.ini":       "[MODEL_0]",
		"ks_vallelunga/ks_vallelunga.kn5":     "kn5",
		"ks_vallelunga/ui/club/ui_track.json": "{}",
		"ks_vallelunga/data/surfaces.ini":     "",
		"plain_kn5_track/plain.kn5":           "kn5",
		"plain_kn5_track/ui/ui_track.json":    "{}",
		"ac_track_without_ui/models.ini":      "",
		// Assetto Corsa car: packed data, or a data folder
		"ks_mazda_mx5/data.acd":       "acd",
		"ks_mazda_mx5/mazda_mx5.kn5":  "kn5",
		"ks_mazda_mx5/ui/ui_car.json": "{}",
		"unpacked_car/data/car.ini":   "[HEADER]",
		"unpacked_car/body.kn5":       "kn5",
		"car_without_model/data.acd":  "acd",
		// Speed Dreams circuit and car
		"aalborg/aalborg.xml":          `<?xml version="1.0"?><!DOCTYPE params SYSTEM "../../../src/libs/tgf/params.dtd"><params name="Aalborg" type="trackdef" mode="mw">`,
		"aalborg/aalborg.ac":           "AC3Db",
		"sc-boxer-96/sc-boxer-96.xml":  `<params name="Boxer" type="template"><section name="Car"><attnum name="mass" val="1100"/></section></params>`,
		"sc-boxer-96/sc-boxer-96.acc":  "AC3Db",
		"sd_car_without_model/car.xml": `<params><section name="Car"></section></params>`,
		// Another game's archive the converter doesn't read
		"qiddiya/qiddiya.erp": "ERP",
		// A circuit modelled in Blender: the export and its settings
		"my-circuit/my_circuit.glb":      "glTF",
		"my-circuit/my_circuit.json":     "{}",
		"glb_without_settings/thing.glb": "glTF",
		"direct-car.glb":                 "glTF",
		// Unzipped into a folder of its own name
		"nested_track/nested_track/models.ini":       "",
		"nested_track/nested_track/ui/ui_track.json": "{}",
		// Not a folder
		"mx5.zip":            "PK",
		"notes.txt":          "hi",
		"random/readme.md":   "",
		".hidden/models.ini": "",
	})
	return dir
}

func TestDetectImports(t *testing.T) {
	dir := importFixture(t)
	if err := os.Symlink(filepath.Join(dir, "ks_mazda_mx5"), filepath.Join(dir, "linked_car")); err != nil {
		t.Logf("no symlinks here: %v", err)
	}

	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	list, err := listImports(root, []string{kindACTrack, kindBlenderTrack, kindSketchfabCar}, newArchiveScanner(dir, nil), time.Now().Add(5*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]importEntry{}
	for _, e := range list {
		got[e.Name] = e
	}
	want := map[string]struct{ kind, source string }{
		"ks_vallelunga":        {kindACTrack, "ks_vallelunga"},
		"plain_kn5_track":      {kindACTrack, "plain_kn5_track"},
		"ac_track_without_ui":  {kindUnknown, ""},
		"ks_mazda_mx5":         {kindACCar, "ks_mazda_mx5"},
		"unpacked_car":         {kindACCar, "unpacked_car"},
		"car_without_model":    {kindUnknown, ""},
		"aalborg":              {kindSDTrack, "aalborg"},
		"sc-boxer-96":          {kindSDCar, "sc-boxer-96"},
		"sd_car_without_model": {kindUnknown, ""},
		"qiddiya":              {kindUnknown, ""},
		"my-circuit":           {kindBlenderTrack, "my-circuit/my_circuit.glb"},
		"glb_without_settings": {kindSketchfabCar, "glb_without_settings/thing.glb"},
		"direct-car.glb":       {kindSketchfabCar, "direct-car.glb"},
		"nested_track":         {kindACTrack, "nested_track/nested_track"},
		"mx5.zip":              {kindArchive, ""},
		"notes.txt":            {kindFile, ""},
		"random":               {kindUnknown, ""},
	}
	if _, err := os.Lstat(filepath.Join(dir, "linked_car")); err == nil {
		want["linked_car"] = struct{ kind, source string }{kindLink, ""}
	}
	for name, w := range want {
		e, ok := got[name]
		if !ok {
			t.Errorf("%s: not listed", name)
			continue
		}
		if e.Kind != w.kind || e.Source != w.source {
			t.Errorf("%s: got %s %q, want %s %q", name, e.Kind, e.Source, w.kind, w.source)
		}
		if avail := e.Kind == kindACTrack || e.Kind == kindBlenderTrack || e.Kind == kindSketchfabCar; e.Available != avail {
			t.Errorf("%s: available %v, want %v (the converter has ac-track, blender-track and sketchfab-car)", name, e.Available, avail)
		}
	}
	for _, hidden := range []string{"README.txt", ".hidden"} {
		if _, ok := got[hidden]; ok {
			t.Errorf("%s is listed", hidden)
		}
	}
	if len(got) != len(want) {
		t.Errorf("listed %d entries, want %d", len(got), len(want))
	}
}

func TestStageStandaloneGLB(t *testing.T) {
	sourceDir, destDir := t.TempDir(), t.TempDir()
	writeFiles(t, sourceDir, map[string]string{
		"car.glb":     "glTF",
		"car.json":    `{"class":"gt3"}`,
		"readme.txt":  "Model credit",
		"unrelated.x": "leave out",
	})
	src, err := os.OpenRoot(sourceDir)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	dest, err := os.OpenRoot(destDir)
	if err != nil {
		t.Fatal(err)
	}
	defer dest.Close()
	st := &stager{ctx: context.Background(), dest: dest, folder: "car", total: func(int64) {}}
	st.w = newUnpackWriter(1<<20, nil, nil)
	if err := st.fromGlbFile(src, "car.glb"); err != nil {
		t.Fatal(err)
	}
	st.writeTexts()
	for file, want := range map[string]string{
		"car/car.glb":    "glTF",
		"car/car.json":   `{"class":"gt3"}`,
		"car/readme.txt": "Model credit",
	} {
		got, err := os.ReadFile(filepath.Join(destDir, file))
		if err != nil || string(got) != want {
			t.Errorf("%s: got %q, err %v; want %q", file, got, err, want)
		}
	}
	if _, err := os.Stat(filepath.Join(destDir, "car", "unrelated.x")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("copied unrelated file: %v", err)
	}
	if kind, file := detectFolder(rootTree{dest}, "car"); kind != kindSketchfabCar || file != "car.glb" {
		t.Errorf("staged car detected as %s %q, want sketchfab-car car.glb", kind, file)
	}
}

func TestDetectSketchfabCarInArchive(t *testing.T) {
	dir := t.TempDir()
	file, err := os.Create(filepath.Join(dir, "ferrari.zip"))
	if err != nil {
		t.Fatal(err)
	}
	archive := zip.NewWriter(file)
	for name, content := range map[string]string{
		"source/499p.glb":  "glTF",
		"source/499p.json": `{"class":"hypercar"}`,
	} {
		entry, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	list, err := listImports(root, []string{kindSketchfabCar}, newArchiveScanner(dir, nil), time.Now().Add(5*time.Second))
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].Kind != kindSketchfabCar || !list[0].Available || list[0].Source != "ferrari.zip/source/499p.glb" {
		t.Fatalf("archive detection: %+v", list)
	}
	if len(list[0].Items) != 1 || !list[0].Items[0].InArchive || list[0].Items[0].Path != "source" {
		t.Errorf("archive item: %+v", list[0].Items)
	}
	format := sniffArchive(readHead(root, "ferrari.zip", 8))
	a, err := openArchive(root, "ferrari.zip", format)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	stagedDir := t.TempDir()
	dest, err := os.OpenRoot(stagedDir)
	if err != nil {
		t.Fatal(err)
	}
	defer dest.Close()
	st := &stager{ctx: context.Background(), dest: dest, folder: "source", total: func(int64) {}}
	st.w = newUnpackWriter(maxUnpackBytes, nil, nil)
	if err := st.fromArchive(a, []string{"source"}); err != nil {
		t.Fatal(err)
	}
	if kind, file := detectFolder(rootTree{dest}, "source"); kind != kindSketchfabCar || file != "499p.glb" {
		t.Errorf("staged archive item detected as %s %q, want sketchfab-car 499p.glb", kind, file)
	}
	if _, err := dest.Stat("source/499p.json"); err != nil {
		t.Errorf("staged archive settings: %v", err)
	}
}

func TestDetectDoesNotFollowLinksInside(t *testing.T) {
	dir := t.TempDir()
	outside := t.TempDir()
	writeFiles(t, outside, map[string]string{"real/ui_track.json": "{}", "car.ini": "[HEADER]"})
	writeFiles(t, dir, map[string]string{"track/models.ini": "", "car/body.kn5": "kn5"})
	// A ui folder and a data folder that are links leading out of the import folder
	if err := os.Symlink(filepath.Join(outside, "real"), filepath.Join(dir, "track", "ui")); err != nil {
		t.Skipf("no symlinks here: %v", err)
	}
	os.Mkdir(filepath.Join(dir, "car", "data"), 0o755)
	if err := os.Symlink(filepath.Join(outside, "car.ini"), filepath.Join(dir, "car", "data", "car.ini")); err != nil {
		t.Fatal(err)
	}
	root, _ := os.OpenRoot(dir)
	defer root.Close()
	for _, name := range []string{"track", "car"} {
		if e := detectImport(root, name, nil, newArchiveScanner(dir, nil), time.Now()); e.Kind != kindUnknown {
			t.Errorf("%s: recognised as %s through a link", name, e.Kind)
		}
	}
}

func TestValidImportName(t *testing.T) {
	good := []string{"ks_vallelunga", "My Circuit (v2)", "sc-boxer-96", "Ünïcode", "a"}
	bad := []string{"", ".", "..", ".hidden", "a/b", `a\b`, "C:", "a\x00b", "a\nb", "../import", strings.Repeat("x", 256), "\xff"}
	for _, n := range good {
		if !validImportName(n) {
			t.Errorf("%q refused", n)
		}
	}
	for _, n := range bad {
		if validImportName(n) {
			t.Errorf("%q allowed", n)
		}
	}
}

func TestCheckImportTree(t *testing.T) {
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{"clean/a/b.txt": "x", "linked/models.ini": "", "secret.txt": "s"})
	root, _ := os.OpenRoot(dir)
	defer root.Close()
	if err := checkImportTree(root, "clean"); err != nil {
		t.Errorf("clean: %v", err)
	}
	if err := os.Symlink(filepath.Join(dir, "secret.txt"), filepath.Join(dir, "linked", "texture.dds")); err != nil {
		t.Skipf("no symlinks here: %v", err)
	}
	if err := checkImportTree(root, "linked"); !errors.Is(err, errLinkInImport) {
		t.Errorf("linked: %v, want a link refused", err)
	}
}

func TestLoadConverter(t *testing.T) {
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{
		"converter.json":                  `{"format":1,"version":"0.2.0","modTool":"scripts/mods/mod-tool.mjs","importers":["blender-track","ac-track"],"python":{"version":"3.14","requirements":["scripts/tracks/requirements.txt"]}}`,
		"scripts/mods/mod-tool.mjs":       "",
		"scripts/tracks/requirements.txt": "numpy==2.4.3\n",
	})
	c, err := loadConverter(dir)
	if err != nil {
		t.Fatal(err)
	}
	if c.ModTool != "scripts/mods/mod-tool.mjs" || len(c.Importers) != 2 || c.Python.Version != "3.14" || c.requirementsHash == "" {
		t.Errorf("read %+v", c)
	}
	before := c.requirementsHash
	writeFiles(t, dir, map[string]string{"scripts/tracks/requirements.txt": "numpy==2.4.4\n"})
	if c2, _ := loadConverter(dir); c2 == nil || c2.requirementsHash == before {
		t.Error("a changed requirements file keeps the same hash (the toolchain wouldn't fetch the new packages)")
	}

	bad := map[string]string{
		"traversal tool": `{"format":1,"modTool":"../evil.mjs","python":{"version":"3.14"}}`,
		"absolute tool":  `{"format":1,"modTool":"/bin/sh","python":{"version":"3.14"}}`,
		"not a module":   `{"format":1,"modTool":"scripts/mods/mod-tool.sh","python":{"version":"3.14"}}`,
		"missing tool":   `{"format":1,"modTool":"scripts/other.mjs","python":{"version":"3.14"}}`,
		"bad importer":   `{"format":1,"modTool":"scripts/mods/mod-tool.mjs","importers":["../x"],"python":{"version":"3.14"}}`,
		"bad python":     `{"format":1,"modTool":"scripts/mods/mod-tool.mjs","python":{"version":"3.14; rm -rf"}}`,
		"traversal reqs": `{"format":1,"modTool":"scripts/mods/mod-tool.mjs","python":{"version":"3.14","requirements":["../../etc/passwd.txt"]}}`,
		"another format": `{"format":2,"modTool":"scripts/mods/mod-tool.mjs","python":{"version":"3.14"}}`,
	}
	for name, manifest := range bad {
		writeFiles(t, dir, map[string]string{"converter.json": manifest})
		if _, err := loadConverter(dir); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestMakeImportDir(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "import")
	if err := makeImportDir(dir); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(filepath.Join(dir, "README.txt"))
	if err != nil || !strings.Contains(string(b), "Assetto Corsa") {
		t.Fatalf("README: %v %q", err, b)
	}
	// A README the player changed is kept
	os.WriteFile(filepath.Join(dir, "README.txt"), []byte("mine"), 0o644)
	makeImportDir(dir)
	if b, _ := os.ReadFile(filepath.Join(dir, "README.txt")); string(b) != "mine" {
		t.Error("the README was written over")
	}
	// One an earlier launcher wrote (which says to unzip archives first) is brought up to date
	os.WriteFile(filepath.Join(dir, "README.txt"), []byte(strings.ReplaceAll(earlierReadmeText, "\n", "\r\n")), 0o644)
	makeImportDir(dir)
	if b, _ := os.ReadFile(filepath.Join(dir, "README.txt")); !strings.Contains(string(b), ".7z") {
		t.Errorf("the earlier README stayed: %q", b)
	}
}

// earlierReadmeText is the README the launchers of November 2026 wrote
const earlierReadmeText = `Circuits and cars to convert for LibreCorsa
==========================================

Copy a circuit's or a car's folder from another game here, then open the game's Mods panel: it lists each folder
with what it is, and converts one into a mod package (into the mods folder) when you press Convert.

  Assetto Corsa circuit   content/tracks/<name>          (models*.ini or a .kn5, and ui/ui_track.json)
  Assetto Corsa car       content/cars/<name>            (data.acd or data/car.ini, and a .kn5)
  Speed Dreams circuit    data/tracks/<category>/<name>  (its <name>.xml track definition)
  Speed Dreams car        data/cars/models/<name>        (its <name>.xml and its model)
  Your own circuit        a folder holding Blender's .glb export and its settings .json

Unzip archives first: a folder is converted, not a zip. Nothing in these folders is ever run; the converter reads
their files. Respect each one's licence: most are for your own use only, and a converted package keeps their credit
and licence.
`

func TestClearWork(t *testing.T) {
	dir := t.TempDir()
	outside := t.TempDir()
	writeFiles(t, dir, map[string]string{
		"converter.json":                        `{"format":1,"modTool":"scripts/mods/mod-tool.mjs","python":{"version":"3.14"},"work":["public/tracks"]}`,
		"scripts/mods/mod-tool.mjs":             "",
		"public/tracks/index.json":              "[]",
		"public/tracks/modimport_a_b/track.glb": "x",
		"public/tracks/modimport_c_d/data.json": "x",
	})
	writeFiles(t, outside, map[string]string{"keep/me.txt": "keep"})
	if err := os.Symlink(filepath.Join(outside, "keep"), filepath.Join(dir, "public", "tracks", "link")); err != nil {
		t.Logf("no symlinks here: %v", err)
	}
	c, err := loadConverter(dir)
	if err != nil {
		t.Fatal(err)
	}
	c.clearWork()
	entries, _ := os.ReadDir(filepath.Join(dir, "public", "tracks"))
	for _, e := range entries {
		if e.IsDir() {
			t.Errorf("%s is left", e.Name())
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "public", "tracks", "index.json")); err != nil {
		t.Error("the circuit list went too")
	}
	if b, _ := os.ReadFile(filepath.Join(outside, "keep", "me.txt")); string(b) != "keep" {
		t.Error("a folder a link led to was emptied")
	}
	writeFiles(t, dir, map[string]string{"converter.json": `{"format":1,"modTool":"scripts/mods/mod-tool.mjs","python":{"version":"3.14"},"work":["../.."]}`})
	if _, err := loadConverter(dir); err == nil {
		t.Error("a working folder outside the converter was taken")
	}
}
