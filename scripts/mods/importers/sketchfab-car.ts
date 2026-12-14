/**
 * A Sketchfab or other glTF car as a LibreCorsa mod package. The Python porter separates the body and four wheel
 * assemblies into the game's car rig; embedded source metadata and nearby licence statements travel into the package.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { VEHICLE_CLASS_META, VEHICLE_CLASS_OF } from "../../../src/lib/cars/vehicle-class";
import { packageCar } from "../lib/car-package";
import { classBase, classLabel, classOption, classSoundCar, PHYSICS_BASES } from "../lib/car-classes";
import { importTarget, PACKAGE_USAGE, parseImportArgs, type Importer } from "../lib/importer";
import { creditLicence, carriedName, licenceTextFiles, mergeReadings, readLicenceText, statementFiles, type LicenceReading, type Statement } from "../lib/licences";
import { localIdFrom, packageCredit, type SourceCredit } from "../lib/manifest-file";
import { report } from "../lib/package-check";
import { runPython } from "../lib/toolchain";

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function glbMetadata(file: string): JsonRecord {
  const glb = readFileSync(file);
  if (glb.length < 20 || glb.readUInt32LE(0) !== 0x46546c67 || glb.readUInt32LE(4) !== 2) {
    throw new Error(`${file}: expected a binary glTF 2.0 (.glb) file`);
  }
  const declaredLength = glb.readUInt32LE(8);
  const jsonLength = glb.readUInt32LE(12);
  if (declaredLength > glb.length || jsonLength > declaredLength - 20 || glb.readUInt32LE(16) !== 0x4e4f534a) {
    throw new Error(`${file}: its glTF JSON chunk is damaged`);
  }
  let document: unknown;
  try {
    document = JSON.parse(glb.toString("utf8", 20, 20 + jsonLength).replace(/\0+$/g, "").trim());
  } catch {
    throw new Error(`${file}: its glTF JSON chunk is not valid JSON`);
  }
  if (!isRecord(document) || !isRecord(document.asset)) return {};
  return isRecord(document.asset.extras) ? document.asset.extras : {};
}

function sourceCredit(extras: JsonRecord, settings: JsonRecord): SourceCredit {
  const overrides = isRecord(settings.credit) ? settings.credit : {};
  const author = text(extras.author) ?? "";
  const authorLink = /\((https?:\/\/[^)]+)\)\s*$/.exec(author)?.[1];
  const licence = text(overrides.license) ?? text(extras.license);
  const licenceLink = licence ? /\((https?:\/\/[^)]+)\)/.exec(licence)?.[1] : undefined;
  return {
    author: text(overrides.author) ?? (author.replace(/\s*\(https?:\/\/[^)]+\)\s*$/, "").trim() || undefined),
    url: text(overrides.url) ?? text(extras.source),
    authorUrl: text(overrides.authorUrl) ?? authorLink,
    license: licence,
    licenseUrl: text(overrides.licenseUrl) ?? licenceLink,
    note: text(overrides.note),
  };
}

function statementsForSource(files: Statement[], filename: string, title: string): { statement: Statement; text: string }[] {
  const fileName = filename.toLowerCase();
  const sourceTitle = title.toLowerCase();
  return files.flatMap((statement) => {
    const references = [...statement.text.matchAll(/\b[\w .-]+\.(?:glb|zip|rar|7z)\b/gi)].map((match) => match[0].trim().toLowerCase());
    if (new Set(references).size < 2) return [{ statement, text: statement.text }];
    const lines = statement.text.split(/\r?\n/);
    const entries = lines.flatMap((line, index) =>
      /\.(?:glb|zip|rar|7z)\b/i.test(line) ? [{ line, index }] : [],
    );
    const selected = entries.find(({ line }) => line.toLowerCase().includes(fileName)) ??
      entries.find(({ line }) => sourceTitle && line.toLowerCase().includes(sourceTitle));
    if (!selected) return [];
    const first = entries[0].index;
    const next = entries.find(({ index }) => index > selected.index)?.index ?? lines.length;
    const text = [...lines.slice(0, first), ...lines.slice(selected.index, next)].join("\n");
    return [{ statement, text }];
  });
}

function licenceReading(credit: SourceCredit, statements: { statement: Statement; text: string }[]): LicenceReading {
  const readings = statements.map(({ statement, text }) =>
    text === statement.text ? statement.reading : readLicenceText(text),
  );
  if (credit.license) readings.push(readLicenceText(credit.license, { field: true }));
  if (!readings.some((reading) => reading.licences.length || reading.problems.length)) {
    readings.push({ licences: [], problems: ["the source names no licence this tool knows"], holders: [] });
  }
  return mergeReadings(readings);
}

const validSwatch = (value: unknown): value is [string, string] | [string, string, string] =>
  Array.isArray(value) && (value.length === 2 || value.length === 3) && value.every((colour) => typeof colour === "string" && /^#[\da-f]{6}$/i.test(colour));

function inferClass(title: string): "gt3" | "hypercar" {
  if (/\b(?:499p|lmdh|lmh|hypercar|valkyrie)\b/i.test(title)) return "hypercar";
  return "gt3";
}

const importer: Importer = {
  summary: "a car model in a Sketchfab or other glTF binary file (.glb)",
  usage: `<car.glb> [--settings <car.json>] [--id <car id>] [--class <class>] [--base <vehicle model>]
  --settings <file>        wheel and car settings (default: the GLB's name with .json)
  --id <id>                the car's id in the package (default: made from its name)
  --class <class>          one of the game's classes (default: inferred from the car's name, else gt3)
  --base <model>           the physics model to borrow (default: the class's usual model)
${PACKAGE_USAGE}`,
  async run(argv) {
    const { values, positionals } = parseImportArgs(argv, {
      settings: { type: "string" },
      id: { type: "string" },
      class: { type: "string" },
      base: { type: "string" },
    });
    const glb = positionals[0] && resolve(positionals[0]);
    if (!glb || !existsSync(glb)) throw new Error("name the car's binary glTF file (.glb)");
    const defaultSettings = glb.replace(/\.glb$/i, ".json");
    const settingsPath = values.settings ? resolve(values.settings) : existsSync(defaultSettings) ? defaultSettings : undefined;
    if (values.settings && !existsSync(settingsPath!)) throw new Error(`${settingsPath}: settings file not found`);
    const settings = settingsPath ? JSON.parse(readFileSync(settingsPath, "utf8")) as unknown : {};
    if (!isRecord(settings)) throw new Error(`${settingsPath ?? "settings"}: settings must be a JSON object`);
    const extras = glbMetadata(glb);
    const creditSource = sourceCredit(extras, settings);
    const sourceStatements = statementsForSource(
      statementFiles(dirname(glb)),
      basename(glb),
      text(extras.title) ?? basename(glb, ".glb"),
    );
    const reading = licenceReading(creditSource, sourceStatements);
    const licence = creditLicence(reading);
    const credit = packageCredit({
      ...creditSource,
      license: licence.license,
      licenseUrl: licence.licenseUrl,
      note: [creditSource.note, licence.note].filter(Boolean).join("; ") || undefined,
    });
    const title = text(settings.name) ?? text(settings.title) ?? text(extras.title) ?? basename(glb, ".glb");
    const localId = localIdFrom(values.id ?? basename(glb, ".glb"));
    const carClass = classOption(values.class ?? text(settings.class)) ?? inferClass(title);
    const requestedBase = values.base ?? text(settings.base);
    const base = requestedBase
      ? PHYSICS_BASES.find((id) => id === requestedBase)
      : classBase(carClass);
    if (!base) throw new Error(requestedBase ? `unknown or unsupported physics base ${requestedBase}` : `the ${carClass} class has no base physics model`);
    if (VEHICLE_CLASS_OF[base] !== carClass) {
      throw new Error(`${base} belongs to the ${VEHICLE_CLASS_OF[base]} class, not ${carClass}`);
    }
    const yearValue = settings.year;
    const yearFromTitle = /\b(?:19|20)\d{2}\b/.exec(title)?.[0];
    const year = yearValue === undefined ? Number(yearFromTitle ?? 2024) : typeof yearValue === "number" ? yearValue : Number.NaN;
    if (!Number.isInteger(year) || year < 1886 || year > 2100) throw new Error("settings year must be a whole year from 1886 to 2100");
    const paint = isRecord(settings.paint) ? settings.paint : {};
    const swatch: [string, string] | [string, string, string] = validSwatch(paint.swatch) ? paint.swatch : ["#245A86", "#E6E6E6"];
    const paintName = text(paint.name) ?? "Original";
    const paintId = localIdFrom(text(paint.id) ?? paintName);
    const { info, packageDir } = importTarget(values, {
      author: credit.author,
      name: title,
      credit,
      description: text(settings.description),
      folder: dirname(glb),
    });

    const work = mkdtempSync(join(tmpdir(), "sketchfab-car-"));
    const model = join(work, `${localId}.glb`);
    try {
      runPython("scripts/cars/port_sketchfab_car.py", [
        glb,
        model,
        ...(settingsPath ? ["--settings", settingsPath] : []),
      ]);
      const extraFiles = [
        ...sourceStatements.map(({ statement, text }, index) => {
          let from = statement.path;
          if (text !== statement.text) {
            from = join(work, `source-${index + 1}.txt`);
            writeFileSync(from, text);
          }
          return { from, to: `sources/${localId}-${index + 1}-${carriedName(localId, statement.file)}` };
        }),
        ...licenceTextFiles(reading).map((file) => ({ from: file.from, to: file.name })),
      ];
      const out = packageCar({
        packageDir,
        info,
        model,
        car: {
          localId,
          title,
          sub: `${year} · ${classLabel(carClass)}`,
          badge: VEHICLE_CLASS_META[carClass].short,
          classId: carClass,
          year,
          base,
          credit,
        },
        paint: { id: paintId, name: paintName, swatch },
        sound: { car: classSoundCar(carClass) },
        extraFiles,
      });
      report(packageDir, out.checked);
      console.log(`      ${out.contentId} in ${packageDir}`);
      if (!out.checked.ok) throw new Error(`${packageDir}: the package fails the game's checks (above)`);
      return packageDir;
    } finally {
      if (values["keep-build"]) console.log(`      kept converter files in ${work}`);
      else rmSync(work, { recursive: true, force: true });
    }
  },
};

export default importer;
