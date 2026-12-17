/**
 * What a copy of the game can list. The repository carries two first-party CC0 test circuits and no built-in cars;
 * the other circuits, RISE Motordrome and the LC26 and LC25 Prototypes among them, live on librecorsa.org only, in
 * the librecorsa-assets R2 bucket, which
 * `cloudflare/worker.js` serves from the same paths. The deploy can also bundle first-party mod packages in public/mods.
 * So a build of a clone lists no hosted content (its pages say where the game is played), `npm run dev` lists the few
 * below, and the deploy (`.github/workflows/deploy-pages.yml`) sets
 * `NEXT_PUBLIC_HOSTED_CONTENT=1` to list everything. Set it in `.env.local` too if you have the hosted files in
 * `public/` (they are gitignored).
 */
const HOSTED_LISTED = process.env.NEXT_PUBLIC_HOSTED_CONTENT === "1";

/**
 * With `NEXT_PUBLIC_HOSTED_CONTENT=1`, `NEXT_PUBLIC_HOSTED_ALLOW` (car and circuit ids, comma-separated) lists only those
 * of the hosted ones: the App Store build (`apple/build-web.mjs`) names the hosted content cleared for the stores
 */
const HOSTED_ALLOW: ReadonlySet<string> | null = process.env.NEXT_PUBLIC_HOSTED_ALLOW
  ? new Set(process.env.NEXT_PUBLIC_HOSTED_ALLOW.split(",").map((id) => id.trim()).filter(Boolean))
  : null;

/**
 * Whether every hosted file is this build's: on librecorsa.org and in the desktop app. Not in a clone, nor in the App
 * Store build, which lists only the hosted cars and circuits it names: the hosted sounds and tyre art that go beyond a
 * listed car's own files (another modder's engine sound, the Pirelli sidewalls) follow this, not the lists.
 */
export const HOSTED_CONTENT = HOSTED_LISTED && HOSTED_ALLOW === null;

/** The site that serves the hosted cars and circuits */
export const HOSTED_ORIGIN = "https://librecorsa.org";

const hostedListed = (id: string): boolean => HOSTED_LISTED && (HOSTED_ALLOW === null || HOSTED_ALLOW.has(id));

/** The cars in the repository: none, every one is hosted */
export const REPO_CAR_IDS: ReadonlySet<string> = new Set([]);

/** The first-party CC0 test circuits in the repository; other circuits are hosted */
export const REPO_TRACK_IDS: ReadonlySet<string> = new Set(["test_pad", "speed_test"]);

/**
 * What `npm run dev` lists beyond the repository's own: RISE Motordrome, the LC26 and the LC25, so a contributor can
 * drive the game from a clone. The dev server fetches their files from librecorsa.org when they aren't in `public/`
 * (`next.config.ts`, which names their folders). Never in a build, nor in a script (no NODE_ENV of "development").
 */
const DEV_LISTED_IDS: ReadonlySet<string> = new Set(
  process.env.NODE_ENV === "development" ? ["rwanda_official_short", "rwanda_official", "lc26", "lc25"] : []
);

/** Whether this copy lists a car */
export const carListed = (id: string): boolean => REPO_CAR_IDS.has(id) || DEV_LISTED_IDS.has(id) || hostedListed(id);

/** Whether this copy lists a circuit */
export const trackListed = (id: string): boolean => REPO_TRACK_IDS.has(id) || DEV_LISTED_IDS.has(id) || hostedListed(id);
