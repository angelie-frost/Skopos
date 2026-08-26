import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Breakpoint, DqaReport } from "../types";

/**
 * Scan history.
 *
 * The most common thing a designer does after filing DQA issues is re-check
 * them, and without persistence that comparison is done by eye across two
 * reports in two browser tabs. This stores every run and diffs the current one
 * against the last scan of the same target.
 *
 * **Screenshots are stripped before writing.** A full-page JPEG as a data URL
 * runs to hundreds of kilobytes; keeping fifty of them would put the history
 * directory into the tens of megabytes and make the index slow to read. The
 * history answers "did the numbers move", which needs the findings, not the
 * pictures.
 *
 * A "target" is the dev URL plus the Figma node plus the breakpoint. Comparing
 * a desktop scan against a mobile one would be meaningless, so runs only diff
 * against their own target.
 */

const DIR = join(process.cwd(), ".skopos", "history");
const MAX_RUNS = 60;

export interface StoredRun {
  id: string;
  /** Hash of devUrl + figma node + breakpoint. Runs only diff within a target. */
  targetKey: string;
  scannedAt: string;
  devUrl: string;
  figmaUrl: string;
  breakpoint: Breakpoint;
  score: number;
  coveragePercent: number;
  matched: number;
  totalFigmaNodes: number;
  fixCount: number;
  closeCount: number;
  passCount: number;
  suppressedCount: number;
  /**
   * Every failing check, flattened. This is what makes a diff possible — the
   * key survives across runs because it is built from the Figma node id and
   * the property, not from a positional DOM id.
   */
  findings: Array<{
    key: string;
    figmaNodeId: string;
    property: string;
    label: string;
    element: string;
    found: string;
    expected: string;
    grade: "close" | "fix";
  }>;
}

/** Stable across runs. DOM ids are positional, so they cannot be used here. */
function findingKey(figmaNodeId: string, property: string): string {
  return `${figmaNodeId}|${property}`;
}

export function targetKeyFor(devUrl: string, nodeId: string, breakpoint: string): string {
  return createHash("sha1").update(`${devUrl}|${nodeId}|${breakpoint}`).digest("hex").slice(0, 16);
}

export function summarise(report: DqaReport): Omit<StoredRun, "id"> {
  const findings: StoredRun["findings"] = [];

  for (const element of report.elements) {
    for (const check of element.checks) {
      if (check.grade === "pass") continue;
      // A silenced check is not a finding — including it would make every
      // accepted deviation reappear as "still broken" in the diff.
      if (check.suppression?.state === "active") continue;
      findings.push({
        key: findingKey(element.figmaNodeId, check.property),
        figmaNodeId: element.figmaNodeId,
        property: check.property,
        label: check.label,
        element: element.elementName,
        found: check.found,
        expected: check.expected,
        grade: check.grade,
      });
    }
  }

  return {
    targetKey: targetKeyFor(report.meta.devUrl, report.meta.nodeId, report.meta.breakpoint),
    scannedAt: report.meta.scannedAt,
    devUrl: report.meta.devUrl,
    figmaUrl: report.meta.figmaUrl,
    breakpoint: report.meta.breakpoint,
    score: report.score,
    coveragePercent: report.coverage.percent,
    matched: report.coverage.matched,
    totalFigmaNodes: report.coverage.totalFigmaNodes,
    fixCount: report.elements.filter((e) => e.grade === "fix").length,
    closeCount: report.elements.filter((e) => e.grade === "close").length,
    passCount: report.passingCount,
    suppressedCount: report.suppressedCount,
    findings,
  };
}

export async function listRuns(targetKey?: string): Promise<StoredRun[]> {
  try {
    const files = await readdir(DIR);
    const runs: StoredRun[] = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = await readFile(join(DIR, file), "utf8");
        const run = JSON.parse(raw) as StoredRun;
        if (!targetKey || run.targetKey === targetKey) runs.push(run);
      } catch {
        // A truncated file from an interrupted write shouldn't take out the
        // whole history. Skip it.
      }
    }
    return runs.sort((a, b) => Date.parse(b.scannedAt) - Date.parse(a.scannedAt));
  } catch {
    return [];
  }
}

export async function saveRun(report: DqaReport): Promise<StoredRun> {
  const run: StoredRun = { id: randomUUID(), ...summarise(report) };

  await mkdir(DIR, { recursive: true });
  await writeFile(join(DIR, `${run.id}.json`), JSON.stringify(run), "utf8");

  await pruneOldRuns();
  return run;
}

/** Oldest-first eviction, so the directory can't grow without bound. */
async function pruneOldRuns(): Promise<void> {
  try {
    const files = await readdir(DIR);
    if (files.length <= MAX_RUNS) return;

    const stamped = await Promise.all(
      files.map(async (file) => ({
        file,
        mtime: (await stat(join(DIR, file)).catch(() => null))?.mtimeMs ?? 0,
      })),
    );
    stamped.sort((a, b) => a.mtime - b.mtime);

    for (const { file } of stamped.slice(0, files.length - MAX_RUNS)) {
      await unlink(join(DIR, file)).catch(() => {});
    }
  } catch {
    /* pruning is best-effort */
  }
}

export async function clearHistory(): Promise<void> {
  try {
    const files = await readdir(DIR);
    await Promise.all(files.map((f) => unlink(join(DIR, f)).catch(() => {})));
  } catch {
    /* nothing stored yet */
  }
}

/* ------------------------------------------------------------------ */
/* Diffing                                                            */
/* ------------------------------------------------------------------ */

export interface RunDelta {
  previousAt: string;
  scoreDelta: number;
  coverageDelta: number;
  /** Present last time, gone now. */
  fixed: StoredRun["findings"];
  /** Absent last time, present now. A regression. */
  introduced: StoredRun["findings"];
  /** Present both times, values unchanged. */
  unchanged: number;
  /**
   * Present both times but the measured value moved. Worth separating: a
   * padding that went 8px → 20px against a 24px spec is progress, and rolling
   * it in with "still broken" hides that someone is working on it.
   */
  changed: Array<{
    key: string;
    label: string;
    element: string;
    was: string;
    now: string;
    expected: string;
  }>;
}

export function diffRuns(current: StoredRun, previous: StoredRun): RunDelta {
  const prevByKey = new Map(previous.findings.map((f) => [f.key, f]));
  const currByKey = new Map(current.findings.map((f) => [f.key, f]));

  const fixed = previous.findings.filter((f) => !currByKey.has(f.key));
  const introduced = current.findings.filter((f) => !prevByKey.has(f.key));

  const changed: RunDelta["changed"] = [];
  let unchanged = 0;

  for (const finding of current.findings) {
    const before = prevByKey.get(finding.key);
    if (!before) continue;
    if (before.found === finding.found) {
      unchanged++;
    } else {
      changed.push({
        key: finding.key,
        label: finding.label,
        element: finding.element,
        was: before.found,
        now: finding.found,
        expected: finding.expected,
      });
    }
  }

  return {
    previousAt: previous.scannedAt,
    scoreDelta: current.score - previous.score,
    coverageDelta: current.coveragePercent - previous.coveragePercent,
    fixed,
    introduced,
    unchanged,
    changed,
  };
}

/**
 * Saves the current report and diffs it against the previous run of the same
 * target. Returns null for a first scan, which the UI renders as "no previous
 * run" rather than as a delta of zero — those are different statements.
 */
export async function recordAndDiff(report: DqaReport): Promise<RunDelta | null> {
  const targetKey = targetKeyFor(
    report.meta.devUrl,
    report.meta.nodeId,
    report.meta.breakpoint,
  );

  // Read before writing, so the current run isn't its own predecessor.
  const history = await listRuns(targetKey);
  const previous = history[0] ?? null;

  const current = await saveRun(report);
  return previous ? diffRuns(current, previous) : null;
}
