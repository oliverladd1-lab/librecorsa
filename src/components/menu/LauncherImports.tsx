"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl/react";
import { Button, Disclosure, EmptyState, Meter, TONE_HAIRLINE, Well, cx } from "@/components/ui";
import { Badge } from "@/components/ui/Badge";
import { Segmented } from "@/components/ui/Segmented";
import { Icon } from "@/components/ui/icons/Icon";
import {
  cancelJob,
  LauncherError,
  launcherHas,
  launcherPresence,
  openLauncherFolder,
  readImports,
  readJob,
  startConvert,
  startTest,
  startToolchain,
  type ConvertedPackage,
  type ImportFolder,
  type ImportItem,
  type ImportKind,
  type JobStep,
  type LauncherCredit,
  type LauncherImports as ImportsState,
  type LauncherJob,
  type LauncherPresence,
  LINE_MODES,
  type LineMode,
} from "@/lib/mods/launcher-imports";

/** Where the racing-line mode the player chose is kept, for the next visit */
const LINES_KEY = "librecorsa.convert-lines";

const savedLineMode = (): LineMode => {
  try {
    const saved = localStorage.getItem(LINES_KEY);
    if (LINE_MODES.includes(saved as LineMode)) return saved as LineMode;
  } catch {
    // Storage unavailable: the quick mode
  }
  return "quick";
};

const saveLineMode = (mode: LineMode) => {
  try {
    localStorage.setItem(LINES_KEY, mode);
  } catch {
    // Storage unavailable: chosen for this visit only
  }
};

/** How often a running job's status is asked for */
const POLL_MS = 1000;
/** How soon the list is asked for again while the launcher is still reading an archive in it */
const SCAN_POLL_MS = 2000;
/** How many of the log's last lines show when it is open */
const SHOWN_LOG = 80;

/**
 * The jobs this page started or saw running (kept while the page lives, across the panel closing and opening): only
 * their results are shown and reported, so the last job of a launcher that ran before a restart isn't announced again
 */
const watchedJobs = new Set<number>();

const mb = (bytes: number): string => `${Math.max(0.1, bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;

type Tx = ReturnType<typeof useTranslations<"menu.modConvert">>;

const kindLabel = (tx: Tx, kind: ImportKind): string => {
  switch (kind) {
    case "ac-track":
      return tx("kindAcTrack");
    case "ac-car":
      return tx("kindAcCar");
    case "sd-track":
      return tx("kindSdTrack");
    case "sd-car":
      return tx("kindSdCar");
    case "blender-track":
      return tx("kindBlenderTrack");
    case "sketchfab-car":
      return tx("kindSketchfabCar");
    case "archive":
      return tx("kindArchive");
    case "file":
      return tx("kindFile");
    case "link":
      return tx("kindLink");
    default:
      return tx("kindUnknown");
  }
};

/** Why an entry can't be converted, or null when it can */
const folderHint = (tx: Tx, f: ImportFolder, itemized: boolean): string | null => {
  if (f.scanning) return tx("hintScanning");
  if (f.problem && !f.items?.length) return f.problem;
  switch (f.kind) {
    case "archive":
      // A launcher that lists items reads archives: one that lists none in it found nothing to convert
      return itemized ? tx("hintArchiveEmpty") : tx("hintArchive");
    case "file":
      return tx("hintFile");
    case "link":
      return tx("hintLink");
    case "unknown":
      return tx("hintUnknown");
    default:
      return f.available || f.items?.some((it) => it.available) ? null : tx("hintNoImporter");
  }
};

/** A refused call, in the player's words */
const refusal = (tx: Tx, err: unknown): string => {
  if (err instanceof LauncherError) {
    switch (err.code) {
      case "busy":
        return tx("errorBusy");
      case "not-ready":
        return tx("errorNotReady");
      case "link":
        return tx("errorLink");
      case "no-importer":
        return tx("hintUnknown");
      case "bad-folder":
        return tx("errorGone");
      case "no-item":
        return tx("errorNoItem");
      case "scanning":
        return tx("errorScanning");
      case "session":
        return tx("noSession");
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : String(err);
};

/** A download's program by the name players know it */
const programName = (step: string | undefined): string => (step === "node" ? "Node.js" : (step ?? ""));

/**
 * A field of a converted package's credit as text, or undefined: the launcher passes text only, and the package's own
 * mod.json is the importer's output, so anything else (a number, an object) is left out rather than rendered
 */
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

/** A credit as one line: who, and under what licence */
const creditLine = (c: LauncherCredit | undefined): string => [text(c?.author), text(c?.license)].filter(Boolean).join(" · ");

/** The last folder of an item's path: its name, for a job that names the item it converts */
const itemName = (path: string | undefined): string | undefined => text(path?.split("/").filter(Boolean).pop());

/** What a conversion works on, by name: the item it was given, or the entry */
const jobName = (job: LauncherJob): string => (job.type === "test" ? (job.package ?? "") : (itemName(job.item) ?? job.folder ?? ""));

/** What a package's test found, a sentence each (its `result:` lines) */
const TestResults: React.FC<{ tx: Tx; results: string[] }> = ({ tx, results }) =>
  results.length ? (
    <div className="flex flex-col gap-1">
      <p className="lc-body m-0">{tx("testFound")}</p>
      <ul className="lc-hint m-0 list-disc ps-5 text-lc-chalk">
        {results.slice(0, 40).map((r, i) => (
          <li key={i} className="break-words">
            {r}
          </li>
        ))}
      </ul>
    </div>
  ) : null;

/** The licences a conversion brought in: the package's, and each circuit's or car's own when it differs */
const LicenceNotes: React.FC<{ tx: Tx; packages: ConvertedPackage[]; notes: string[] }> = ({ tx, packages, notes }) => {
  const credits: { what: string; credit: LauncherCredit }[] = [];
  for (const p of packages) {
    if (p.credit && typeof p.credit === "object") credits.push({ what: text(p.name) ?? text(p.id) ?? "?", credit: p.credit });
    for (const c of Array.isArray(p.content) ? p.content : []) {
      if (c.credit && typeof c.credit === "object" && creditLine(c.credit) !== creditLine(p.credit)) credits.push({ what: text(c.name) ?? text(c.id) ?? "?", credit: c.credit });
    }
  }
  if (!credits.length && !notes.length) return null;
  return (
    <Well className={cx("flex flex-col gap-1.5 px-3.5 py-2.5", TONE_HAIRLINE.warn)} role="note">
      <p className="lc-body m-0 flex items-center gap-2 font-semibold text-lc-caution">
        <Icon name="warning" />
        {tx("licenceTitle")}
      </p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {credits.map(({ what, credit }, i) => (
          <li key={i} className="lc-body m-0">
            <span className="font-semibold text-lc-chalk">{what}</span>
            {": "}
            {tx("licenceLine", { author: text(credit.author) ?? "?", licence: text(credit.license) ?? "?" })}
            {text(credit.note) ? <span className="block text-lc-caution">{text(credit.note)}</span> : null}
          </li>
        ))}
        {notes.map((n, i) => (
          <li key={`n${i}`} className="lc-hint m-0 break-words">
            {n}
          </li>
        ))}
      </ul>
      <p className="lc-hint m-0">{tx("licenceHint")}</p>
    </Well>
  );
};

/** The programs' output as it came: behind "Details", for whoever wants to know where it went wrong */
const JobLog: React.FC<{ tx: Tx; job: LauncherJob }> = ({ tx, job }) => {
  const shown = (job.log ?? []).slice(-SHOWN_LOG);
  const earlier = job.logLines - shown.length;
  return (
    <Disclosure moreLabel={tx("details")} lessLabel={tx("hideDetails")}>
      <pre
        className="lc-mono m-0 max-h-72 overflow-auto rounded-lc-row bg-black/30 p-3 text-[12px] leading-snug whitespace-pre-wrap text-lc-fog"
        aria-label={tx("logLabel")}
      >
        {earlier > 0 ? `${tx("logEarlier", { count: earlier })}\n` : ""}
        {shown.join("\n")}
      </pre>
    </Disclosure>
  );
};

/** A step's name: the launcher's own steps in the player's language, the converter's in its own words */
const stepLabel = (tx: Tx, s: JobStep): string => {
  const name = text(s.name) ?? "";
  switch (s.id) {
    case "copy":
      return tx("stepCopy", { name });
    case "unpack":
      return tx("stepUnpack", { name });
    case "convert":
      return tx("stepConvert", { name });
    case "check":
      return tx("stepCheck", { name });
    default:
      return text(s.title) ?? "";
  }
};

const StepMark: React.FC<{ tx: Tx; state: JobStep["state"] }> = ({ tx, state }) => {
  switch (state) {
    case "done":
      return <Icon name="check" label={tx("stepDone")} className="shrink-0 text-lc-gain" />;
    case "failed":
      return <Icon name="error" label={tx("stepFailed")} className="shrink-0 text-lc-loss" />;
    case "cancelled":
      return <Icon name="close" label={tx("stepCancelled")} className="shrink-0 text-lc-slate" />;
    default:
      return (
        <span role="img" aria-label={tx("stepRunning")} className="inline-flex size-4 shrink-0 items-center justify-center">
          <span className="size-2 animate-pulse rounded-full bg-lc-info motion-reduce:animate-none" />
        </span>
      );
  }
};

/** What the conversion did and does, as a checklist */
const StepList: React.FC<{ tx: Tx; steps: JobStep[] }> = ({ tx, steps }) => {
  if (!steps.length) return null;
  return (
    <ol className="m-0 flex list-none flex-col gap-1 p-0" aria-label={tx("stepsLabel")}>
      {steps.map((s, i) => (
        <li
          key={i}
          className={cx(
            "lc-body m-0 flex items-center gap-2",
            s.state === "running" ? "font-medium text-lc-chalk" : s.state === "failed" ? "text-lc-caution" : "text-lc-slate",
          )}
        >
          <StepMark tx={tx} state={s.state} />
          <span className="min-w-0 break-words">{stepLabel(tx, s)}</span>
        </li>
      ))}
    </ol>
  );
};

/** What the converter warned of: done, but not all as it should be */
const Warnings: React.FC<{ tx: Tx; warnings: string[] }> = ({ tx, warnings }) => {
  if (!warnings.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="lc-body m-0 flex items-center gap-2 text-lc-caution">
        <Icon name="warning" />
        {tx("warnings", { count: warnings.length })}
      </p>
      <ul className="lc-hint m-0 list-disc ps-5">
        {warnings.map((w, i) => (
          <li key={i} className="break-words">
            {w}
          </li>
        ))}
      </ul>
    </div>
  );
};

/** What a running job is doing: its steps, the running one's progress, its warnings so far */
const JobProgress: React.FC<{ tx: Tx; job: LauncherJob; python?: string; onCancel: () => void; cancelling: boolean }> = ({
  tx,
  job,
  python,
  onCancel,
  cancelling,
}) => {
  let label: string;
  if (job.type === "toolchain") {
    label = job.step === "python" ? tx("fetchingPython", { version: python ?? "3" }) : tx("downloading", { name: programName(job.step) });
  } else if (job.type === "test") {
    label = tx("testing", { name: jobName(job) });
  } else {
    const name = jobName(job);
    label = job.step === "check" ? tx("checking", { name }) : job.step === "copy" ? tx("copying", { name }) : job.step === "unpack" ? tx("unpacking", { name }) : tx("converting", { name });
  }
  const sized = job.total && job.total > 0;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  const progress = job.progress && Number.isFinite(job.progress.percent) ? job.progress : null;
  const running = [...steps].reverse().find((s) => s.state === "running");
  return (
    <Well className="flex flex-col gap-2.5 px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Only the headline is announced, when it changes: not the progress and log lines redrawn each second */}
        <p className="lc-body m-0 font-medium text-lc-chalk" role="status" aria-live="polite">
          {label}
        </p>
        <Button size="sm" variant="ghost" icon={<Icon name="close" />} loading={cancelling} onClick={onCancel}>
          {tx("stop")}
        </Button>
      </div>
      <StepList tx={tx} steps={steps} />
      {progress ? (
        <Meter
          role="progressbar"
          stacked
          label={text(progress.what) ?? (running ? stepLabel(tx, running) : label)}
          value={progress.percent / 100}
          tone="info"
          detail={`${Math.round(progress.percent)}%`}
        />
      ) : sized ? (
        <Meter
          role="progressbar"
          stacked
          label={job.step === "unpack" ? tx("unpackingBytes") : programName(job.step)}
          value={(job.done ?? 0) / (job.total ?? 1)}
          tone="info"
          detail={`${mb(job.done ?? 0)} / ${mb(job.total ?? 0)}`}
        />
      ) : job.type === "test" ? (
        <p className="lc-hint m-0">{tx("testingHint")}</p>
      ) : job.type !== "convert" ? (
        <p className="lc-hint m-0">{tx("fetchingHint")}</p>
      ) : job.kind?.endsWith("-track") ? (
        // Said of a circuit only: a car takes about a minute
        <p className="lc-hint m-0">{tx("convertingHint")}</p>
      ) : null}
      <Warnings tx={tx} warnings={Array.isArray(job.warnings) ? job.warnings : []} />
      <JobLog tx={tx} job={job} />
    </Well>
  );
};

/** What the conversion wrote: each package's circuits (a circuit of several layouts, each layout) and cars */
const PackageContent: React.FC<{ tx: Tx; packages: ConvertedPackage[] }> = ({ tx, packages }) => {
  const content = packages.flatMap((p) => (Array.isArray(p.content) ? p.content : []));
  if (!content.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="lc-body m-0">{tx(packages.length > 1 ? "convertedContentSeveral" : "convertedContent")}</p>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {content.slice(0, 40).map((c, i) => {
          const layout = text(c.layout);
          return (
            <li key={i} className="lc-body m-0 flex items-center gap-2 text-lc-chalk">
              <Icon name={c.type === "car" ? "car" : "circuit"} className="shrink-0 text-lc-slate" />
              <span className="min-w-0 break-words">
                {text(c.name) ?? text(c.id) ?? "?"}
                {layout && layout !== text(c.name) ? <span className="text-lc-slate">{` · ${layout}`}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

/** How the last job ended: why it failed first, in plain words; or what it wrote */
const JobResult: React.FC<{ tx: Tx; job: LauncherJob; onRestart: () => void; onDismiss: () => void }> = ({ tx, job, onRestart, onDismiss }) => {
  const packages = job.packages ?? [];
  const ok = job.state === "done";
  const failed = job.state === "failed";
  const title =
    job.type === "toolchain"
      ? ok
        ? tx("toolsReady")
        : job.state === "cancelled"
          ? tx("cancelled")
          : tx("toolsFailed")
      : job.type === "test"
        ? ok
          ? tx("tested", { name: jobName(job) })
          : job.state === "cancelled"
            ? tx("cancelled")
            : tx("testFailed", { name: jobName(job) })
      : ok
        ? packages.length > 1
          ? tx("convertedSeveral", { count: packages.length, names: packages.map((p) => text(p.name) ?? p.id).join(", ") })
          : tx("converted", { name: (packages[0] && (text(packages[0].name) ?? packages[0].id)) || jobName(job) })
        : job.state === "cancelled"
          ? tx("cancelled")
          : tx("failed", { name: jobName(job) });
  // A refusal's words without the converter's `refused:`, which the title above already says
  const reason = (text(job.reason) ?? text(job.error))?.replace(/^refused:\s*/i, "");
  const steps = Array.isArray(job.steps) ? job.steps : [];
  return (
    <div className="flex flex-col gap-2.5">
      <Well className={cx("flex flex-col gap-2 px-3.5 py-2.5", ok ? TONE_HAIRLINE.good : failed ? TONE_HAIRLINE.bad : undefined)} role={failed ? "alert" : "status"}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={cx("lc-body m-0 font-medium", ok ? "text-lc-chalk" : failed ? "text-lc-caution" : "text-lc-slate")}>{title}</p>
          <span className="flex items-center gap-2">
            {ok && job.type === "convert" ? (
              <Button size="sm" variant="primary" icon={<Icon name="restart" />} onClick={onRestart}>
                {tx("restart")}
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              {tx("dismiss")}
            </Button>
          </span>
        </div>
        {failed && reason ? <p className="lc-body m-0 break-words text-lc-chalk">{reason}</p> : null}
        {job.problems?.length ? (
          <ul className="lc-hint m-0 list-disc ps-5">
            {job.problems.map((p, i) => (
              <li key={i} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        ) : null}
        {ok && job.type === "convert" ? (
          <>
            <PackageContent tx={tx} packages={packages} />
            {!packages.some((p) => p.content?.length) && text(job.summary) ? <p className="lc-hint m-0 break-words">{job.summary}</p> : null}
            <p className="lc-hint m-0">{tx(packages.length > 1 ? "convertedHintSeveral" : "convertedHint")}</p>
          </>
        ) : null}
        {job.type === "test" ? <TestResults tx={tx} results={Array.isArray(job.results) ? job.results : []} /> : null}
        {/* Where it stopped, when it stopped part way */}
        {!ok && steps.length > 1 ? <StepList tx={tx} steps={steps} /> : null}
        <Warnings tx={tx} warnings={Array.isArray(job.warnings) ? job.warnings : []} />
      </Well>
      {job.type === "convert" ? <LicenceNotes tx={tx} packages={packages} notes={job.notes ?? []} /> : null}
      <JobLog tx={tx} job={job} />
    </div>
  );
};

/** What to convert: an entry of the import folder, and one of its items (none: all of them) */
type Target = { folder: string; item?: string; lines?: LineMode };

/** What to run once the converter's tools finish installing */
type PendingAction = { kind: "convert"; target: Target } | { kind: "test"; packageId: string };

/** An entry's items, when the launcher lists them, beyond the entry being its one item itself */
const shownItems = (f: ImportFolder): ImportItem[] => {
  const items = Array.isArray(f.items) ? f.items : [];
  return items.length > 1 || (items.length === 1 && items[0].path !== "") ? items : [];
};

export interface LauncherImportsProps {
  /** A conversion wrote a package: the game lists it once it restarts */
  onConverted?: () => void;
  onRestart: () => void;
  /** Changes when something was put in the import folder from the panel: the list is read again */
  refreshSignal?: number;
  /** A package to test (a launcher with "test"), asked for again each time `nonce` changes */
  test?: { packageId: string; nonce: number } | null;
  /** The running or last job, as it changes: the panel's own buttons follow it */
  onJob?: (job: LauncherJob | null) => void;
}

/**
 * The launcher's import folder in the Mods panel: what a player copied there from another game (folders and archives,
 * each with the circuits and cars found in it and a Convert button), the first-use download of the converter's
 * tools, and a conversion's steps, progress and result. Shown only when the game runs under the launcher
 * (launcher/api.go).
 */
export const LauncherImports: React.FC<LauncherImportsProps> = ({ onConverted, onRestart, refreshSignal, test, onJob }) => {
  const tx = useTranslations("menu.modConvert");
  const [presence, setPresence] = useState<LauncherPresence>("none");
  const present = presence === "session";
  const [state, setState] = useState<ImportsState | null>(null);
  const [job, setJob] = useState<LauncherJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The tools' download or repair asked for: what to run once they are in */
  const [askTools, setAskTools] = useState<{ action: PendingAction | null; repair?: boolean } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  /** How long a circuit's conversion searches for the AI's racing lines (the player's last choice) */
  const [lineMode, setLineMode] = useState<LineMode>("quick");
  useEffect(() => setLineMode(savedLineMode()), []);
  /** A start (a conversion, the tools' download) is on its way to the launcher: a second press would only be refused */
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  /** The last job's result was put away */
  const [dismissed, setDismissed] = useState<number | null>(null);
  const mounted = useRef(true);
  /** What to run when the tools' download ends */
  const after = useRef<PendingAction | null>(null);
  /** Jobs already reported to the panel */
  const reported = useRef<Set<number>>(new Set());
  if (job?.state === "running") watchedJobs.add(job.id);

  const refresh = useCallback(async () => {
    try {
      const next = await readImports();
      if (!mounted.current) return;
      setState(next);
      setJob(next.job);
      setError(null);
    } catch (err) {
      if (mounted.current) setError(refusal(tx, err));
    }
  }, [tx]);

  useEffect(() => {
    mounted.current = true;
    void launcherPresence().then((p) => {
      if (!mounted.current) return;
      setPresence(p);
      if (p === "session") void refresh();
    });
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  // A folder copied in while the game was open shows up when the player comes back to it
  useEffect(() => {
    if (!present) return;
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [present, refresh]);

  // Something put in the import folder from the panel
  useEffect(() => {
    if (present && refreshSignal) void refresh();
  }, [present, refreshSignal, refresh]);

  // An archive the launcher is still reading: its circuits and cars show once it has
  const scanning = !!state?.folders.some((f) => f.scanning);
  useEffect(() => {
    if (!scanning) return;
    const timer = window.setTimeout(() => void refresh(), SCAN_POLL_MS);
    return () => window.clearTimeout(timer);
  }, [scanning, state, refresh]);

  const running = job?.state === "running";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      void readJob()
        .then(({ job: next, toolchain }) => {
          if (!mounted.current) return;
          setJob(next);
          setState((s) => (s ? { ...s, toolchain } : s));
        })
        .catch(() => {});
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running]);

  /**
   * Starts a job, one start at a time: a start that is still on its way holds off a second (a double click), and the
   * job started is watched whatever its answer says, so one that ended at once still shows how
   */
  const begin = useCallback(async (start: () => Promise<LauncherJob>): Promise<void> => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    try {
      const started = await start();
      watchedJobs.add(started.id);
      if (mounted.current) setJob(started);
    } finally {
      startingRef.current = false;
      if (mounted.current) setStarting(false);
    }
  }, []);

  const convert = useCallback(
    async (target: Target) => {
      setError(null);
      setDismissed(null);
      try {
        await begin(() => startConvert(target.folder, target.item, target.lines));
      } catch (err) {
        if (!mounted.current) return;
        if (err instanceof LauncherError && err.code === "not-ready") {
          setAskTools({ action: { kind: "convert", target } });
          void refresh();
          return;
        }
        setError(refusal(tx, err));
      }
    },
    [tx, begin, refresh],
  );

  const runTest = useCallback(
    async (packageId: string) => {
      setError(null);
      setDismissed(null);
      try {
        await begin(() => startTest(packageId));
      } catch (err) {
        if (!mounted.current) return;
        if (err instanceof LauncherError && err.code === "not-ready") {
          setAskTools({ action: { kind: "test", packageId } });
          void refresh();
          return;
        }
        setError(refusal(tx, err));
      }
    },
    [tx, begin, refresh],
  );

  // A package's test asked for from the panel's list: a job like a conversion, shown here
  const testNonce = test?.nonce;
  useEffect(() => {
    if (!test || testNonce === undefined) return;
    void runTest(test.packageId);
    // Each request once, by its nonce
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testNonce]);
  useEffect(() => onJob?.(job), [job, onJob]);

  // A job ended: the folder list again, the panel told of a new package, and any action that waited on the tools
  useEffect(() => {
    if (!job || job.state === "running" || reported.current.has(job.id) || !watchedJobs.has(job.id)) return;
    reported.current.add(job.id);
    setCancelling(false);
    void refresh();
    if (job.type === "convert" && job.packages?.length) onConverted?.();
    if (job.type === "toolchain") {
      const pending = after.current;
      after.current = null;
      if (job.state === "done" && pending) {
        if (pending.kind === "convert") void convert(pending.target);
        else void runTest(pending.packageId);
      }
    }
  }, [job, refresh, onConverted, convert, runTest]);

  if (presence === "none") return null;
  if (!present) {
    return (
      <section className="flex flex-col gap-3 border-t border-lc-line pt-4" aria-labelledby="lc-launcher-imports">
        <h3 id="lc-launcher-imports" className="lc-h3 m-0">
          {tx("title")}
        </h3>
        <Well className="px-3.5 py-2.5">
          <p className="lc-body m-0 text-lc-caution">{tx("noSession")}</p>
        </Well>
      </section>
    );
  }

  const tools = state?.toolchain;
  const downloadBytes = (tools?.downloads ?? []).reduce((n, d) => n + d.bytes, 0);
  const totalBytes = downloadBytes + (tools?.pythonApproxBytes ?? 0);
  // A launcher released before items were listed converts a whole entry, and refuses a body that names one
  const itemized = launcherHas(state, "items");
  // A launcher released before the racing-line modes runs the light search, and refuses a body that names one
  const lineModes = launcherHas(state, "lines");

  const onConvert = (target: Target) => {
    if (startingRef.current) return;
    const sent: Target = { folder: target.folder, ...(itemized ? { item: target.item } : {}), ...(lineModes ? { lines: lineMode } : {}) };
    if (tools?.state === "missing") {
      setAskTools({ action: { kind: "convert", target: sent } });
      return;
    }
    void convert(sent);
  };

  const onDownload = async () => {
    const repair = !!askTools?.repair;
    after.current = askTools?.action ?? null;
    setAskTools(null);
    setError(null);
    setDismissed(null);
    try {
      await begin(() => startToolchain(repair ? { repair: true } : undefined));
    } catch (err) {
      after.current = null;
      if (mounted.current) setError(refusal(tx, err));
    }
  };

  const onOpenFolder = async () => {
    try {
      await openLauncherFolder("import");
    } catch (err) {
      if (mounted.current) setError(tx("openFailed", { error: refusal(tx, err) }));
    }
  };

  const onCancel = async () => {
    setCancelling(true);
    after.current = null;
    try {
      await cancelJob();
    } catch {
      setCancelling(false);
    }
  };

  const folders = state?.folders ?? [];
  const showResult = job && job.state !== "running" && watchedJobs.has(job.id) && dismissed !== job.id;
  const canConvert = !!state?.converter.available && tools?.state !== "unsupported";
  /** Whether the running job converts this (an entry's item, or the whole entry, whose item is "" or none) */
  const converting = (folder: string, item?: string) => running && job?.type === "convert" && job.folder === folder && (job.item ?? "") === (item ?? "");
  /** Whether any entry holds a circuit, whose conversion the racing-line mode is for */
  const hasCircuits = folders.some((f) => f.kind.endsWith("-track") || (f.items ?? []).some((it) => it.kind.endsWith("-track")));
  const lineHint = { quick: tx("linesQuickHint"), good: tx("linesGoodHint"), best: tx("linesBestHint") }[lineMode];

  return (
    <section className="flex flex-col gap-3 border-t border-lc-line pt-4" aria-labelledby="lc-launcher-imports">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="lc-launcher-imports" className="lc-h3 m-0">
          {tx("title")}
        </h3>
        <span className="flex flex-wrap items-center gap-2">
          {tools?.state === "ready" && !running && state?.converter.available ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<Icon name="garage" />}
              disabled={starting}
              onClick={() => setAskTools({ action: null, repair: true })}
            >
              {tx("repairTools")}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" icon={<Icon name="refresh" />} onClick={() => void refresh()}>
            {tx("refresh")}
          </Button>
        </span>
      </div>
      <p className="lc-body m-0 max-w-[70ch]">{itemized ? tx("introArchives") : tx("intro")}</p>
      {state ? (
        <Well className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
          <span className="flex min-w-0 flex-col gap-1">
            <span className="lc-hint">{tx("folder")}</span>
            <span className="lc-mono text-[13px] break-all text-lc-chalk">{state.importDir}</span>
          </span>
          <Button size="sm" variant="secondary" icon={<Icon name="browse" />} onClick={() => void onOpenFolder()}>
            {tx("openFolder")}
          </Button>
        </Well>
      ) : null}

      {state && !state.converter.available ? (
        <Well className="px-3.5 py-2.5">
          <p className="lc-body m-0 text-lc-caution">{tx("noConverter")}</p>
        </Well>
      ) : null}
      {tools?.state === "unsupported" ? (
        <Well className="px-3.5 py-2.5">
          <p className="lc-body m-0 text-lc-caution">{tx("toolsUnsupported")}</p>
        </Well>
      ) : null}

      {askTools && tools && !running ? (
        <Well className={cx("flex flex-col gap-2 px-3.5 py-3", TONE_HAIRLINE.info)} role="region" aria-labelledby="lc-tools-title">
          <p id="lc-tools-title" className="lc-body m-0 font-semibold text-lc-chalk">
            {askTools.repair ? tx("toolsRepairTitle") : tx("toolsTitle")}
          </p>
          <p className="lc-body m-0">{askTools.repair ? tx("toolsRepairBody", { size: mb(totalBytes) }) : tx("toolsBody", { size: mb(totalBytes) })}</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {(tools.downloads ?? []).map((d) => (
              <li key={d.name} className="lc-hint m-0">
                <span className="text-lc-chalk">
                  {programName(d.name)} {d.version}
                </span>
                {` · ${mb(d.bytes)} · `}
                <span className="lc-mono text-[12px] break-all">SHA-256 {d.sha256.slice(0, 16)}…</span>
              </li>
            ))}
            <li className="lc-hint m-0">
              <span className="text-lc-chalk">{tx("toolsPython", { version: tools.python ?? "3" })}</span>
              {` · ${tx("about", { size: mb(tools.pythonApproxBytes ?? 0) })}`}
            </li>
          </ul>
          <p className="lc-hint m-0 break-all">{tx("toolsWhere", { dir: tools.dir })}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" icon={<Icon name="download" />} loading={starting} disabled={starting} onClick={() => void onDownload()}>
              {askTools.repair ? tx("toolsRepairConfirm", { size: mb(totalBytes) }) : tx("toolsDownload", { size: mb(totalBytes) })}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAskTools(null)}>
              {tx("notNow")}
            </Button>
          </div>
        </Well>
      ) : null}

      {error ? (
        <Well className="px-3.5 py-2.5" role="alert">
          <p className="lc-body m-0 text-lc-caution">{error}</p>
        </Well>
      ) : null}

      {lineModes && hasCircuits && canConvert ? (
        <Well className="flex flex-col gap-2 px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <span className="lc-body font-semibold text-lc-chalk">{tx("linesLabel")}</span>
            <Segmented
              aria-label={tx("linesLabel")}
              aria-describedby="lc-convert-lines-hint"
              size="sm"
              value={lineMode}
              disabled={running || starting}
              onChange={(next) => {
                setLineMode(next);
                saveLineMode(next);
              }}
              options={[
                { id: "quick", label: tx("linesQuick") },
                { id: "good", label: tx("linesGood") },
                { id: "best", label: tx("linesBest") },
              ]}
            />
          </div>
          <p id="lc-convert-lines-hint" className="lc-hint m-0 max-w-[70ch]">
            {lineHint}
          </p>
        </Well>
      ) : null}

      {job && running ? <JobProgress tx={tx} job={job} python={tools?.python} onCancel={() => void onCancel()} cancelling={cancelling} /> : null}
      {job && showResult ? <JobResult tx={tx} job={job} onRestart={onRestart} onDismiss={() => setDismissed(job.id)} /> : null}

      {state && folders.length === 0 ? (
        <EmptyState icon={<Icon name="browse" />}>{itemized ? tx("emptyArchives") : tx("empty")}</EmptyState>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {folders.map((f) => {
            const hint = folderHint(tx, f, itemized);
            const items = itemized ? shownItems(f) : [];
            const several = items.length > 1;
            const convertible = hint === null && canConvert;
            // One item: the entry's button converts it, by its path (a launcher with items), the row below says where
            const single = itemized && f.items?.length === 1 ? f.items[0].path : undefined;
            return (
              <li key={f.name} className="flex flex-col gap-1.5 border-t border-lc-line py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold text-lc-chalk">{f.name}</span>
                    {hint ? <span className="lc-hint break-words">{hint}</span> : null}
                    {!hint && f.problem ? <span className="lc-hint break-words text-lc-caution">{f.problem}</span> : null}
                  </span>
                  <Badge size="sm" tone={f.available ? "info" : "neutral"} variant="outline">
                    {several
                      ? tx(
                          items.every((it) => it.kind.endsWith("-car"))
                            ? "itemCountCars"
                            : items.every((it) => it.kind.endsWith("-track"))
                              ? "itemCountCircuits"
                              : "itemCount",
                          { count: items.length },
                        )
                      : kindLabel(tx, f.kind)}
                  </Badge>
                  {convertible ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={several ? tx("convertAllNamed", { name: f.name, count: items.length }) : tx("convertNamed", { name: f.name })}
                      loading={converting(f.name, several ? undefined : single)}
                      disabled={running || starting || (several && items.some((it) => !it.available))}
                      onClick={() => onConvert({ folder: f.name, item: several ? undefined : single })}
                    >
                      {several ? tx("convertAll") : tx("convert")}
                    </Button>
                  ) : null}
                </div>
                {items.length ? (
                  <ul className="m-0 flex list-none flex-col gap-1 border-s border-lc-line p-0 ps-3" aria-label={tx("itemsLabel", { name: f.name })}>
                    {items.map((it) => (
                      <li key={it.path} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-lc-chalk">{it.name}</span>
                          {it.path !== it.name ? (
                            <span className="lc-mono truncate text-[12px] text-lc-slate" title={it.path}>
                              {it.path}
                            </span>
                          ) : null}
                          {!it.available ? <span className="lc-hint">{tx("hintNoImporter")}</span> : null}
                        </span>
                        {/* One item's kind is the entry's, on its badge above */}
                        {several ? (
                          <Badge size="sm" tone={it.available ? "info" : "neutral"} variant="outline">
                            {kindLabel(tx, it.kind)}
                          </Badge>
                        ) : null}
                        {several && it.available && canConvert ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={tx("convertNamed", { name: it.name })}
                            loading={converting(f.name, it.path)}
                            disabled={running || starting}
                            onClick={() => onConvert({ folder: f.name, item: it.path })}
                          >
                            {tx("convert")}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
