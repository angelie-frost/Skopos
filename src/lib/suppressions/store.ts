import { mkdir, readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Breakpoint, Check, Grade } from "../types";

/**
 * Accepted deviations.
 *
 * Without this, every legitimate difference between design and build reappears
 * on every scan for ever: the tap target a developer raised to 44px for
 * accessibility, the design that went stale two sprints ago, the live copy that
 * runs longer than the mock. Within a month the report grows a permanent tail
 * of known-wrong rows, people learn to skim past them, and then they skim past
 * the real ones too. That is how internal QA tools die.
 *
 * Three decisions worth knowing:
 *
 * **Keyed on the Figma node, not the DOM.** DOM ids here are positional
 * (`dom-0`, `dom-1`, …), so inserting a section above shifts every id below it
 * and a DOM-keyed suppression would silently detach. Figma node ids survive
 * layer renames, reorders and edits, which makes `figmaNodeId + property` the
 * only pairing that holds across scans.
 *
 * **Suppressions record their premise and go stale when it changes.** You did
 * not accept "ignore padding-left on this card" — you accepted "16px here is
 * fine even though the design says 24px". If the design later says 20px, that
 * decision was never made and the finding must come back. Storing the expected
 * value at acceptance time is what makes that possible, and it is the
 * difference between a suppression list and a blindfold.
 *
 * **Stored as a committable file.** `.skopos/suppressions.json` sits in the
 * repo, so an accepted deviation is a team decision reviewable in a pull
 * request rather than a private setting in one designer's browser.
 */

export interface Suppression {
  id: string;
  /** Stable across scans. The DOM side deliberately is not used. */
  figmaNodeId: string;
  property: string;
  /** Human label, for the management list. Display only — never matched on. */
  layerName: string;
  /** What the design said when this was accepted. Staleness is measured here. */
  acceptedExpected: string;
  /** What the build rendered when this was accepted, for context in the UI. */
  acceptedFound: string;
  /** Required. A suppression without a stated reason is indistinguishable from a bug. */
  reason: string;
  author: string;
  createdAt: string;
  /** ISO date. Null means indefinite. */
  expiresAt: string | null;
  /**
   * Padding can be correct at 1440 and wrong at 390, so an acceptance made on
   * desktop must not silently cover mobile.
   */
  breakpoint: Breakpoint | "all";
}

export type SuppressionInput = Omit<Suppression, "id" | "createdAt">;

/** Why a suppression did not apply, when it didn't. */
export type SuppressionState = "active" | "stale" | "expired";

export interface AppliedSuppression {
  id: string;
  reason: string;
  author: string;
  createdAt: string;
  state: SuppressionState;
  /** Populated when `state` is "stale" — what the design says now. */
  premiseWas?: string;
}

const DIR = join(process.cwd(), ".skopos");
const FILE = join(DIR, "suppressions.json");

export async function readSuppressions(): Promise<Suppression[]> {
  try {
    const raw = await readFile(FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Suppression[]) : [];
  } catch {
    // No file yet is the normal first-run state, not an error.
    return [];
  }
}

async function writeSuppressions(list: Suppression[]): Promise<void> {
  await mkdir(DIR, { recursive: true });
  // Sorted and pretty-printed so the git diff of an acceptance is one readable
  // block rather than a reshuffled blob.
  const sorted = [...list].sort(
    (a, b) => a.figmaNodeId.localeCompare(b.figmaNodeId) || a.property.localeCompare(b.property),
  );
  await writeFile(FILE, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
}

export async function addSuppression(input: SuppressionInput): Promise<Suppression> {
  const list = await readSuppressions();

  const entry: Suppression = { ...input, id: randomUUID(), createdAt: new Date().toISOString() };

  // Re-accepting the same check replaces rather than duplicates — otherwise the
  // file accumulates near-identical rows and the management list becomes noise.
  const rest = list.filter(
    (s) =>
      !(
        s.figmaNodeId === entry.figmaNodeId &&
        s.property === entry.property &&
        s.breakpoint === entry.breakpoint
      ),
  );

  await writeSuppressions([...rest, entry]);
  return entry;
}

export async function removeSuppression(id: string): Promise<boolean> {
  const list = await readSuppressions();
  const next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return false;
  await writeSuppressions(next);
  return true;
}

function stateOf(suppression: Suppression, check: Check): SuppressionState {
  if (suppression.expiresAt && Date.parse(suppression.expiresAt) < Date.now()) return "expired";
  // The premise moved: the design now specifies something else, so this
  // acceptance was never actually made. Surface it rather than honouring it.
  if (suppression.acceptedExpected !== check.expected) return "stale";
  return "active";
}

/**
 * Attaches suppression state to a check.
 *
 * Returns the check unchanged when nothing matches, so callers can map over
 * every check without branching.
 */
export function applySuppression(
  check: Check,
  figmaNodeId: string,
  breakpoint: Breakpoint,
  suppressions: Suppression[],
): Check {
  if (check.grade === "pass") return check;

  const match = suppressions.find(
    (s) =>
      s.figmaNodeId === figmaNodeId &&
      s.property === check.property &&
      (s.breakpoint === "all" || s.breakpoint === breakpoint),
  );
  if (!match) return check;

  const state = stateOf(match, check);

  return {
    ...check,
    suppression: {
      id: match.id,
      reason: match.reason,
      author: match.author,
      createdAt: match.createdAt,
      state,
      premiseWas: state === "stale" ? match.acceptedExpected : undefined,
    },
  };
}

/**
 * A check counts toward grades and scores unless an acceptance is currently
 * standing. Stale and expired acceptances deliberately do not silence anything.
 */
export function isSilenced(check: Check): boolean {
  return check.suppression?.state === "active";
}

export function worstGrade(checks: Check[]): Grade {
  const live = checks.filter((c) => !isSilenced(c));
  if (live.some((c) => c.grade === "fix")) return "fix";
  if (live.some((c) => c.grade === "close")) return "close";
  return "pass";
}
