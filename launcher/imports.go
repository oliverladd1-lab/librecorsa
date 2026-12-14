package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// The import folder: where a player puts another game's circuit or car, to be converted into a mod package by the
// converter bundled with a release (launcher/converter/build.mjs). What is in it is recognised by what it holds,
// wherever that is: a folder, a folder inside a folder with readmes and templates (`content/cars/<car>`), an archive,
// an archive inside an archive. Each circuit or car found is an item of its own.

// importReadme is written into a new import folder (and a release's, by build.mjs)
//
//go:embed import-readme.txt
var importReadme string

// makeImportDir creates the import folder, with a README on what goes in it if it has none (or an earlier launcher's)
func makeImportDir(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	readme := filepath.Join(dir, "README.txt")
	info, err := os.Lstat(readme)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err == nil && info.Mode().IsRegular() && info.Size() < 64<<10 && earlierReadme(readme):
	default:
		return nil
	}
	text := importReadme
	if runtime.GOOS == "windows" {
		text = strings.ReplaceAll(text, "\n", "\r\n")
	}
	return os.WriteFile(readme, []byte(text), 0o644)
}

// earlierImportReadmes are the SHA-256s of the READMEs earlier launchers wrote (with LF line ends). One of them, as it
// was written, is replaced by this launcher's (an old one says to unzip archives first); one the player changed stays.
var earlierImportReadmes = []string{
	"a51668fbdfc74e2b780707a5a01179cd59e2f8c7c8f03cc88245e0f374ca2478",
	"78208147afeb93145731e22ab5f7569d7c1d85ee78a4a6c41dd40cbd0cb2494f",
}

// earlierReadme reports whether a README is one an earlier launcher wrote, unchanged
func earlierReadme(file string) bool {
	b, err := os.ReadFile(file)
	if err != nil {
		return false
	}
	sum := sha256.Sum256(bytes.ReplaceAll(b, []byte("\r\n"), []byte("\n")))
	return slices.Contains(earlierImportReadmes, hex.EncodeToString(sum[:]))
}

// importKinds are the importers (scripts/mods/importers/<kind>.ts) a folder can be recognised for. Released launchers
// and pages name them too: they never change.
const (
	kindACTrack      = "ac-track"
	kindACCar        = "ac-car"
	kindSDTrack      = "sd-track"
	kindSDCar        = "sd-car"
	kindBlenderTrack = "blender-track"
	kindSketchfabCar = "sketchfab-car"
	kindUnknown      = "unknown"
	// An archive the launcher can't look into (yet: still being read, or of a format it doesn't read), or another file
	kindArchive = "archive"
	kindFile    = "file"
	// A link: not followed, so never converted
	kindLink = "link"
)

// importEntry is one thing in the import folder, as the Mods panel lists it. Kind, Source and Available describe it as
// a whole, as released pages read them: its one item's, the first of several, or what it is when it holds none.
type importEntry struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	// Source is the first item's path in the entry (its file for a Blender export's .glb), when there is one
	Source string `json:"source,omitempty"`
	// Available is false when the release's converter has no importer for the kind
	Available bool `json:"available"`
	// Archive is the entry's format when it is an archive ("zip", "7z", "rar")
	Archive string `json:"archive,omitempty"`
	// Items are the circuits and cars found in it, each converted on its own
	Items []importItem `json:"items"`
	// Problem says why what it holds can't be read (a password, a damaged archive), in the player's words
	Problem string `json:"problem,omitempty"`
	// Scanning: an archive still being read; the list is asked for again shortly
	Scanning bool `json:"scanning,omitempty"`
}

// importItem is one circuit or car found in an entry of the import folder
type importItem struct {
	// Path is where it is in the entry: "" for the entry itself, else forward-slash segments, an archive inside being
	// one of them ("pack.rar/content/cars/my_car"). The launcher finds it again by it; the panel shows it.
	Path string `json:"path"`
	// Name is its folder's name (an archive's, less the extension, when the item is all of it)
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Available bool   `json:"available"`
	// InArchive: it is unpacked to be converted
	InArchive bool `json:"inArchive,omitempty"`
	// file is the importer's input inside the folder, for an importer that takes a file (a Blender export's .glb)
	file string
}

// validImportName reports whether name can be a folder directly in the import folder: one path segment, no `.` or
// `..`, no hidden file, separator, drive letter or control character
func validImportName(name string) bool {
	if name == "" || len(name) > 255 || !utf8.ValidString(name) || name == "." || name == ".." || strings.HasPrefix(name, ".") {
		return false
	}
	return !strings.ContainsAny(name, `/\:`) && !strings.ContainsFunc(name, unicode.IsControl)
}

// listImports lists the import folder's entries, each with what it holds. Hidden files and the README are left out.
// Archives are read by the scanner: one not read by the deadline is listed as still scanning.
func listImports(root *os.Root, importers []string, sc *archiveScanner, deadline time.Time) ([]importEntry, error) {
	dir, err := root.Open(".")
	if err != nil {
		return nil, err
	}
	entries, err := dir.ReadDir(-1)
	dir.Close()
	if err != nil {
		return nil, err
	}
	list := []importEntry{}
	for _, e := range entries {
		name := e.Name()
		if !validImportName(name) || strings.EqualFold(name, "README.txt") || isArchiveJunk(name) {
			continue
		}
		list = append(list, detectImport(root, name, importers, sc, deadline))
	}
	sc.forgetUnused()
	slices.SortFunc(list, func(a, b importEntry) int { return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name)) })
	return list, nil
}

// detectImport recognises one entry of the import folder: what it is, and the circuits and cars in it. It never
// follows a link: a folder that is one, or that holds one where it is looked at, isn't looked into.
func detectImport(root *os.Root, name string, importers []string, sc *archiveScanner, deadline time.Time) importEntry {
	entry := importEntry{Name: name, Kind: kindUnknown, Items: []importItem{}}
	info, err := root.Lstat(name)
	if err != nil {
		return entry
	}
	switch {
	case info.Mode()&fs.ModeSymlink != 0:
		entry.Kind = kindLink
		return entry
	case info.Mode().IsRegular():
		format := sniffArchive(readHead(root, name, 8))
		switch {
		case format != "":
			entry.Kind, entry.Archive = kindArchive, string(format)
			scan := sc.scan(name, info, format, deadline)
			if scan == nil {
				entry.Scanning = true
				return entry
			}
			entry.Problem = sentence(scan.problem)
			entry.Items = slices.Clone(scan.items)
			for i := range entry.Items {
				entry.Items[i].InArchive = true
			}
		case otherArchiveName.MatchString(name):
			entry.Kind = kindArchive
			entry.Problem = "The launcher unpacks .zip, .7z and .rar archives: unpack this one yourself into a folder here."
			return entry
		case archiveName.MatchString(name):
			entry.Kind = kindArchive
			entry.Problem = "It isn't the archive its name says: it may be damaged, cut short or still downloading."
			return entry
		case strings.EqualFold(path.Ext(name), ".glb"):
			entry.Items = append(entry.Items, importItem{
				Name: archiveBase(name),
				Kind: kindSketchfabCar,
				file: name,
			})
		default:
			entry.Kind = kindFile
			return entry
		}
	case info.IsDir():
		sub, err := root.OpenRoot(name)
		if err != nil {
			return entry
		}
		defer sub.Close()
		found, archives := findItems(rootTree{sub}, name)
		entry.Items = found
		// Archives in the folder (a download unpacked once, holding the archive with the car): looked into in turn
		for _, rel := range archives {
			ainfo, err := sub.Lstat(rel)
			if err != nil || !ainfo.Mode().IsRegular() {
				continue
			}
			format := sniffArchive(readHead(sub, rel, 8))
			if format == "" {
				continue
			}
			scan := sc.scan(name+"/"+rel, ainfo, format, deadline)
			if scan == nil {
				entry.Scanning = true
				continue
			}
			for _, it := range scan.items {
				it.Path = joinItemPath(rel, it.Path)
				it.InArchive = true
				entry.Items = append(entry.Items, it)
			}
			if scan.problem != "" && entry.Problem == "" {
				entry.Problem = sentence(fmt.Sprintf("%s (in %s)", scan.problem, path.Base(rel)))
			}
		}
		// Nothing to convert: what it holds instead, when that tells
		if len(entry.Items) == 0 && entry.Problem == "" && !entry.Scanning {
			entry.Problem = describeUnknown(rootTree{sub})
		}
	default:
		return entry
	}
	entry.Items = capItems(entry.Items)
	for i := range entry.Items {
		entry.Items[i].Available = slices.Contains(importers, entry.Items[i].Kind)
	}
	if len(entry.Items) > 0 {
		first := entry.Items[0]
		entry.Kind, entry.Available = first.Kind, first.Available
		entry.Source = joinItemPath(name, first.Path)
		if first.file != "" {
			if info.Mode().IsRegular() && entry.Archive == "" {
				entry.Source = name
			} else {
				entry.Source += "/" + first.file
			}
		}
	}
	return entry
}

// maxItems bounds the circuits and cars listed for one entry (a pack of a hundred cars lists its first ones)
const maxItems = 100

func capItems(items []importItem) []importItem {
	if len(items) > maxItems {
		return items[:maxItems]
	}
	return items
}

// joinItemPath joins an item's path to the folder or archive it is in
func joinItemPath(dir, p string) string {
	switch {
	case dir == "":
		return p
	case p == "":
		return dir
	}
	return dir + "/" + p
}

// archiveBase is an archive's name less its extension: the folder name of an item that is the whole archive
func archiveBase(name string) string {
	base := path.Base(name)
	if ext := path.Ext(base); ext != "" && len(base) > len(ext) {
		return base[:len(base)-len(ext)]
	}
	return base
}

// importTree is a tree of folders a circuit or a car is recognised in: a folder of the import folder (read through
// os.Root, links never followed) or an archive's directory
type importTree interface {
	// list is a folder's entries ("" for the top); a link, or anything else that isn't a plain file or folder, is
	// neither dir nor regular
	list(dir string) []treeEntry
	// head reads up to n bytes of a file (nil when it can't)
	head(file string, n int64) []byte
}

type treeEntry struct {
	name         string
	dir, regular bool
}

// rootTree is a folder, through os.Root
type rootTree struct{ root *os.Root }

func (t rootTree) list(dir string) []treeEntry {
	if dir == "" {
		dir = "."
	}
	var out []treeEntry
	for _, e := range readDir(t.root, dir) {
		link := e.Type()&fs.ModeSymlink != 0
		out = append(out, treeEntry{name: e.Name(), dir: e.IsDir() && !link, regular: e.Type().IsRegular()})
	}
	return out
}

func (t rootTree) head(file string, n int64) []byte { return readHead(t.root, file, n) }

// archiveTree is an archive's directory as folders, its folders made from its files' paths (an archive may list a
// file without its folder). Links and names left out of unpacking are left out here too.
type archiveTree struct {
	a        *archive
	children map[string][]treeEntry
	files    map[string]archiveMember
	dirs     map[string]bool
}

func newArchiveTree(a *archive) *archiveTree {
	t := &archiveTree{a: a, children: map[string][]treeEntry{}, files: map[string]archiveMember{}, dirs: map[string]bool{"": true}}
	addDir := func(p string) {
		for p != "" && !t.dirs[p] {
			t.dirs[p] = true
			parent := path.Dir(p)
			if parent == "." {
				parent = ""
			}
			t.children[parent] = append(t.children[parent], treeEntry{name: path.Base(p), dir: true})
			p = parent
		}
	}
	for _, e := range a.entries {
		if e.dir {
			addDir(e.path)
			continue
		}
		if e.link || e.skipped {
			continue
		}
		parent := path.Dir(e.path)
		if parent == "." {
			parent = ""
		}
		addDir(parent)
		if _, dup := t.files[e.path]; dup || t.dirs[e.path] {
			continue
		}
		t.files[e.path] = e
		t.children[parent] = append(t.children[parent], treeEntry{name: path.Base(e.path), regular: true})
	}
	for _, c := range t.children {
		slices.SortFunc(c, func(a, b treeEntry) int { return strings.Compare(a.name, b.name) })
	}
	return t
}

func (t *archiveTree) list(dir string) []treeEntry { return t.children[dir] }

func (t *archiveTree) head(file string, n int64) []byte {
	e, ok := t.files[file]
	if !ok || e.size > 4<<20 {
		return nil
	}
	return t.a.readHead(e, n)
}

// The walk through a folder looking for circuits and cars: how deep, and how many entries it reads in all
const (
	maxFindDepth   = 8
	maxFindEntries = 50000
)

// findItems finds the circuits and cars in a tree: a folder recognised as one is an item (and not looked into
// further: a circuit's layouts are its own), any other folder is looked into. top names the tree's own folder (an item
// that is the whole tree takes its name). Archives met on the way are returned, to be looked into in turn.
func findItems(t importTree, top string) (items []importItem, archives []string) {
	budget := maxFindEntries
	var walk func(dir string, depth int)
	walk = func(dir string, depth int) {
		if kind, file := detectFolder(t, dir); kind != kindUnknown {
			name := top
			if dir != "" {
				name = path.Base(dir)
			}
			items = append(items, importItem{Path: dir, Name: name, Kind: kind, file: file})
			return
		}
		if depth >= maxFindDepth || budget <= 0 || len(items) >= maxItems {
			return
		}
		entries := t.list(dir)
		budget -= len(entries)
		for _, e := range entries {
			if strings.HasPrefix(e.name, ".") || isArchiveJunk(e.name) || e.name == "__MACOSX" {
				continue
			}
			p := joinItemPath(dir, e.name)
			switch {
			case e.dir:
				walk(p, depth+1)
			case e.regular && archiveName.MatchString(e.name):
				archives = append(archives, p)
			}
		}
	}
	walk("", 0)
	return items, archives
}

// detectFolder recognises a folder of a tree by its own files (and its ui/ and data/ folders): the importer's kind,
// and for an importer that takes a file rather than the folder (a Blender export's .glb) that file
func detectFolder(t importTree, dir string) (kind, file string) {
	var files, dirs []string
	for _, e := range t.list(dir) {
		switch {
		case e.dir:
			dirs = append(dirs, e.name)
		case e.regular:
			files = append(files, e.name)
		}
	}
	has := func(name string) bool {
		return slices.ContainsFunc(files, func(f string) bool { return strings.EqualFold(f, name) })
	}
	findDir := func(name string) string {
		if i := slices.IndexFunc(dirs, func(d string) bool { return strings.EqualFold(d, name) }); i >= 0 {
			return dirs[i]
		}
		return ""
	}
	withExt := func(ext string) []string {
		var out []string
		for _, f := range files {
			if strings.EqualFold(path.Ext(f), ext) {
				out = append(out, f)
			}
		}
		return out
	}
	regularIn := func(sub, name string) bool {
		return slices.ContainsFunc(t.list(sub), func(e treeEntry) bool { return e.regular && strings.EqualFold(e.name, name) })
	}
	kn5 := len(withExt(".kn5")) > 0

	// Assetto Corsa car: its data (packed or not) and its model
	if data := findDir("data"); kn5 && (has("data.acd") || (data != "" && regularIn(joinItemPath(dir, data), "car.ini"))) {
		return kindACCar, ""
	}
	// Assetto Corsa circuit: its model (or the list of its models) and its page in the game's menu, in ui/ or in a
	// layout's folder of ui/
	modelsIni := slices.ContainsFunc(files, func(f string) bool {
		l := strings.ToLower(f)
		return strings.HasPrefix(l, "models") && strings.HasSuffix(l, ".ini")
	})
	if ui := findDir("ui"); (kn5 || modelsIni) && ui != "" {
		uiDir := joinItemPath(dir, ui)
		if regularIn(uiDir, "ui_track.json") || slices.ContainsFunc(t.list(uiDir), func(e treeEntry) bool {
			return e.dir && regularIn(joinItemPath(uiDir, e.name), "ui_track.json")
		}) {
			return kindACTrack, ""
		}
	}
	// Speed Dreams: a track definition, or a car's settings with a Car section beside its model
	for _, x := range withExt(".xml") {
		head := t.head(joinItemPath(dir, x), 64*1024)
		if sdTrackdef.Match(head) {
			return kindSDTrack, ""
		}
		if sdCarSection.Match(head) && (len(withExt(".acc")) > 0 || len(withExt(".ac")) > 0) {
			return kindSDCar, ""
		}
	}
	// A circuit modelled in Blender: its .glb export beside its settings, named alike
	for _, g := range withExt(".glb") {
		settings := strings.TrimSuffix(g, path.Ext(g)) + ".json"
		if has(settings) {
			config := strings.ToLower(string(t.head(joinItemPath(dir, settings), 64<<10)))
			if strings.Contains(config, `"wheelnodes"`) || strings.Contains(config, `"tyrematerials"`) ||
				strings.Contains(config, `"rootnode"`) || strings.Contains(config, `"class"`) ||
				strings.Contains(config, `"base"`) || strings.Contains(config, `"paint"`) ||
				strings.Contains(config, `"scale"`) || strings.Contains(config, `"year"`) {
				continue
			}
			return kindBlenderTrack, g
		}
	}
	// A standalone GLB is treated as a car; the generic importer checks its wheel geometry before packaging it.
	if glbs := withExt(".glb"); len(glbs) > 0 {
		return kindSketchfabCar, glbs[0]
	}
	return kindUnknown, ""
}

// describeUnknown says what a download with no circuit or car in it holds instead, from what Assetto Corsa downloads
// pass around beside cars and circuits: an update for a car (its data without its model), liveries, an app, an
// extension's add-on, Content Manager presets, or a model without the files that make it a car or a circuit. ""
// when nothing tells.
func describeUnknown(t importTree) string {
	var kn5, carData, skins, apps, extension, cmPresets bool
	budget := maxFindEntries
	var walk func(dir string, depth int)
	walk = func(dir string, depth int) {
		entries := t.list(dir)
		budget -= len(entries)
		for _, e := range entries {
			l := strings.ToLower(e.name)
			p := joinItemPath(dir, e.name)
			switch {
			case e.regular && strings.HasSuffix(l, ".kn5"):
				kn5 = true
			case e.regular && (l == "data.acd" || (l == "car.ini" && strings.EqualFold(path.Base(dir), "data"))):
				carData = true
			case e.regular && strings.HasSuffix(l, ".cmpreset"):
				cmPresets = true
			case e.dir && l == "skins":
				skins = true
			case e.dir && l == "apps" && slices.ContainsFunc(t.list(p), func(x treeEntry) bool {
				return x.dir && (strings.EqualFold(x.name, "lua") || strings.EqualFold(x.name, "python"))
			}):
				apps = true
			case e.dir && l == "extension":
				extension = true
			case e.dir && l == "content manager":
				cmPresets = true
			}
			if e.dir && depth < maxFindDepth && budget > 0 && !strings.HasPrefix(e.name, ".") && e.name != "__MACOSX" {
				walk(p, depth+1)
			}
		}
	}
	walk("", 0)
	switch {
	case carData && !kn5:
		return "It holds a car's data but not its model (.kn5): it is an update for a car. Copy it over that car's folder, then convert the car."
	case kn5:
		return "It holds an Assetto Corsa model (.kn5) without what makes it a car (data/ or data.acd) or a circuit (ui/ui_track.json): it may be cut short, or need another download."
	case skins:
		return "It holds liveries (skins/) but no car: copy its skins folder into the car's folder, then convert the car."
	case apps:
		return "It is an Assetto Corsa app (apps/), which runs in Assetto Corsa only: there is no circuit or car in it."
	case extension:
		return "It is an add-on for an Assetto Corsa extension (extension/), which runs in Assetto Corsa only: there is no circuit or car in it."
	case cmPresets:
		return "It holds Content Manager presets, which LibreCorsa doesn't use: there is no circuit or car in it."
	}
	return ""
}

var (
	// A Speed Dreams (TORCS) track file: <params name="…" type="trackdef" …>
	sdTrackdef = regexp.MustCompile(`(?is)<params\b[^>]*\btype\s*=\s*["']trackdef["']`)
	// A Speed Dreams car file: <section name="Car">
	sdCarSection = regexp.MustCompile(`(?is)<section\b[^>]*\bname\s*=\s*["']Car["']`)
)

// readDir lists a folder of root by name, as os.ReadDir does (a folder's own order differs by file system); nil when it
// can't be read
func readDir(root *os.Root, name string) []fs.DirEntry {
	d, err := root.Open(name)
	if err != nil {
		return nil
	}
	defer d.Close()
	info, err := d.Stat()
	if err != nil || !info.IsDir() {
		return nil
	}
	entries, _ := d.ReadDir(4096)
	slices.SortFunc(entries, func(a, b fs.DirEntry) int { return strings.Compare(a.Name(), b.Name()) })
	return entries
}

// readHead reads up to n bytes of a file of root (nothing for a link or another kind of file)
func readHead(root *os.Root, name string, n int64) []byte {
	info, err := root.Lstat(name)
	if err != nil || !info.Mode().IsRegular() {
		return nil
	}
	f, err := root.Open(name)
	if err != nil {
		return nil
	}
	defer f.Close()
	b, _ := io.ReadAll(io.LimitReader(f, n))
	return b
}

// archiveScanner reads the archives of the import folder in the background, and remembers what each holds while it
// keeps its size and time. Reading a directory is quick; an archive inside an archive has to be unpacked (into a
// private folder, then removed) to be read, which can take a while, so the list doesn't wait for it.
type archiveScanner struct {
	importDir string
	// tmpDir makes a private folder to unpack an archive found inside an archive into
	tmpDir func() (string, error)

	ctx    context.Context
	cancel context.CancelFunc
	// slots: archives read at once
	slots chan struct{}

	mu    sync.Mutex
	scans map[string]*archiveScan
}

// archiveScan is what one archive holds, once done is closed
type archiveScan struct {
	done    chan struct{}
	items   []importItem
	problem string
	// used: asked for by the latest list (one that isn't is forgotten)
	used bool
}

func newArchiveScanner(importDir string, tmpDir func() (string, error)) *archiveScanner {
	ctx, cancel := context.WithCancel(context.Background())
	return &archiveScanner{importDir: importDir, tmpDir: tmpDir, ctx: ctx, cancel: cancel, slots: make(chan struct{}, 2), scans: map[string]*archiveScan{}}
}

// Close stops the archives being read
func (sc *archiveScanner) Close() { sc.cancel() }

// scan is what the archive at rel (in the import folder) holds, read now or remembered, or nil when it isn't read by
// the deadline (it goes on reading)
func (sc *archiveScanner) scan(rel string, info fs.FileInfo, format archiveFormat, deadline time.Time) *archiveScan {
	key := fmt.Sprintf("%s\x00%d\x00%d\x00%s", rel, info.Size(), info.ModTime().UnixNano(), format)
	sc.mu.Lock()
	s, ok := sc.scans[key]
	if !ok {
		s = &archiveScan{done: make(chan struct{})}
		sc.scans[key] = s
		go sc.run(s, rel, format)
	}
	s.used = true
	sc.mu.Unlock()
	wait := time.Until(deadline)
	if wait < 0 {
		wait = 0
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-s.done:
		return s
	case <-timer.C:
		return nil
	}
}

// forgetUnused forgets the archives the latest list didn't ask for (taken out, or changed) once read
func (sc *archiveScanner) forgetUnused() {
	sc.mu.Lock()
	defer sc.mu.Unlock()
	for key, s := range sc.scans {
		select {
		case <-s.done:
			if !s.used {
				delete(sc.scans, key)
			}
		default:
		}
		s.used = false
	}
}

func (sc *archiveScanner) run(s *archiveScan, rel string, format archiveFormat) {
	defer close(s.done)
	select {
	case sc.slots <- struct{}{}:
		defer func() { <-sc.slots }()
	case <-sc.ctx.Done():
		s.problem = "the launcher is closing"
		return
	}
	root, err := os.OpenRoot(sc.importDir)
	if err != nil {
		s.problem = err.Error()
		return
	}
	defer root.Close()
	items, err := sc.look(root, rel, format, 0)
	s.items = items
	if err != nil {
		s.problem = err.Error()
	}
}

// maxArchiveDepth is how many archives deep a circuit or a car is looked for (an archive in an archive in an archive)
const maxArchiveDepth = 3

// look reads the archive name in root, and those inside it, for circuits and cars
func (sc *archiveScanner) look(root *os.Root, name string, format archiveFormat, depth int) ([]importItem, error) {
	a, err := openArchive(root, name, format)
	if err != nil {
		return nil, err
	}
	defer a.Close()
	if a.encrypted {
		return nil, errArchiveEncrypted
	}
	if a.unsafe != "" {
		return nil, fmt.Errorf("%w (%s)", errArchiveUnsafe, a.unsafe)
	}
	tree := newArchiveTree(a)
	items, inner := findItems(tree, archiveBase(name))
	// The download itself (not one inside it) with nothing to convert in it: what it holds instead, when that tells
	describe := func(items []importItem, problem error) ([]importItem, error) {
		if depth == 0 && len(items) == 0 && problem == nil {
			if what := describeUnknown(tree); what != "" {
				problem = errors.New(what)
			}
		}
		return items, problem
	}
	if depth+1 >= maxArchiveDepth || len(inner) == 0 || sc.tmpDir == nil {
		return describe(items, nil)
	}
	var problem error
	for _, rel := range inner {
		if sc.ctx.Err() != nil {
			return items, nil
		}
		found, err := sc.lookInside(a, tree.files[rel], depth)
		for _, it := range found {
			it.Path = joinItemPath(rel, it.Path)
			items = append(items, it)
		}
		if err != nil && problem == nil {
			problem = fmt.Errorf("%w (in %s)", err, path.Base(rel))
		}
	}
	return describe(items, problem)
}

// lookInside unpacks one archive found inside a (into a private folder, removed afterwards) and reads it
func (sc *archiveScanner) lookInside(a *archive, e archiveMember, depth int) ([]importItem, error) {
	if e.size > maxNestedArchive {
		return nil, errArchiveTooBig
	}
	dir, err := sc.tmpDir()
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	tmp, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer tmp.Close()
	inner := path.Base(e.path)
	w := newUnpackWriter(min(maxNestedArchive, a.unpackLimit()), nil, nil)
	if err := a.unpack(sc.ctx, tmp, func(x archiveMember) (string, bool) { return inner, x.index == e.index }, w); err != nil {
		return nil, err
	}
	format := sniffArchive(readHead(tmp, inner, 8))
	if format == "" {
		return nil, nil
	}
	return sc.look(tmp, inner, format, depth+1)
}

// sentence makes a reason a sentence for the panel: its first letter up, a full stop at its end
func sentence(reason string) string {
	s := strings.TrimSpace(reason)
	if s == "" {
		return s
	}
	r, size := utf8.DecodeRuneInString(s)
	s = string(unicode.ToUpper(r)) + s[size:]
	if !strings.HasSuffix(s, ".") {
		s += "."
	}
	return s
}

// maxImportEntries bounds the walk through a folder before it is converted
const maxImportEntries = 200000

// errLinkInImport is a folder that holds a link: the converter reads files by their paths, so a link could hand it
// a file from anywhere on the computer
var errLinkInImport = errors.New("holds a link")

// checkImportTree walks a folder of the import folder before it is converted: everything in it must be a plain file
// or folder (no link, device or pipe), and there is a limit to how many
func checkImportTree(root *os.Root, name string) error {
	sub, err := root.OpenRoot(name)
	if err != nil {
		return err
	}
	defer sub.Close()
	count := 0
	return fs.WalkDir(sub.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		count++
		if count > maxImportEntries {
			return fmt.Errorf("holds more than %d files and folders", maxImportEntries)
		}
		if d.Type()&fs.ModeSymlink != 0 {
			return fmt.Errorf("%w (%s): copy the files themselves", errLinkInImport, p)
		}
		if !d.IsDir() && !d.Type().IsRegular() {
			return fmt.Errorf("holds %s, which is not a file", p)
		}
		return nil
	})
}

// converterInfo is a release's converter (converter/converter.json, written by launcher/converter/build.mjs)
type converterInfo struct {
	Dir       string   `json:"-"`
	Format    int      `json:"format"`
	Version   string   `json:"version"`
	ModTool   string   `json:"modTool"`
	Importers []string `json:"importers"`
	Python    struct {
		Version      string   `json:"version"`
		Requirements []string `json:"requirements"`
	} `json:"python"`
	// Work are the folders the converters build in before packaging; their folders are removed after a conversion
	Work []string `json:"work"`
	// requirementsHash sums the requirements files, so the toolchain fetches the packages again when they change
	requirementsHash string
}

var (
	importerName  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,40}$`)
	pythonVersion = regexp.MustCompile(`^3\.[0-9]{1,2}(\.[0-9]{1,3})?$`)
)

// loadConverter reads and checks a converter folder: its manifest, and that the files it names are in it
func loadConverter(dir string) (*converterInfo, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	b, err := root.ReadFile("converter.json")
	if err != nil {
		return nil, err
	}
	var c converterInfo
	dec := json.NewDecoder(bytes.NewReader(b))
	if err := dec.Decode(&c); err != nil {
		return nil, fmt.Errorf("converter.json: %w", err)
	}
	if c.Format != 1 {
		return nil, fmt.Errorf("converter.json: format %d, this launcher reads 1", c.Format)
	}
	if !isSafeModPath(c.ModTool) || !strings.HasSuffix(c.ModTool, ".mjs") {
		return nil, fmt.Errorf("converter.json: modTool %q", c.ModTool)
	}
	if info, err := root.Stat(c.ModTool); err != nil || !info.Mode().IsRegular() {
		return nil, fmt.Errorf("converter.json names %s, which isn't there", c.ModTool)
	}
	for _, name := range c.Importers {
		if !importerName.MatchString(name) {
			return nil, fmt.Errorf("converter.json: importer %q", name)
		}
	}
	if !pythonVersion.MatchString(c.Python.Version) {
		return nil, fmt.Errorf("converter.json: python %q", c.Python.Version)
	}
	h := sha256.New()
	for _, req := range c.Python.Requirements {
		if !isSafeModPath(req) || !strings.HasSuffix(req, ".txt") {
			return nil, fmt.Errorf("converter.json: requirements %q", req)
		}
		data, err := root.ReadFile(req)
		if err != nil {
			return nil, fmt.Errorf("converter.json names %s: %w", req, err)
		}
		fmt.Fprintf(h, "%s\t%x\n", req, sha256.Sum256(data))
	}
	c.requirementsHash = hex.EncodeToString(h.Sum(nil))
	for _, w := range c.Work {
		if !isSafeModPath(w) {
			return nil, fmt.Errorf("converter.json: work %q", w)
		}
	}
	c.Dir, err = filepath.Abs(dir)
	return &c, err
}

// clearWork removes what the converters left in their working folders (a conversion that was stopped, or failed
// before it packaged): every folder in them, through os.Root so nothing outside is touched. Their files (the empty
// circuit list) stay.
func (c *converterInfo) clearWork() {
	root, err := os.OpenRoot(c.Dir)
	if err != nil {
		return
	}
	defer root.Close()
	for _, w := range c.Work {
		for _, e := range readDir(root, w) {
			if e.IsDir() && e.Type()&fs.ModeSymlink == 0 {
				root.RemoveAll(w + "/" + e.Name())
			}
		}
	}
}
