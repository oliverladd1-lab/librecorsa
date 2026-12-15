import { withBasePath } from "@/lib/base-path";
import { registerModTracks, type ModOrigin, type TrackInfo } from "@/lib/track-registry";
import { modCarProfile, modDefinitions, registerModContent } from "@/lib/mods/mod-content";
import type { CarSimProfile } from "@/lib/sim/f12026-car/F12026CarSim";
import { modsAvailableOn, isModPackageId, isSha256Hex, modContentId, modFileUrl, validateModManifest, type ModManifest } from "./mod-manifest";
import { disabledPackages, FOLDER_INDEX_PATH, modsStorageAvailable, readInstalled, readInstalledJson } from "./mod-store";

/**
 * Reads the installed mod packages once per page and adds their content to the game's lists before the menus mount
 * (TrackGate waits for it). Two places hold packages:
 * - "browser": imported in the Mods panel, kept in the browser (mod-store.ts)
 * - "folder": files served beside the game, listed in `/mods/_index.json`: `public/mods/` in a clone or configured web
 *   build (`npm run mod -- index` writes the list), or the launcher's `mods/` folder
 * A package in both is the browser's copy. A package that fails its checks is listed with its problems and adds nothing.
 */

export type ModSourceKind = "browser" | "folder";

export interface LoadedPackage {
  id: string;
  name: string;
  version: string;
  source: ModSourceKind;
  enabled: boolean;
  /** Content hash, when known (always for a browser package; a folder index may state it) */
  hash?: string;
  bytes?: number;
  manifest?: ModManifest;
  /** Why it adds nothing: its manifest's problems, or that it couldn't be read */
  errors?: string[];
}

export interface ModsState {
  packages: LoadedPackage[];
}

let loading: Promise<ModsState> | null = null;
let state: ModsState = { packages: [] };

/** The packages read at the last load (empty before one) */
export const modsState = (): ModsState => state;

export interface FolderEntry {
  id: string;
  hash?: string;
}

export type FolderIndexResult =
  | { status: "ok"; entries: FolderEntry[] }
  | { status: "missing" }
  | { status: "error"; reason: "timeout" | "network" | "http"; error?: unknown };

/** How long the start waits for a folder of packages to answer before going on without it */
const FOLDER_INDEX_TIMEOUT_MS = 1500;

/** Whether this copy of the game takes mods (mod-manifest.ts `modsAvailableOn`): the launcher and a clone's dev server */
export const modsAvailable = (): boolean => typeof window !== "undefined" && modsAvailableOn(window.location.hostname);

/** `?mods=off`: start without any package, to get past one that keeps the game from starting (the Mods panel can then remove it) */
export const modsSwitchedOff = (): boolean => {
  try {
    return new URLSearchParams(window.location.search).get("mods") === "off";
  } catch {
    return false;
  }
};

/** Dev-only index of repository test fixtures served outside `public/` (`next.config.ts` in `next dev` only) */
const DEV_FOLDER_INDEX_PATH = "/mods/_dev.json";

export async function readFolderIndex(indexPath = FOLDER_INDEX_PATH): Promise<FolderIndexResult> {
  if (!modsAvailable()) return { status: "missing" };
  const abort = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort();
  }, FOLDER_INDEX_TIMEOUT_MS);
  try {
    const res = await fetch(withBasePath(indexPath), { cache: "no-cache", signal: abort.signal });
    if (res.status === 404) return { status: "missing" };
    if (!res.ok) return { status: "error", reason: "http", error: new Error(`HTTP ${res.status}`) };
    const index = (await res.json()) as { packages?: unknown };
    if (!Array.isArray(index.packages)) return { status: "ok", entries: [] };
    const entries = index.packages
      .filter((p): p is FolderEntry => !!p && isModPackageId((p as FolderEntry).id))
      .map((p) => ({ id: p.id, hash: isSha256Hex(p.hash) ? p.hash : undefined }));
    return { status: "ok", entries };
  } catch (err) {
    const isAbort = timedOut || (err instanceof Error && err.name === "AbortError");
    return { status: "error", reason: isAbort ? "timeout" : "network", error: err };
  } finally {
    clearTimeout(timer);
  }
}

async function readFolderIndexWithRetry(indexPath = FOLDER_INDEX_PATH): Promise<{ entries: FolderEntry[]; failed: boolean }> {
  let res = await readFolderIndex(indexPath);
  if (res.status === "error") {
    console.warn(`Folder mod index (${indexPath}) failed (${res.reason}); retrying:`, res.error);
    res = await readFolderIndex(indexPath);
    if (res.status === "error") {
      console.warn(`Folder mod index (${indexPath}) failed after retry (${res.reason}):`, res.error);
      return { entries: [], failed: true };
    }
  }
  return { entries: res.status === "ok" ? res.entries : [], failed: false };
}

async function readFolderJson(id: string, path = "mod.json"): Promise<unknown> {
  const res = await fetch(withBasePath(modFileUrl(id, path)), { cache: "no-cache" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

/** A JSON file of a package, from wherever it is installed */
const readPackageJson = (p: Pick<LoadedPackage, "id" | "source">, path?: string): Promise<unknown> =>
  p.source === "browser" ? readInstalledJson(p.id, path) : readFolderJson(p.id, path);

/**
 * The own physics of a package's cars that have a physics file, by car id. A file that can't be read or is refused
 * leaves its car out, and says why in the package's problems
 */
async function readCarProfiles(p: LoadedPackage & { manifest: ModManifest }): Promise<Map<string, CarSimProfile>> {
  const out = new Map<string, CarSimProfile>();
  for (const c of p.manifest.cars ?? []) {
    if (typeof c.physics === "string") continue;
    let file: unknown;
    try {
      file = await readPackageJson(p, c.physics.file);
    } catch (err) {
      p.errors = [...(p.errors ?? []), `${c.physics.file}: ${err instanceof Error ? err.message : String(err)}`];
      continue;
    }
    const result = modCarProfile(p.manifest, c, file, p.hash);
    if (result.ok) out.set(c.id, result.profile);
    else p.errors = [...(p.errors ?? []), ...result.errors];
  }
  return out;
}

/** The circuits a package adds, as the track registry lists them */
export function modTrackInfos(m: ModManifest, origin: ModOrigin): TrackInfo[] {
  return (m.tracks ?? []).map((t) => ({
    id: modContentId(m.id, t.id),
    name: t.name,
    layout: t.layout,
    country: t.country,
    city: t.city,
    lengthM: t.lengthM,
    turns: t.turns,
    direction: t.direction,
    type: t.type,
    dataUrl: modFileUrl(m.id, t.data),
    quality: "mod",
    defaultTimeOfDay: t.defaultTimeOfDay,
    credit: {
      title: `${t.name} (${m.name})`,
      author: (t.credit ?? m.credit).author,
      authorUrl: (t.credit ?? m.credit).authorUrl,
      url: (t.credit ?? m.credit).url ?? (t.credit ?? m.credit).authorUrl ?? "",
      license: (t.credit ?? m.credit).license,
      licenseUrl: (t.credit ?? m.credit).licenseUrl ?? "",
      note: (t.credit ?? m.credit).note,
    },
    mod: origin,
  }));
}

/** A package read and checked, with the own physics of its cars that have a physics file */
interface ReadPackage {
  pkg: LoadedPackage;
  profiles: Map<string, CarSimProfile>;
}

/**
 * The installed packages, read and checked afresh (their cars' physics files too), without adding anything to the
 * game: the Mods panel's list
 */
export async function readPackages(): Promise<LoadedPackage[]> {
  return (await readAll()).packages.map((r) => r.pkg);
}

async function readAll(): Promise<{ packages: ReadPackage[]; folderFailed: boolean }> {
  const [local, folderRes, devFolderRes] = await Promise.all([
    modsStorageAvailable() ? readInstalled() : Promise.resolve([]),
    readFolderIndexWithRetry(),
    process.env.NODE_ENV === "development"
      ? readFolderIndex(DEV_FOLDER_INDEX_PATH)
      : Promise.resolve<FolderIndexResult>({ status: "missing" }),
  ]);
  const folder = folderRes.entries;
  const devFolder = devFolderRes.status === "ok" ? devFolderRes.entries : [];
  const off = disabledPackages();
  const known = modDefinitions();
  const packages: ReadPackage[] = [];
  const seen = new Set<string>();
  const entries = [
    ...local.map((p) => ({ id: p.id, hash: p.hash, bytes: p.bytes, name: p.name, version: p.version, source: "browser" as const })),
    ...folder.map((p) => ({ id: p.id, hash: p.hash, bytes: undefined, name: p.id, version: "", source: "folder" as const })),
    ...devFolder.map((p) => ({ id: p.id, hash: p.hash, bytes: undefined, name: p.id, version: "", source: "folder" as const })),
  ];
  for (const e of entries) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const pkg: LoadedPackage = { id: e.id, name: e.name, version: e.version, source: e.source, enabled: !off.has(e.id), hash: e.hash, bytes: e.bytes };
    try {
      const raw = await readPackageJson(e);
      const checked = validateModManifest(raw, known);
      if (!checked.ok) pkg.errors = checked.errors;
      else if (checked.manifest.id !== e.id) pkg.errors = [`mod.json names the package "${checked.manifest.id}", but it is installed as "${e.id}"`];
      else {
        pkg.manifest = checked.manifest;
        pkg.name = checked.manifest.name;
        pkg.version = checked.manifest.version;
      }
    } catch (err) {
      pkg.errors = [err instanceof Error ? err.message : String(err)];
    }
    const profiles = pkg.manifest ? await readCarProfiles(pkg as LoadedPackage & { manifest: ModManifest }) : new Map<string, CarSimProfile>();
    packages.push({ pkg, profiles });
  }
  return { packages, folderFailed: folderRes.failed };
}

async function load(): Promise<{ state: ModsState; folderFailed: boolean }> {
  const { packages: read, folderFailed } = await readAll();
  const packages = read.map((r) => r.pkg);
  if (modsSwitchedOff()) {
    // Listed (the panel can switch one off or remove it), nothing added
    state = { packages };
    return { state, folderFailed };
  }
  const tracks: TrackInfo[] = [];
  const content = [];
  for (const { pkg: p, profiles } of read) {
    if (!p.enabled || !p.manifest) continue;
    const origin: ModOrigin = { packageId: p.id, packageName: p.name, version: p.version, hash: p.hash };
    tracks.push(...modTrackInfos(p.manifest, origin));
    content.push({ manifest: p.manifest, origin, profiles });
  }
  registerModTracks(tracks);
  registerModContent(content);
  state = { packages };
  return { state, folderFailed };
}

/**
 * Reads the installed packages and adds what they hold, once per page (later calls get the same answer). It never
 * rejects: a package that can't be read is listed with its problem, and the game starts without it. On a transient
 * folder-index timeout or network error, it retries once and leaves the cache clear if it still fails so later calls
 * can recover.
 */
export function loadMods(): Promise<ModsState> {
  // On the web nothing is read: not the browser's storage, not a folder
  if (!modsAvailable()) return Promise.resolve(state);
  if (!loading) {
    const attempt = load()
      .then(({ state: next, folderFailed }) => {
        if (folderFailed && loading === attempt) {
          loading = null;
        }
        return next;
      })
      .catch((err) => {
        console.warn("Mods could not be read:", err);
        if (loading === attempt) {
          loading = null;
        }
        return state;
      });
    loading = attempt;
  }
  return loading;
}

/** Resets cached loader state for automated verification scripts */
export function resetModsLoaderForTest(): void {
  loading = null;
  state = { packages: [] };
}
