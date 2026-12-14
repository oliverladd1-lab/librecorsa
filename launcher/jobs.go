package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// The converter's jobs: setting up the toolchain, or converting one folder of the import folder into a mod package.
// One runs at a time; the Mods panel starts it and polls its status. A job's programs run with a fixed argv (never
// through a shell), in the converter's folder, with an environment of their own, and their output goes only to the
// job's log.

// errBusy is a job asked for while one runs
var errBusy = errors.New("a conversion or download is already running")

type jobState string

const (
	jobRunning   jobState = "running"
	jobDone      jobState = "done"
	jobFailed    jobState = "failed"
	jobCancelled jobState = "cancelled"
)

// jobStatus is what the Mods panel polls (`GET /__launcher/convert`)
type jobStatus struct {
	ID     int      `json:"id"`
	Type   string   `json:"type"` // "toolchain", "convert" or "test"
	State  jobState `json:"state"`
	Folder string   `json:"folder,omitempty"`
	Kind   string   `json:"kind,omitempty"`
	// Step is what it is doing: "uv", "node" (downloading), "python" (uv fetching Python and the packages), "convert"
	Step      string `json:"step,omitempty"`
	Done      int64  `json:"done,omitempty"`
	Total     int64  `json:"total,omitempty"`
	StartedAt int64  `json:"startedAt"`
	EndedAt   int64  `json:"endedAt,omitempty"`
	Error     string `json:"error,omitempty"`
	// Log is the tail of the programs' output; LogLines counts every line
	Log      []string `json:"log"`
	LogLines int      `json:"logLines"`
	// Packages are the mod packages the conversion wrote or changed, with their credits and licences
	Packages []convertedPackage `json:"packages,omitempty"`
	// Problems are the package check's failures; Notes the lines of the log about the source's licence
	Problems []string `json:"problems,omitempty"`
	Notes    []string `json:"notes,omitempty"`

	// Item is the converted item's path in the folder ("" for the folder itself, or when it converts all it holds)
	Item string `json:"item,omitempty"`
	// Lines is the racing-line mode a conversion with a circuit in it runs ("quick", "good", "best")
	Lines string `json:"lines,omitempty"`
	// Steps are what the job did and does, in order: the launcher's own (by ID: "unpack", "copy", "convert",
	// "check") and the converter's (its `==> <step>` lines, by title), each "running", "done", "failed" or
	// "cancelled"
	Steps []jobStep `json:"steps,omitempty"`
	// Progress is the converter's last `progress: <n>% <what>` line in the running step
	Progress *jobProgress `json:"progress,omitempty"`
	// Warnings are the converter's `warning: <sentence>` lines
	Warnings []string `json:"warnings,omitempty"`
	// Summary is the converter's `done: <summary>` line; Reason its `failed: <reason>` line on a failure, which Error
	// then carries too (the plain reason, for a page that shows Error only)
	Summary string `json:"summary,omitempty"`
	Reason  string `json:"reason,omitempty"`
	// Package is the installed package a test drives (`mod-tool test`), and Results what it found, a sentence each
	// (its `result:` lines), its Problems its `problem:` lines
	Package string   `json:"package,omitempty"`
	Results []string `json:"results,omitempty"`
}

type jobStep struct {
	ID    string `json:"id,omitempty"`
	Title string `json:"title,omitempty"`
	// Name is what the launcher's step works on: the item's folder name
	Name  string `json:"name,omitempty"`
	State string `json:"state"`
}

type jobProgress struct {
	Percent float64 `json:"percent"`
	What    string  `json:"what,omitempty"`
}

const (
	stepRunning   = "running"
	stepDone      = "done"
	stepFailed    = "failed"
	stepCancelled = "cancelled"
)

// startStep ends the running step (done) and starts another. The converter's first step takes the place of the
// launcher's own "convert", which stands for the converter only while it says nothing of its own steps.
func (s *jobStatus) startStep(step jobStep) {
	s.endStep(stepDone)
	if step.ID == "" && len(s.Steps) > 0 {
		if last := s.Steps[len(s.Steps)-1]; last.ID == "convert" {
			s.Steps = s.Steps[:len(s.Steps)-1]
		}
	}
	step.State = stepRunning
	s.Steps = append(s.Steps, step)
	if len(s.Steps) > maxSteps {
		s.Steps = slices.Delete(s.Steps, 0, len(s.Steps)-maxSteps)
	}
	s.Progress = nil
}

// endStep ends the running step, if there is one
func (s *jobStatus) endStep(state string) {
	if n := len(s.Steps); n > 0 && s.Steps[n-1].State == stepRunning {
		s.Steps[n-1].State = state
	}
}

// maxSteps and maxWarnings bound what a chatty converter fills the status with
const (
	maxSteps    = 60
	maxWarnings = 40
)

type job struct {
	status jobStatus
	log    *ringLog
	cancel context.CancelFunc
	done   chan struct{}
}

// jobs runs the converter's jobs for one launcher
type jobs struct {
	importDir string
	modsDir   string
	conv      *converterInfo // nil: the release has no converter
	tc        *toolchain
	// scanner reads the archives in the import folder
	scanner *archiveScanner
	// site is the launcher's own address (http://127.0.0.1:<port>), which serves the site's mirror: the converter reads
	// hosted files it needs from it (RISE Motordrome's track data for a car's wheel-force fit), never from a copy of its
	// own. Empty: none passed on
	site string

	mu       sync.Mutex
	last     *job
	next     int
	peekOnce sync.Once
}

func newJobs(importDir, modsDir string, conv *converterInfo, tc *toolchain) *jobs {
	js := &jobs{importDir: importDir, modsDir: modsDir, conv: conv, tc: tc}
	js.scanner = newArchiveScanner(importDir, js.peekDir)
	return js
}

// peekDir makes a private folder in the toolchain's folder (this user's alone, on a disk with room) to unpack an
// archive found inside an archive into, to be read. What an earlier launcher left there goes the first time.
func (js *jobs) peekDir() (string, error) {
	if err := js.tc.makeDir(); err != nil {
		return "", err
	}
	base := filepath.Join(js.tc.dir, "peek")
	js.peekOnce.Do(func() { os.RemoveAll(base) })
	if err := os.MkdirAll(base, 0o700); err != nil {
		return "", err
	}
	return os.MkdirTemp(base, "scan-*")
}

// status is the running or last job's status (nil before the first)
func (js *jobs) status() *jobStatus {
	js.mu.Lock()
	defer js.mu.Unlock()
	return js.statusLocked()
}

// statusLocked is status, with js.mu held
func (js *jobs) statusLocked() *jobStatus {
	if js.last == nil {
		return nil
	}
	s := js.last.status
	s.Log, s.LogLines = js.last.log.tail(logTail)
	if s.Log == nil {
		// An empty list, not null, for the panel
		s.Log = []string{}
	}
	s.Packages = slices.Clone(s.Packages)
	s.Steps = slices.Clone(s.Steps)
	s.Warnings = slices.Clone(s.Warnings)
	if s.Progress != nil {
		p := *s.Progress
		s.Progress = &p
	}
	return &s
}

// logTail is how many of the log's last lines a status carries
const logTail = 200

// start begins a job unless one runs: work runs in the background with a context the job's cancel ends
func (js *jobs) start(typ, folder, kind string, work func(ctx context.Context, j *job) error) (*jobStatus, error) {
	js.mu.Lock()
	if js.last != nil && js.last.status.State == jobRunning {
		js.mu.Unlock()
		return nil, errBusy
	}
	js.next++
	ctx, cancel := context.WithTimeout(context.Background(), maxJobTime)
	j := &job{
		status: jobStatus{ID: js.next, Type: typ, State: jobRunning, Folder: folder, Kind: kind, StartedAt: time.Now().UnixMilli()},
		log:    newRingLog(2000),
		cancel: cancel,
		done:   make(chan struct{}),
	}
	js.last = j
	// Its status as started, before the work can end it: the answer to the start says "running" whatever happens next,
	// so the panel watches it and shows how it ended
	started := js.statusLocked()
	js.mu.Unlock()

	go func() {
		defer close(j.done)
		defer cancel()
		err := work(ctx, j)
		js.mu.Lock()
		defer js.mu.Unlock()
		j.status.EndedAt = time.Now().UnixMilli()
		j.status.Progress = nil
		switch {
		case err == nil:
			j.status.State = jobDone
			j.status.endStep(stepDone)
		case errors.Is(ctx.Err(), context.Canceled):
			j.status.State = jobCancelled
			j.status.endStep(stepCancelled)
		default:
			j.status.State = jobFailed
			j.status.endStep(stepFailed)
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				err = fmt.Errorf("it ran for %s, the longest a conversion may take, and was stopped: nothing was made. Details shows the step it was on", strings.TrimSuffix(strings.TrimSuffix(maxJobTime.String(), "0s"), "0m"))
			}
			j.status.Error = err.Error()
		}
	}()
	return started, nil
}

// running reports whether a job runs
func (js *jobs) running() bool {
	js.mu.Lock()
	defer js.mu.Unlock()
	return js.last != nil && js.last.status.State == jobRunning
}

// maxJobTime bounds a job: a large circuit's conversion, racing lines included, takes minutes, not hours
const maxJobTime = 3 * time.Hour

// cancelRunning stops the running job (its programs and theirs); false when none runs
func (js *jobs) cancelRunning() bool {
	js.mu.Lock()
	j := js.last
	running := j != nil && j.status.State == jobRunning
	js.mu.Unlock()
	if !running {
		return false
	}
	j.cancel()
	return true
}

// Close stops a running job and the archives being read, and waits a little for the job's programs to go
func (js *jobs) Close() {
	js.scanner.Close()
	js.mu.Lock()
	j := js.last
	js.mu.Unlock()
	if j == nil {
		return
	}
	j.cancel()
	select {
	case <-j.done:
	case <-time.After(killGrace + 2*time.Second):
	}
}

func (js *jobs) update(j *job, f func(s *jobStatus)) {
	js.mu.Lock()
	f(&j.status)
	js.mu.Unlock()
}

// startToolchain downloads uv and Node, and has uv fetch Python and the converters' packages.
// When repair is true, toolchain.json, python/, and uv-cache/ are cleared first for a clean reinstall.
func (js *jobs) startToolchain(repair bool) (*jobStatus, error) {
	if js.conv == nil {
		return nil, errNoConverter
	}
	if !js.tc.ok {
		return nil, errUnsupported
	}
	return js.start("toolchain", "", "", func(ctx context.Context, j *job) error {
		if repair {
			j.log.add("Clearing existing Python installation and uv cache before reinstalling.")
			if err := js.tc.clearPythonState(); err != nil {
				return err
			}
		}
		for _, p := range []pinnedFile{js.tc.pins.UV, js.tc.pins.Node} {
			js.update(j, func(s *jobStatus) { s.Step, s.Done, s.Total = p.Name, 0, p.Size })
			j.log.add(fmt.Sprintf("%s %s: %s (SHA-256 %s)", p.Name, p.Version, p.URL, p.SHA256))
			err := js.tc.install(ctx, p, func(done int64) { js.update(j, func(s *jobStatus) { s.Done = done }) })
			if err != nil {
				return err
			}
			j.log.add(fmt.Sprintf("%s %s: verified and installed in %s", p.Name, p.Version, js.tc.componentDir(p)))
		}
		js.update(j, func(s *jobStatus) { s.Step, s.Done, s.Total = "python", 0, 0 })
		uv := js.tc.uvPath()
		env := js.programEnv()
		python := js.conv.Python.Version
		// Only into the toolchain folder: no `python3.14` on the player's PATH, nothing in the Windows registry
		if err := js.runTool(ctx, j.log, env, uv, "python", "install", "--no-bin", "--no-registry", python); err != nil {
			return fmt.Errorf("uv python install %s: %w", python, err)
		}
		// The converters' packages, fetched into uv's cache the way runPython (scripts/mods/lib/toolchain.ts) asks for
		// them, so the first conversion finds them there
		for _, req := range js.conv.Python.Requirements {
			argv := []string{uv, "run", "--python", python, "--no-project", "--with-requirements", req, "python", "-c", "pass"}
			if err := js.runTool(ctx, j.log, env, argv...); err != nil {
				return fmt.Errorf("the packages in %s: %w", req, err)
			}
		}
		if err := js.tc.markReady(js.conv); err != nil {
			return err
		}
		j.log.add("The converter is ready.")
		return nil
	})
}

var (
	errNoConverter  = errors.New("this launcher has no converter (converter/ beside it)")
	errUnsupported  = errors.New("the converter's downloads aren't available for this computer's system")
	errNotReady     = errors.New("the converter's tools aren't downloaded yet")
	errNoImporter   = errors.New("this folder isn't one the converter knows")
	errBadImportArg = errors.New("not a folder in the import folder")
	errNoItem       = errors.New("that circuit or car isn't in it any more")
	errScanning     = errors.New("the launcher is still looking inside it: try again in a moment")
	errBadLines     = errors.New(`the racing lines are "quick", "good" or "best"`)
	errBadPackage   = errors.New("not a package in the mods folder")
)

// startTest drives an installed package with the mod tool's checks (`mod-tool test <mods>/<id>`: its cars on a pad,
// their sound's level, an AI lap of each circuit), the result in plain words. It reads the package and writes nothing
func (js *jobs) startTest(id string) (*jobStatus, error) {
	if js.conv == nil {
		return nil, errNoConverter
	}
	if js.running() {
		return nil, errBusy
	}
	if !packageIDPattern.MatchString(id) {
		return nil, errBadPackage
	}
	root, err := os.OpenRoot(js.modsDir)
	if err != nil {
		return nil, errBadPackage
	}
	info, err := root.Lstat(id)
	manifest, merr := root.Lstat(filepath.Join(id, "mod.json"))
	root.Close()
	if err != nil || merr != nil || !info.IsDir() || info.Mode()&fs.ModeSymlink != 0 || !manifest.Mode().IsRegular() {
		return nil, errBadPackage
	}
	if !js.tc.ready(js.conv) {
		return nil, errNotReady
	}
	return js.start("test", "", "", func(ctx context.Context, j *job) error {
		js.update(j, func(s *jobStatus) {
			s.Package = id
			s.Step = "test"
		})
		modTool := filepath.Join(js.conv.Dir, filepath.FromSlash(js.conv.ModTool))
		j.log.setHook(js.converterLines(j))
		runErr := js.runTool(ctx, j.log, js.programEnv(), js.tc.nodePath(), modTool, "test", filepath.Join(js.modsDir, id))
		j.log.setHook(nil)
		switch {
		case ctx.Err() != nil:
			return ctx.Err()
		case runErr != nil:
			lines, _ := j.log.tail(j.log.max)
			return js.failure(j, lines, runErr)
		}
		return nil
	})
}

// The racing lines a circuit's conversion works out for the AI (`{ "lines" }`): how long it searches for them. A
// circuit always gets a line the AI drives; the search makes it a fast one.
const (
	// linesQuick: no search, the minimum-curvature line (about a minute a circuit; the AI clearly slower)
	linesQuick = "quick"
	// linesGood: the light search, one sweep a line (a few minutes a layout). A page that names no mode gets it, as
	// every launcher before the modes did
	linesGood = "good"
	// linesBest: the full search, as the game's own circuits get (a few times longer)
	linesBest = "best"
)

// lineFlags are the mod tool's options for a racing-line mode, for the importers that make circuits (none for a car)
func lineFlags(kind, lines string) []string {
	if kind != kindACTrack && kind != kindSDTrack && kind != kindBlenderTrack {
		return nil
	}
	switch lines {
	case linesQuick:
		return []string{"--no-line-opt"}
	case linesBest:
		return []string{"--best-lines"}
	}
	return nil
}

// convertWait is how long a conversion's start waits for an archive to be read
const convertWait = 15 * time.Second

// startConvert converts what an entry of the import folder (named as listed) holds into packages in the mods folder:
// the item at itemPath when hasItem, else every item in it, one after another. The entry is checked here; each item is
// then copied (its plain files and folders only, through os.Root) or unpacked into a folder of the launcher's own
// that no one else can write to, and the copy is converted: what is in the import folder can change while the
// converter runs, minutes later, without reaching it.
func (js *jobs) startConvert(name, itemPath string, hasItem bool, lines string) (*jobStatus, error) {
	if js.conv == nil {
		return nil, errNoConverter
	}
	if lines == "" {
		lines = linesGood
	}
	if lines != linesQuick && lines != linesGood && lines != linesBest {
		return nil, errBadLines
	}
	// A second press while one runs is told so, before anything else about it (the toolchain may be downloading)
	if js.running() {
		return nil, errBusy
	}
	if !validImportName(name) {
		return nil, errBadImportArg
	}
	root, err := os.OpenRoot(js.importDir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	info, err := root.Lstat(name)
	if err != nil || info.Mode()&fs.ModeSymlink != 0 || !(info.IsDir() || info.Mode().IsRegular()) {
		return nil, errBadImportArg
	}
	if info.Mode().IsRegular() && sniffArchive(readHead(root, name, 8)) == "" && !(strings.EqualFold(filepath.Ext(name), ".glb")) {
		return nil, errBadImportArg
	}
	entry := detectImport(root, name, js.conv.Importers, js.scanner, time.Now().Add(convertWait))
	if entry.Scanning {
		return nil, errScanning
	}
	items := entry.Items
	if hasItem {
		i := slices.IndexFunc(items, func(it importItem) bool { return it.Path == itemPath })
		if i < 0 {
			return nil, errNoItem
		}
		items = items[i : i+1]
	}
	if len(items) == 0 {
		if entry.Problem != "" {
			return nil, fmt.Errorf("%s: %s", name, entry.Problem)
		}
		return nil, errNoImporter
	}
	for _, it := range items {
		if !it.Available {
			return nil, errNoImporter
		}
		// A folder on disk is converted from a copy, which a link inside it could fill from anywhere
		if !it.InArchive && info.IsDir() {
			if err := checkImportTree(root, joinItemPath(name, it.Path)); err != nil {
				return nil, fmt.Errorf("%s %w", joinItemPath(name, it.Path), err)
			}
		}
	}
	if !js.tc.ready(js.conv) {
		return nil, errNotReady
	}
	kind := items[0].Kind
	return js.start("convert", name, kind, func(ctx context.Context, j *job) error {
		circuits := slices.ContainsFunc(items, func(it importItem) bool { return lineFlags(it.Kind, linesQuick) != nil })
		js.update(j, func(s *jobStatus) {
			if hasItem {
				s.Item = itemPath
			}
			if circuits {
				s.Lines = lines
			}
		})
		for _, it := range items {
			if err := js.convertItem(ctx, j, name, it, lines); err != nil {
				return err
			}
		}
		return nil
	})
}

// convertItem stages one item, converts it with the mod tool and checks what it wrote
func (js *jobs) convertItem(ctx context.Context, j *job, name string, it importItem, lineMode string) error {
	stepID := "copy"
	if it.InArchive {
		stepID = "unpack"
	}
	js.update(j, func(s *jobStatus) {
		s.Step, s.Done, s.Total = stepID, 0, 0
		s.startStep(jobStep{ID: stepID, Name: it.Name})
	})
	staged, cleanup, err := js.stageItem(ctx, j, name, it)
	if err != nil {
		return err
	}
	defer cleanup()
	source := staged
	if it.file != "" {
		source = filepath.Join(staged, filepath.FromSlash(it.file))
	}

	js.update(j, func(s *jobStatus) {
		s.Step, s.Done, s.Total = "convert", 0, 0
		s.startStep(jobStep{ID: "convert", Name: it.Name})
	})
	// What a stopped conversion left, before and after
	js.conv.clearWork()
	defer js.conv.clearWork()
	before := snapshotPackages(js.modsDir)
	modTool := filepath.Join(js.conv.Dir, filepath.FromSlash(js.conv.ModTool))
	env := js.programEnv()
	j.log.setHook(js.converterLines(j))
	argv := append([]string{js.tc.nodePath(), modTool, "import", it.Kind, source, "--out", js.modsDir}, lineFlags(it.Kind, lineMode)...)
	runErr := js.runTool(ctx, j.log, env, argv...)
	j.log.setHook(nil)
	pkgs := changedPackages(js.modsDir, before)
	lines, _ := j.log.tail(j.log.max)
	notes := licenceLines(lines)
	// Each package written is checked as the game will take it (`mod-tool check`), whatever the importer said
	var problems []string
	if ctx.Err() == nil && len(pkgs) > 0 {
		js.update(j, func(s *jobStatus) {
			s.Step = "check"
			if runErr == nil {
				s.startStep(jobStep{ID: "check", Name: it.Name})
			}
		})
		for _, p := range pkgs {
			check := newRingLog(500)
			err := js.runTool(ctx, check, env, js.tc.nodePath(), modTool, "check", filepath.Join(js.modsDir, p.ID))
			out, _ := check.tail(check.max)
			for _, l := range out {
				j.log.add(l)
			}
			if found := checkProblems(out); len(found) > 0 {
				problems = append(problems, found...)
			} else if err != nil {
				problems = append(problems, fmt.Sprintf("%s: the check failed (%v)", p.ID, err))
			}
		}
	}
	js.update(j, func(s *jobStatus) {
		for _, p := range pkgs {
			if i := slices.IndexFunc(s.Packages, func(q convertedPackage) bool { return q.ID == p.ID }); i >= 0 {
				s.Packages[i] = p
			} else {
				s.Packages = append(s.Packages, p)
			}
		}
		s.Problems = capLines(append(s.Problems, problems...), 40)
		for _, n := range notes {
			if !slices.Contains(s.Notes, n) {
				s.Notes = append(s.Notes, n)
			}
		}
		s.Notes = capLines(s.Notes, 20)
	})
	switch {
	case ctx.Err() != nil:
		return ctx.Err()
	case runErr != nil:
		return js.failure(j, lines, runErr)
	case len(pkgs) == 0:
		return errors.New("the converter finished without writing a package")
	case len(problems) > 0:
		return errors.New("the package has problems: the game won't load what they touch")
	}
	return nil
}

// failure is why a conversion failed, in the player's words: the converter's own `failed:` line, else the last line
// of the log that reads as an error's message (a refusal, an exception's), never a traceback's frames
func (js *jobs) failure(j *job, lines []string, runErr error) error {
	js.mu.Lock()
	reason := j.status.Reason
	js.mu.Unlock()
	if reason == "" {
		reason = lastErrorLine(lines)
	}
	if reason == "" {
		return fmt.Errorf("the converter stopped with an error (%v): the details say where", runErr)
	}
	js.update(j, func(s *jobStatus) { s.Reason = reason })
	return errors.New(reason)
}

// The lines a converter writes for the player (docs/importing-mods.md, "What the converter prints"): its steps, its
// progress in the running step, its warnings, and its last word
var (
	stepLine     = regexp.MustCompile(`^\s*==>\s*(.+)$`)
	progressLine = regexp.MustCompile(`^\s*progress:\s*([0-9]{1,3}(?:\.[0-9]+)?)\s*%\s*(.*)$`)
	warningLine  = regexp.MustCompile(`^\s*warning:\s*(.+)$`)
	doneLine     = regexp.MustCompile(`^done:\s*(.+)$`)
	failedLine   = regexp.MustCompile(`^failed:\s*(.+)$`)
	// A test's findings (`mod-tool test`): what it found, and what fails it
	resultLine  = regexp.MustCompile(`^\s*result:\s*(.+)$`)
	problemLine = regexp.MustCompile(`^\s*problem:\s*(.+)$`)
	// An exception's last line (`ValueError: …`, `Error: …`) or a refusal, when there is no `failed:` line
	errorMessageLine = regexp.MustCompile(`^(?:[A-Za-z_][\w.]*(?:Error|Exception|Exit)|Error|refused):\s*(.+)$`)
)

// converterLines reads the converter's output as it comes, into the job's steps, progress, warnings and last word
func (js *jobs) converterLines(j *job) func(string) {
	return func(line string) {
		line = strings.TrimRight(line, " \t")
		switch {
		case stepLine.MatchString(line):
			title := strings.TrimSpace(stepLine.FindStringSubmatch(line)[1])
			js.update(j, func(s *jobStatus) { s.startStep(jobStep{Title: title}) })
		case progressLine.MatchString(line):
			m := progressLine.FindStringSubmatch(line)
			var pct float64
			fmt.Sscan(m[1], &pct)
			p := &jobProgress{Percent: min(100, max(0, pct)), What: strings.TrimSpace(m[2])}
			js.update(j, func(s *jobStatus) { s.Progress = p })
		case warningLine.MatchString(line):
			w := strings.TrimSpace(warningLine.FindStringSubmatch(line)[1])
			js.update(j, func(s *jobStatus) {
				if !slices.Contains(s.Warnings, w) && len(s.Warnings) < maxWarnings {
					s.Warnings = append(s.Warnings, w)
				}
			})
		case doneLine.MatchString(line):
			sum := strings.TrimSpace(doneLine.FindStringSubmatch(line)[1])
			js.update(j, func(s *jobStatus) { s.Summary = sum })
		case failedLine.MatchString(line):
			reason := strings.TrimSpace(failedLine.FindStringSubmatch(line)[1])
			js.update(j, func(s *jobStatus) { s.Reason = reason })
		case resultLine.MatchString(line):
			r := strings.TrimSpace(resultLine.FindStringSubmatch(line)[1])
			js.update(j, func(s *jobStatus) {
				if len(s.Results) < maxWarnings {
					s.Results = append(s.Results, r)
				}
			})
		case problemLine.MatchString(line):
			p := strings.TrimSpace(problemLine.FindStringSubmatch(line)[1])
			js.update(j, func(s *jobStatus) {
				if !slices.Contains(s.Problems, p) && len(s.Problems) < maxWarnings {
					s.Problems = append(s.Problems, p)
				}
			})
		}
	}
}

// lastErrorLine is the last line of a log that reads as an error's message: a `failed:` line, a refusal, or an
// exception's last line (its message, without its type)
func lastErrorLine(lines []string) string {
	for i := len(lines) - 1; i >= 0; i-- {
		l := strings.TrimSpace(lines[i])
		if m := failedLine.FindStringSubmatch(l); m != nil {
			return strings.TrimSpace(m[1])
		}
		if m := errorMessageLine.FindStringSubmatch(l); m != nil {
			if strings.HasPrefix(l, "refused:") {
				return l
			}
			return strings.TrimSpace(m[1])
		}
	}
	return ""
}

// stagingDir holds the copies of what is converted, in the toolchain's folder (this user's alone, and on a disk with
// room: a circuit can be gigabytes, more than a temporary folder held in memory may take)
func (js *jobs) stagingDir() string { return filepath.Join(js.tc.dir, "staging") }

// newStaging makes a new private folder in the staging folder, and returns it and what removes it. What an earlier
// launcher left there (one that stopped mid-copy) goes first.
func (js *jobs) newStaging() (string, func(), error) {
	if err := js.tc.makeDir(); err != nil {
		return "", nil, err
	}
	base := js.stagingDir()
	os.RemoveAll(base)
	if err := os.Mkdir(base, 0o700); err != nil {
		return "", nil, err
	}
	// MkdirTemp makes it 0700
	dir, err := os.MkdirTemp(base, "import-*")
	if err != nil {
		return "", nil, err
	}
	return dir, func() { os.RemoveAll(dir) }, nil
}

// stageItem copies or unpacks one item of the import folder's entry name into a new private folder, as <that
// folder>/<item name>, and returns the item's folder there and what removes it all. The text files met on the way
// down to it (a readme beside the car's folder, in the archive it came in) are copied into it, so the converter
// reads what its author wrote about it. It is recognised again in the copy, which is what is converted.
func (js *jobs) stageItem(ctx context.Context, j *job, name string, it importItem) (string, func(), error) {
	dir, cleanup, err := js.newStaging()
	if err != nil {
		return "", nil, err
	}
	fail := func(err error) (string, func(), error) {
		cleanup()
		return "", nil, err
	}
	src, err := os.OpenRoot(js.importDir)
	if err != nil {
		return fail(err)
	}
	defer src.Close()
	dest, err := os.OpenRoot(dir)
	if err != nil {
		return fail(err)
	}
	defer dest.Close()
	folder := it.Name
	if !validImportName(folder) {
		folder = "item"
	}
	st := &stager{ctx: ctx, dest: dest, folder: folder}
	st.w = newUnpackWriter(maxUnpackBytes, func(n int64) {
		js.update(j, func(s *jobStatus) { s.Done = n - st.base })
	}, func(what string) {
		j.log.add("warning: left out " + what)
		js.update(j, func(s *jobStatus) {
			if w := "Left out " + what; !slices.Contains(s.Warnings, w) && len(s.Warnings) < maxWarnings {
				s.Warnings = append(s.Warnings, w)
			}
		})
	})
	st.total = func(n int64) {
		st.base = st.w.written
		js.update(j, func(s *jobStatus) { s.Done, s.Total = 0, n })
	}
	var segs []string
	if it.Path != "" {
		segs = strings.Split(it.Path, "/")
	}
	info, err := src.Lstat(name)
	switch {
	case err != nil:
		return fail(errNoItem)
	case info.Mode()&fs.ModeSymlink != 0:
		return fail(fmt.Errorf("%s %w", name, errLinkInImport))
	case info.IsDir():
		sub, err := src.OpenRoot(name)
		if err != nil {
			return fail(err)
		}
		defer sub.Close()
		err = st.fromDir(sub, segs)
		if err != nil {
			return fail(err)
		}
	case info.Mode().IsRegular():
		format := sniffArchive(readHead(src, name, 8))
		if format == "" {
			if it.Kind != kindSketchfabCar || !strings.EqualFold(filepath.Ext(name), ".glb") {
				return fail(errNoItem)
			}
			if err := st.fromGlbFile(src, name); err != nil {
				return fail(err)
			}
			break
		}
		a, err := openArchive(src, name, format)
		if err != nil {
			return fail(err)
		}
		st.w.limit = a.unpackLimit()
		err = st.fromArchive(a, segs)
		a.Close()
		if err != nil {
			return fail(err)
		}
	default:
		return fail(errNoItem)
	}
	st.writeTexts()
	staged := rootTree{dest}
	if kind, file := detectFolder(staged, folder); kind != it.Kind || file != it.file {
		if it.InArchive {
			return fail(fmt.Errorf("%s wasn't recognised once unpacked (as %s): it may be damaged", it.Name, kind))
		}
		return fail(fmt.Errorf("%s %w", it.Name, errChangedWhileCopied))
	}
	return filepath.Join(dir, folder), cleanup, nil
}

// fromGlbFile stages a standalone car model, its same-name settings, and nearby text notices without copying unrelated
// files from the import folder.
func (st *stager) fromGlbFile(src *os.Root, name string) error {
	glb, err := src.Lstat(name)
	if err != nil || !glb.Mode().IsRegular() {
		return errNoItem
	}
	settings := strings.TrimSuffix(name, filepath.Ext(name)) + ".json"
	var settingsInfo os.FileInfo
	if info, err := src.Lstat(settings); err == nil {
		if info.Mode()&fs.ModeSymlink != 0 {
			return fmt.Errorf("%s %w", settings, errLinkInImport)
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a plain settings file", settings)
		}
		settingsInfo = info
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	total := glb.Size()
	if settingsInfo != nil {
		total += settingsInfo.Size()
	}
	st.total(total)
	if err := st.dest.Mkdir(st.folder, 0o700); err != nil {
		return err
	}
	copyFile := func(source, target string, before os.FileInfo) error {
		current, err := src.Lstat(source)
		if err != nil || !current.Mode().IsRegular() || !os.SameFile(before, current) {
			return fmt.Errorf("%s %w", source, errChangedWhileCopied)
		}
		in, err := src.Open(source)
		if err != nil {
			return err
		}
		opened, statErr := in.Stat()
		if statErr != nil || !opened.Mode().IsRegular() || !os.SameFile(current, opened) {
			in.Close()
			return fmt.Errorf("%s %w", source, errChangedWhileCopied)
		}
		defer in.Close()
		return st.w.file(st.ctx, st.dest, st.folder+"/"+target, in)
	}
	if err := copyFile(name, filepath.Base(name), glb); err != nil {
		return err
	}
	if settingsInfo != nil {
		if err := copyFile(settings, filepath.Base(settings), settingsInfo); err != nil {
			return err
		}
	}
	st.dirTexts(src, ".")
	return nil
}

// stager copies or unpacks one item into the staging folder
type stager struct {
	ctx    context.Context
	dest   *os.Root
	folder string
	w      *unpackWriter
	// total starts a copy or an unpacking of n bytes, for the progress bar; base is what was written before it
	total func(n int64)
	base  int64
	// texts are the readmes met on the way down, written into the item's folder at the end
	texts  []stagedText
	nested int
}

type stagedText struct {
	name string
	data []byte
}

// The text files carried into an item's folder from the folders around it: readmes and licences, small
var (
	textFile = regexp.MustCompile(`(?i)\.(txt|md|rtf|nfo)$`)
)

const (
	maxTexts     = 8
	maxTextBytes = 256 << 10
)

func (st *stager) addText(name string, data []byte) {
	if len(st.texts) < maxTexts && len(data) > 0 && len(data) <= maxTextBytes && portablePath(name) {
		st.texts = append(st.texts, stagedText{name, data})
	}
}

// writeTexts writes the texts met on the way into the item's folder, each unless it has a file of that name
func (st *stager) writeTexts() {
	for _, t := range st.texts {
		f, err := st.dest.OpenFile(st.folder+"/"+t.name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			continue
		}
		f.Write(t.data)
		f.Close()
	}
}

// fromDir walks down segs from a folder of the import folder: through folders, and into an archive when one is on
// the way; the folder segs ends at is copied
func (st *stager) fromDir(sub *os.Root, segs []string) error {
	for i := range segs {
		dir := strings.Join(segs[:i], "/")
		st.dirTexts(sub, dir)
		p := strings.Join(segs[:i+1], "/")
		info, err := sub.Lstat(p)
		switch {
		case err != nil:
			return errNoItem
		case info.Mode()&fs.ModeSymlink != 0:
			return fmt.Errorf("%s %w", p, errLinkInImport)
		case info.IsDir():
			continue
		case info.Mode().IsRegular():
			format := sniffArchive(readHead(sub, p, 8))
			if format == "" {
				return errNoItem
			}
			a, err := openArchive(sub, p, format)
			if err != nil {
				return err
			}
			defer a.Close()
			st.w.limit = min(st.w.limit, a.unpackLimit())
			return st.fromArchive(a, segs[i+1:])
		default:
			return errNoItem
		}
	}
	from := strings.Join(segs, "/")
	if from == "" {
		from = "."
	}
	st.total(treeSize(sub, from))
	return copyTreeInto(st.ctx, sub, from, st.dest, st.folder, st.w)
}

// dirTexts notes the text files of a folder on the way down
func (st *stager) dirTexts(sub *os.Root, dir string) {
	for _, e := range (rootTree{sub}).list(dir) {
		if e.regular && textFile.MatchString(e.name) {
			st.addText(e.name, readHead(sub, joinItemPath(dir, e.name), maxTextBytes+1))
		}
	}
}

// fromArchive walks down segs in an archive: through its folders, and into an archive inside it when one is on the
// way (unpacked beside the item's folder, read, then removed); what is under the folder segs ends at is unpacked
func (st *stager) fromArchive(a *archive, segs []string) error {
	if a.encrypted {
		return errArchiveEncrypted
	}
	if a.unsafe != "" {
		return fmt.Errorf("%w (%s)", errArchiveUnsafe, a.unsafe)
	}
	tree := newArchiveTree(a)
	for i := range segs {
		dir := strings.Join(segs[:i], "/")
		for _, e := range tree.list(dir) {
			if p := joinItemPath(dir, e.name); e.regular && textFile.MatchString(e.name) && tree.files[p].size <= maxTextBytes {
				st.addText(e.name, tree.head(p, maxTextBytes+1))
			}
		}
		p := strings.Join(segs[:i+1], "/")
		if tree.dirs[p] {
			continue
		}
		e, ok := tree.files[p]
		if !ok {
			return errNoItem
		}
		if e.size > maxNestedArchive {
			return errArchiveTooBig
		}
		st.nested++
		tmp := fmt.Sprintf(".archive-%d", st.nested)
		rel := tmp + "/" + path.Base(p)
		defer st.dest.RemoveAll(tmp)
		st.total(e.size)
		if err := a.unpack(st.ctx, st.dest, func(x archiveMember) (string, bool) { return rel, x.index == e.index }, st.w); err != nil {
			return err
		}
		format := sniffArchive(readHead(st.dest, rel, 8))
		if format == "" {
			return fmt.Errorf("%s isn't an archive the launcher reads", path.Base(p))
		}
		inner, err := openArchive(st.dest, rel, format)
		if err != nil {
			return err
		}
		defer inner.Close()
		return st.fromArchive(inner, segs[i+1:])
	}
	prefix := strings.Join(segs, "/")
	under := func(p string) (string, bool) {
		if prefix == "" {
			return p, true
		}
		rest, ok := strings.CutPrefix(p, prefix+"/")
		return rest, ok
	}
	var total int64
	for _, e := range a.entries {
		if _, ok := under(e.path); ok && !e.dir && e.size > 0 {
			total += e.size
		}
	}
	st.total(total)
	if err := st.dest.MkdirAll(st.folder, 0o700); err != nil {
		return err
	}
	return a.unpack(st.ctx, st.dest, func(e archiveMember) (string, bool) {
		rest, ok := under(e.path)
		if !ok {
			return "", false
		}
		return st.folder + "/" + rest, true
	}, st.w)
}

// treeSize adds up the sizes of the regular files under a folder of root (for the progress bar; nothing is opened)
func treeSize(root *os.Root, dir string) int64 {
	sub, err := root.OpenRoot(dir)
	if err != nil {
		return 0
	}
	defer sub.Close()
	var n int64
	count := 0
	fs.WalkDir(sub.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		count++
		if err != nil || count > maxImportEntries {
			return fs.SkipAll
		}
		if d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				n += info.Size()
			}
		}
		return nil
	})
	return n
}

// errChangedWhileCopied is a file of the import folder that was replaced while it was copied
var errChangedWhileCopied = errors.New("changed while it was copied: convert it again")

// copyImportTree copies importDir/name into destDir/name (copyTreeInto)
func copyImportTree(ctx context.Context, importDir, name, destDir string) error {
	src, err := os.OpenRoot(importDir)
	if err != nil {
		return err
	}
	defer src.Close()
	if info, err := src.Lstat(name); err != nil || !info.IsDir() {
		return fmt.Errorf("%s is not a folder", name)
	}
	dst, err := os.OpenRoot(destDir)
	if err != nil {
		return err
	}
	defer dst.Close()
	return copyTreeInto(ctx, src, name, dst, name, newUnpackWriter(maxUnpackBytes, nil, nil))
}

// copyTreeInto copies the folder from (in src) to the new folder to (in dst): its folders and regular files only,
// each read through os.Root (nothing outside the folder can be reached, whatever is swapped in) and refused when it
// isn't the file the walk found (a file replaced by a link meanwhile). A link, a device or a pipe stops the copy, as
// checkImportTree does. What is written is counted by w.
func copyTreeInto(ctx context.Context, src *os.Root, from string, dst *os.Root, to string, w *unpackWriter) error {
	sub, err := src.OpenRoot(from)
	if err != nil {
		return err
	}
	defer sub.Close()
	if err := dst.Mkdir(to, 0o700); err != nil {
		return err
	}
	name := path.Base(from)
	if from == "." {
		name = to
	}
	count := 0
	return fs.WalkDir(sub.FS(), ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		count++
		if count > maxImportEntries {
			return fmt.Errorf("%s holds more than %d files and folders", name, maxImportEntries)
		}
		if p == "." {
			return nil
		}
		target := to + "/" + p
		switch {
		case d.Type()&fs.ModeSymlink != 0:
			return fmt.Errorf("%s %w (%s): copy the files themselves", name, errLinkInImport, p)
		case d.IsDir():
			return dst.Mkdir(target, 0o700)
		case !d.Type().IsRegular():
			return fmt.Errorf("%s holds %s, which is not a file", name, p)
		}
		walked, err := sub.Lstat(p)
		if err != nil || !walked.Mode().IsRegular() {
			return fmt.Errorf("%s: %s %w", name, p, errChangedWhileCopied)
		}
		in, err := sub.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		opened, err := in.Stat()
		if err != nil || !opened.Mode().IsRegular() || !os.SameFile(walked, opened) {
			return fmt.Errorf("%s: %s %w", name, p, errChangedWhileCopied)
		}
		return w.file(ctx, dst, target, in)
	})
}

// runTool runs one of the toolchain's programs (or a program with them on PATH), once uv and Node are found to be
// the pinned ones still
func (js *jobs) runTool(ctx context.Context, log *ringLog, env []string, argv ...string) error {
	if err := js.tc.verifyPrograms(); err != nil {
		return err
	}
	return runProgram(ctx, log, js.conv.Dir, env, argv...)
}

// programEnv is the environment the converter's programs get: not the launcher's, so nothing of the player's
// (NODE_OPTIONS, PYTHONPATH, a uv config) changes what they do. PATH starts with the toolchain's Node and uv; what
// the system needs to start a program (its folders, the user's home and temporary folder, the language) is kept.
func (js *jobs) programEnv() []string {
	keep := []string{"HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TEMP", "TMP", "USERPROFILE",
		"APPDATA", "LOCALAPPDATA", "SystemRoot", "SYSTEMROOT", "windir", "SystemDrive", "ProgramData", "PATHEXT",
		"COMSPEC", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"}
	var env []string
	for _, k := range keep {
		if v, ok := os.LookupEnv(k); ok {
			env = append(env, k+"="+v)
		}
	}
	dirs := js.tc.pathDirs()
	if p := os.Getenv("PATH"); p != "" {
		dirs = append(dirs, p)
	}
	env = append(env, "PATH="+strings.Join(dirs, string(os.PathListSeparator)))
	env = append(env, js.tc.uvEnv()...)
	if js.site != "" {
		// Where the converter asks for a hosted file first (scripts/mods/lib/ffb-fit.ts): the mirror, kept for offline
		env = append(env, "LIBRECORSA_SITE="+js.site)
	}
	env = append(env,
		// The bundle stays as shipped (no __pycache__ beside the scripts)
		"PYTHONDONTWRITEBYTECODE=1",
		"PYTHONUTF8=1",
		"PYTHONUNBUFFERED=1",
		"NO_COLOR=1",
	)
	return env
}

// runProgram runs argv[0] with argv[1:] in dir, its output (both streams) into log. Its whole process tree is stopped
// when ctx ends.
func runProgram(ctx context.Context, log *ringLog, dir string, env []string, argv ...string) error {
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Dir = dir
	cmd.Env = env
	cmd.Stdin = nil
	cmd.Stdout = log
	cmd.Stderr = log
	log.add("$ " + strings.Join(displayArgv(argv), " "))
	tree, err := startTree(cmd)
	if err != nil {
		return err
	}
	exited := make(chan struct{})
	var waitErr error
	go func() {
		waitErr = cmd.Wait()
		tree.release()
		close(exited)
	}()
	select {
	case <-exited:
		log.flush()
		return exitError(waitErr)
	case <-ctx.Done():
		tree.stop(exited)
		select {
		case <-exited:
		case <-time.After(killGrace + 2*time.Second):
		}
		log.flush()
		return ctx.Err()
	}
}

// killGrace is how long a stopped program has to finish before it is killed (a variable for the tests)
var killGrace = 5 * time.Second

func exitError(err error) error {
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return fmt.Errorf("exit status %d", exit.ExitCode())
	}
	return err
}

// displayArgv shows a command with its program's name rather than its full path
func displayArgv(argv []string) []string {
	out := slices.Clone(argv)
	out[0] = filepath.Base(out[0])
	return out
}

// snapshotPackages notes each package folder's mod.json time and size before a conversion
func snapshotPackages(modsDir string) map[string]string {
	seen := map[string]string{}
	entries, _ := os.ReadDir(modsDir)
	for _, e := range entries {
		if !packageIDPattern.MatchString(e.Name()) || !e.IsDir() {
			continue
		}
		if info, err := os.Lstat(filepath.Join(modsDir, e.Name(), "mod.json")); err == nil && info.Mode().IsRegular() {
			seen[e.Name()] = fmt.Sprintf("%d-%d", info.ModTime().UnixNano(), info.Size())
		}
	}
	return seen
}

// convertedPackage is a package a conversion wrote, with the credit and licence the Mods panel shows
type convertedPackage struct {
	ID      string           `json:"id"`
	Name    string           `json:"name"`
	Version string           `json:"version,omitempty"`
	Credit  *convertedCredit `json:"credit,omitempty"`
	// Content are its circuits and cars, each with its own credit when it has one
	Content []convertedContent `json:"content,omitempty"`
}

type convertedContent struct {
	Type string `json:"type"` // "circuit" or "car"
	ID   string `json:"id"`
	Name string `json:"name"`
	// Layout is a circuit's layout, as the game names it (a mod of several layouts is a package of several circuits)
	Layout string           `json:"layout,omitempty"`
	Credit *convertedCredit `json:"credit,omitempty"`
}

// convertedCredit is a credit as the panel shows it: text fields only. A field that isn't text in the mod.json (which
// the package check then reports) is left out rather than passed on, so the panel never gets one it can't show.
type convertedCredit struct {
	Author     string `json:"author,omitempty"`
	License    string `json:"license,omitempty"`
	LicenseURL string `json:"licenseUrl,omitempty"`
	URL        string `json:"url,omitempty"`
	AuthorURL  string `json:"authorUrl,omitempty"`
	Note       string `json:"note,omitempty"`
}

func (c *convertedCredit) UnmarshalJSON(b []byte) error {
	var fields map[string]json.RawMessage
	if json.Unmarshal(b, &fields) != nil {
		// Not an object: no credit
		return nil
	}
	text := func(key string) string {
		var v string
		if json.Unmarshal(fields[key], &v) != nil {
			return ""
		}
		return v
	}
	*c = convertedCredit{Author: text("author"), License: text("license"), LicenseURL: text("licenseUrl"), URL: text("url"),
		AuthorURL: text("authorUrl"), Note: text("note")}
	return nil
}

// orNil is a credit, or nil when it has nothing to show
func (c *convertedCredit) orNil() *convertedCredit {
	if c == nil || *c == (convertedCredit{}) {
		return nil
	}
	return c
}

// changedPackages lists the packages whose mod.json is new or changed since the snapshot
func changedPackages(modsDir string, before map[string]string) []convertedPackage {
	var out []convertedPackage
	for id, stamp := range snapshotPackages(modsDir) {
		if before[id] == stamp {
			continue
		}
		if p, ok := readConvertedPackage(filepath.Join(modsDir, id, "mod.json")); ok && p.ID == id {
			out = append(out, p)
		}
	}
	slices.SortFunc(out, func(a, b convertedPackage) int { return strings.Compare(a.ID, b.ID) })
	return out
}

func readConvertedPackage(file string) (convertedPackage, bool) {
	f, err := os.Open(file)
	if err != nil {
		return convertedPackage{}, false
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 4<<20))
	if err != nil {
		return convertedPackage{}, false
	}
	var m struct {
		ID      string           `json:"id"`
		Name    string           `json:"name"`
		Version string           `json:"version"`
		Credit  *convertedCredit `json:"credit"`
		Tracks  []struct {
			ID     string           `json:"id"`
			Name   string           `json:"name"`
			Layout json.RawMessage  `json:"layout"`
			Credit *convertedCredit `json:"credit"`
		} `json:"tracks"`
		Cars []struct {
			ID     string           `json:"id"`
			Title  string           `json:"title"`
			Credit *convertedCredit `json:"credit"`
		} `json:"cars"`
	}
	if json.NewDecoder(bytes.NewReader(b)).Decode(&m) != nil {
		return convertedPackage{}, false
	}
	p := convertedPackage{ID: m.ID, Name: m.Name, Version: m.Version, Credit: m.Credit.orNil()}
	for _, t := range m.Tracks {
		// Text only, as the credit's fields: the package check reports a layout that isn't
		var layout string
		json.Unmarshal(t.Layout, &layout)
		p.Content = append(p.Content, convertedContent{Type: "circuit", ID: t.ID, Name: t.Name, Layout: layout, Credit: t.Credit.orNil()})
	}
	for _, c := range m.Cars {
		p.Content = append(p.Content, convertedContent{Type: "car", ID: c.ID, Name: c.Title, Credit: c.Credit.orNil()})
	}
	return p, true
}

// checkProblems are the problems `mod-tool check` reports (scripts/mods/lib/package-check.ts report): the indented
// lines under its FAIL line
func checkProblems(lines []string) []string {
	var out []string
	failing := false
	for _, l := range lines {
		switch {
		case strings.HasPrefix(l, "FAIL"):
			failing = true
		case failing && strings.HasPrefix(l, "      "):
			out = append(out, strings.TrimSpace(l))
		default:
			failing = false
		}
	}
	return out
}

// licenceTerms finds what an importer says about the source's licence ("for personal use only", "not for
// redistribution"), shown above the log
var licenceTerms = regexp.MustCompile(`(?i)(personal use|private use|non-?commercial|not for (re)?distribution|do not (share|redistribute|upload)|redistribut|licen[cs]e|copyright|all rights reserved)`)

// commandOption marks a line that tells someone at a terminal what to type (`--settings <file>`): the panel's player
// has no command line, so it is left to the log
var commandOption = regexp.MustCompile(`(^|\s)--[a-z]`)

func licenceLines(lines []string) []string {
	var out []string
	for _, l := range lines {
		t := strings.TrimSpace(l)
		if t != "" && !strings.HasPrefix(t, "$ ") && licenceTerms.MatchString(t) && !commandOption.MatchString(t) && !slices.Contains(out, t) {
			out = append(out, t)
		}
	}
	return capLines(out, 20)
}

func capLines(lines []string, n int) []string {
	if len(lines) > n {
		return lines[:n]
	}
	return lines
}

// ringLog keeps the last lines a job's programs wrote. Carriage returns (a progress bar redrawn in place) end a line
// as a newline does, colour codes are taken out, and a very long line is cut. A hook, while one is set, hears each line
// the programs write as it ends (not the launcher's own), outside the log's lock.
type ringLog struct {
	mu      sync.Mutex
	lines   []string
	max     int
	total   int
	partial []byte
	hook    func(line string)
}

func newRingLog(max int) *ringLog { return &ringLog{max: max} }

const maxLogLine = 2000

var ansiEscape = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)

func (l *ringLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	var ended []string
	for _, b := range p {
		if b == '\n' || b == '\r' {
			if line, ok := l.endLine(); ok {
				ended = append(ended, line)
			}
			continue
		}
		if len(l.partial) < maxLogLine*4 {
			l.partial = append(l.partial, b)
		}
	}
	hook := l.hook
	l.mu.Unlock()
	if hook != nil {
		for _, line := range ended {
			hook(line)
		}
	}
	return len(p), nil
}

// setHook sets (or with nil, removes) what hears each line
func (l *ringLog) setHook(hook func(string)) {
	l.mu.Lock()
	l.hook = hook
	l.mu.Unlock()
}

func (l *ringLog) endLine() (string, bool) {
	if len(l.partial) == 0 {
		return "", false
	}
	line := ansiEscape.ReplaceAllString(string(l.partial), "")
	l.partial = l.partial[:0]
	line = strings.ToValidUTF8(line, "�")
	if len(line) > maxLogLine {
		line = line[:maxLogLine] + "…"
	}
	if strings.TrimSpace(line) == "" {
		return "", false
	}
	l.push(line)
	return line, true
}

func (l *ringLog) push(line string) {
	l.total++
	l.lines = append(l.lines, line)
	if len(l.lines) > l.max {
		l.lines = slices.Delete(l.lines, 0, len(l.lines)-l.max)
	}
}

// add writes a line of the launcher's own
func (l *ringLog) add(line string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.endLine()
	l.push(line)
}

// flush ends a line the program left unfinished
func (l *ringLog) flush() {
	l.mu.Lock()
	line, ok := l.endLine()
	hook := l.hook
	l.mu.Unlock()
	if ok && hook != nil {
		hook(line)
	}
}

// tail is the last n lines, and how many there have been
func (l *ringLog) tail(n int) ([]string, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	from := max(0, len(l.lines)-n)
	return slices.Clone(l.lines[from:]), l.total
}

var _ io.Writer = (*ringLog)(nil)
