/**
 * Serves mod packages under `test-content/` during `next dev` only (called from `next.config.ts` in
 * `PHASE_DEVELOPMENT_SERVER`). Never bundled into `src/` and never invoked during `next build`, so nothing under
 * `test-content/` reaches a production build or static export (`out/`).
 */
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

const PACKAGE_ID = /^[a-z0-9][a-z0-9_-]{0,15}\.[a-z0-9][a-z0-9_-]{0,23}$/;

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ktx2": "image/ktx2",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

/** Discovers valid mod packages (`mod.json` with a package id) under `root`, up to `maxDepth` folders deep */
function discoverPackages(root: string, maxDepth = 3): Map<string, string> {
  const packages = new Map<string, string>();
  if (!existsSync(root)) return packages;
  const walk = (dir: string, depth: number): void => {
    const manifestPath = path.join(dir, "mod.json");
    if (existsSync(manifestPath) && statSync(manifestPath).isFile()) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { id?: unknown };
        if (typeof parsed.id === "string" && PACKAGE_ID.test(parsed.id) && !packages.has(parsed.id)) {
          packages.set(parsed.id, realpathSync(dir));
        }
      } catch {
        // Ignore malformed manifests while scanning
      }
      return;
    }
    if (depth >= maxDepth) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        walk(path.join(dir, entry.name), depth + 1);
      }
    }
  };
  walk(root, 0);
  return packages;
}

const CIRCUIT_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/**
 * Circuit folders under `root/tracks/` that are not mod packages: a `track_data.json` and no `mod.json`. Served at
 * `/tracks/<id>/...`, where the game's own circuits live.
 */
function discoverCircuits(root: string): Map<string, string> {
  const circuits = new Map<string, string>();
  const dir = path.join(root, "tracks");
  if (!existsSync(dir)) return circuits;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const folder = path.join(dir, entry.name);
    if (!entry.isDirectory() || !CIRCUIT_ID.test(entry.name)) continue;
    if (existsSync(path.join(folder, "track_data.json")) && !existsSync(path.join(folder, "mod.json"))) {
      circuits.set(entry.name, realpathSync(folder));
    }
  }
  return circuits;
}

const SERVER_KEY = "__lcDevTestContentServer" as const;

type DevServerSlot = { [SERVER_KEY]?: Promise<{ server: Server; port: number }> };

function ensureServer(root: string): Promise<{ server: Server; port: number }> {
  const slot = globalThis as unknown as DevServerSlot;
  if (slot[SERVER_KEY]) return slot[SERVER_KEY];
  slot[SERVER_KEY] = new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405).end();
        return;
      }
      const urlPath = (req.url ?? "/").split("?")[0];
      const packages = discoverPackages(root);
      if (urlPath === "/_dev.json") {
        const body = JSON.stringify({ packages: [...packages.keys()].sort().map((id) => ({ id })) });
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": Buffer.byteLength(body),
          "Cache-Control": "no-cache",
        });
        res.end(req.method === "HEAD" ? undefined : body);
        return;
      }
      const circuit = /^\/_tracks\/([^/]+)\/(.+)$/.exec(urlPath);
      const match = circuit ?? /^\/([^/]+)\/(.+)$/.exec(urlPath);
      if (!match) {
        res.writeHead(404).end();
        return;
      }
      const [, pkgId, rawRel] = match;
      const pkgRoot = circuit ? discoverCircuits(root).get(pkgId) : packages.get(pkgId);
      if (!pkgRoot) {
        res.writeHead(404).end();
        return;
      }
      let decoded: string;
      try {
        decoded = rawRel.split("/").map(decodeURIComponent).join("/");
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (decoded.includes("\0") || decoded.includes("\\") || decoded.startsWith("/")) {
        res.writeHead(400).end();
        return;
      }
      const candidate = path.resolve(pkgRoot, decoded);
      if (candidate !== pkgRoot && !candidate.startsWith(pkgRoot + path.sep)) {
        res.writeHead(403).end();
        return;
      }
      if (!existsSync(candidate)) {
        res.writeHead(404).end();
        return;
      }
      let real: string;
      try {
        real = realpathSync(candidate);
      } catch {
        res.writeHead(404).end();
        return;
      }
      if (!real.startsWith(pkgRoot + path.sep)) {
        res.writeHead(403).end();
        return;
      }
      const st = statSync(real);
      if (!st.isFile()) {
        res.writeHead(404).end();
        return;
      }
      const ext = path.extname(real).toLowerCase();
      const mime = MIME_TYPES[ext] ?? "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": mime,
        "Content-Length": st.size,
        "Cache-Control": "no-cache",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      createReadStream(real).pipe(res);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.unref();
      const addr = server.address() as AddressInfo;
      resolve({ server, port: addr.port });
    });
  });
  return slot[SERVER_KEY];
}

/**
 * Fallback rewrites that expose `test-content/` in dev: mod packages at `/mods/_dev.json` and `/mods/<id>/...`, plain
 * circuit folders at `/tracks/<id>/...`
 */
export async function devTestContentRewrites(): Promise<{ source: string; destination: string }[]> {
  const root = path.resolve(process.cwd(), "test-content");
  const packages = discoverPackages(root);
  const circuits = discoverCircuits(root);
  if (packages.size === 0 && circuits.size === 0) return [];
  const { port } = await ensureServer(root);
  return [
    { source: "/mods/_dev.json", destination: `http://127.0.0.1:${port}/_dev.json` },
    ...[...packages.keys()].sort().map((id) => ({
      source: `/mods/${id}/:path*`,
      destination: `http://127.0.0.1:${port}/${id}/:path*`,
    })),
    ...[...circuits.keys()].sort().map((id) => ({
      source: `/tracks/${id}/:path*`,
      destination: `http://127.0.0.1:${port}/_tracks/${id}/:path*`,
    })),
  ];
}
