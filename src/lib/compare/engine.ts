import { deltaE, parseCssColor } from "../color";
import { DEFAULT_TOLERANCES, fontsEquivalent, type Tolerances } from "./tolerances";
import {
  applySuppression,
  isSilenced,
  worstGrade,
  type Suppression,
} from "../suppressions/store";
import type { DiagnosedNode } from "./match";
import {
  accessibilityChecks,
  assetChecks,
  borderChecks,
  invariantChecks,
  overlapChecks,
  shadowChecks,
} from "./rules";
import { collapseTextWrappers } from "./collapse";
import { matchNodes, type MatchOptions, type MatchPair } from "./match";
import type { Breakpoint, Coverage } from "../types";
import type {
  Category,
  TextRun,
  CategoryGroup,
  CategoryScore,
  Check,
  Grade,
  Issue,
  SpecNode,
  UnmatchedNode,
} from "../types";

/**
 * The comparison engine.
 *
 * Design rule followed throughout: **a check is only emitted when both sides
 * have a value to compare.** A missing Figma line-height is not a DOM bug, and
 * inventing a comparison to fill the report is how these tools lose trust.
 */

export interface CompareOptions {
  /** Accepted deviations. Applied per check, before grading. */
  suppressions?: Suppression[];
  /** Which viewport this scan ran at — acceptances can be breakpoint-scoped. */
  breakpoint?: Breakpoint;
  /** Viewport width in px, for the overflow invariant. */
  viewportWidth?: number;
  wcag?: "AA" | "AAA";
  tolerances?: Partial<Tolerances>;
  match?: MatchOptions;
  /** Section label lookup, keyed by DOM node id. */
  sections?: Map<string, string>;
}

export interface CompareOutput {
  /** Every matched element, passing and failing alike, worst-graded first. */
  elements: Issue[];
  /** Every check, passing included, pivoted by category. */
  byCategory: CategoryGroup[];
  passingCount: number;
  coverage: Coverage;
  suppressedCount: number;
  staleSuppressionCount: number;
  score: number;
  categories: CategoryScore[];
  unmatched: UnmatchedNode[];
}

export function compare(
  domNodes: SpecNode[],
  figmaNodes: SpecNode[],
  options: CompareOptions = {},
): CompareOutput {
  const tol: Tolerances = { ...DEFAULT_TOLERANCES, ...options.tolerances } as Tolerances;
  const suppressions = options.suppressions ?? [];
  const viewportWidth = options.viewportWidth ?? 1440;

  // Overlap is a whole-tree question, so it runs once and is indexed rather
  // than recomputed inside the per-element loop.
  const overlapsByNode = new Map<string, Check[]>();
  for (const { nodeId, check } of overlapChecks(domNodes)) {
    const list = overlapsByNode.get(nodeId);
    if (list) list.push(check);
    else overlapsByNode.set(nodeId, [check]);
  }
  const breakpoint = options.breakpoint ?? "desktop";
  const matched = matchNodes(domNodes, figmaNodes, options.match);
  const { unmatchedDom, unmatchedFigma } = matched;

  // A Figma pill is a frame wrapping a text layer; the DOM renders both as one
  // element. Without this the span pairs with the text layer and every box
  // check compares against the words rather than the pill. See collapse.ts.
  const { pairs } = collapseTextWrappers(matched.pairs, figmaNodes);

  // Every matched pair is retained, including the ones where nothing fails.
  // The previous version incremented a counter and dropped the checks, which
  // made "what is this element measuring right now?" unanswerable — the exact
  // question a spec audit is trying to ask.
  const elements: Issue[] = [];

  for (const pair of pairs) {
    const rawChecks: Check[] = [
      ...typographyChecks(pair, tol),
      ...colorChecks(pair, tol),
      ...spacingChecks(pair, tol),
      ...layoutChecks(pair, tol),
      ...borderChecks(pair, tol),
      ...shadowChecks(pair),
      ...assetChecks(pair),
      ...accessibilityChecks(pair, tol, options.wcag ?? "AA"),
      // Structural invariants compare against a standard rather than a spec,
      // so they attach to the matched element but need no Figma counterpart.
      ...invariantChecks(pair.dom, { viewportWidth }),
      ...(overlapsByNode.get(pair.dom.id) ?? []),
    ];

    if (!rawChecks.length) continue;

    // Acceptances are attached before grading, so a silenced check never
    // reaches the score. Stale and expired ones pass through untouched and
    // still count — see the note in suppressions/store.ts.
    const checks = suppressions.length
      ? rawChecks.map((check) => applySuppression(check, pair.figma.id, breakpoint, suppressions))
      : rawChecks;

    const silenced = checks.filter(isSilenced);
    const failing = checks.filter((c) => c.grade !== "pass" && !isSilenced(c));

    elements.push({
      id: `${pair.dom.id}__${pair.figma.id}`,
      selector: pair.dom.selector ?? pair.dom.name,
      elementName: pair.dom.name,
      figmaLayerName: pair.figma.name,
      figmaNodeId: pair.figma.id,
      matchConfidence: round(pair.confidence, 2),
      rect: pair.dom.rect,
      section: options.sections?.get(pair.dom.id) ?? "document",
      checks,
      grade: worstGrade(checks),
      score: elementScore(checks),
      suppressedCount: silenced.length,
    });
  }

  const passingCount = elements.filter((element) => element.grade === "pass").length;

  const allChecks = elements.flatMap((element) => element.checks);
  const suppressedCount = allChecks.filter(isSilenced).length;
  const staleSuppressionCount = allChecks.filter(
    (check) => check.suppression && check.suppression.state !== "active",
  ).length;

  // Coverage decides whether the score means anything. A page where only a
  // fifth of the design matched can post a high number purely because so little
  // was measured, and without this beside it nobody can tell those apart.
  const totalFigmaNodes = pairs.length + unmatchedFigma.length;
  const coverage: Coverage = {
    matched: pairs.length,
    totalFigmaNodes,
    percent: totalFigmaNodes ? Math.round((pairs.length / totalFigmaNodes) * 100) : 0,
    confidentMatches: pairs.filter((p) => p.confidence >= tol.scoreConfidenceFloor).length,
  };

  // Worst first, then by how much of the viewport the element occupies — a
  // broken hero outranks a broken footnote even at the same grade. Passing
  // elements sort to the bottom rather than being interleaved.
  elements.sort((a, b) => {
    const byGrade = gradeRank(b.grade) - gradeRank(a.grade);
    if (byGrade !== 0) return byGrade;
    return b.rect.width * b.rect.height - a.rect.width * a.rect.height;
  });

  const categories = scoreByCategory(elements, tol);

  return {
    elements,
    byCategory: pivotByCategory(elements, categories),
    passingCount,
    coverage,
    suppressedCount,
    staleSuppressionCount,
    score: overallScore(categories, tol),
    categories,
    unmatched: [
      ...unmatchedDom.map((n) => toUnmatched(n, "dom")),
      ...unmatchedFigma.map((n) => toUnmatched(n, "figma")),
    ],
  };
}

// ---------------------------------------------------------------- typography

function typographyChecks({ dom, figma }: MatchPair, tol: Tolerances): Check[] {
  const d = dom.typography;
  const f = figma.typography;
  if (!d || !f) return [];

  const checks: Check[] = [];
  const id = (p: string) => `${dom.id}:${p}`;

  if (d.fontFamily && f.fontFamily) {
    const equivalent = fontsEquivalent(d.fontFamily, f.fontFamily);
    checks.push({
      id: id("font-family"),
      category: "typography",
      property: "font-family",
      label: "Font family",
      found: d.fontFamily,
      expected: f.fontFamily,
      delta: null,
      deltaUnit: null,
      closeBand: null,
      fixBand: null,
      // A wrong family is never "close" — it's either the right face or the
      // browser silently fell back, which changes every metric downstream.
      grade: equivalent ? "pass" : "fix",
      cssFix: equivalent ? null : `font-family: "${f.fontFamily}", sans-serif;`,
    });
  }

  // Font size and weight are compared across *all* runs in the block when either
  // side has more than one, so a bold word in a regular sentence is checked
  // against the set of weights the design actually specifies.
  const domRuns = dom.textRuns;
  const figmaRuns = figma.textRuns;
  const isMixed = (domRuns?.length ?? 1) > 1 || (figmaRuns?.length ?? 1) > 1;

  if (isMixed && domRuns && figmaRuns) {
    checks.push(
      ...runSet({
        id: id("font-weight"),
        property: "font-weight",
        label: "Font weights",
        found: distinct(domRuns, "fontWeight"),
        expected: distinct(figmaRuns, "fontWeight"),
        band: tol.typography.fontWeight,
        suffix: "",
      }),
      ...runSet({
        id: id("font-size"),
        property: "font-size",
        label: "Font sizes",
        found: distinct(domRuns, "fontSize"),
        expected: distinct(figmaRuns, "fontSize"),
        band: tol.typography.fontSizePx,
        suffix: "px",
      }),
    );
  } else {
    checks.push(
      ...numeric({
        id: id("font-weight"),
        category: "typography",
        property: "font-weight",
        label: "Font weight",
        found: d.fontWeight,
        expected: f.fontWeight,
        band: tol.typography.fontWeight,
        unit: "wt",
        suffix: "",
      }),
      ...numeric({
        id: id("font-size"),
        category: "typography",
        property: "font-size",
        label: "Font size",
        found: d.fontSize,
        expected: f.fontSize,
        band: tol.typography.fontSizePx,
        unit: "px",
      }),
    );
  }

  checks.push(
    ...numeric({
      id: id("line-height"),
      category: "typography",
      property: "line-height",
      label: "Line height",
      found: d.lineHeight,
      expected: f.lineHeight,
      band: tol.typography.lineHeightPx,
      unit: "px",
    }),
    ...numeric({
      id: id("letter-spacing"),
      category: "typography",
      property: "letter-spacing",
      label: "Letter spacing",
      found: d.letterSpacing,
      expected: f.letterSpacing,
      band: tol.typography.letterSpacingPx,
      unit: "px",
      precision: 2,
    }),
  );

  if (d.textTransform && f.textTransform && d.textTransform !== f.textTransform) {
    checks.push({
      id: id("text-transform"),
      category: "typography",
      property: "text-transform",
      label: "Text transform",
      found: d.textTransform,
      expected: f.textTransform,
      delta: null,
      deltaUnit: null,
      closeBand: null,
      fixBand: null,
      grade: "fix",
      cssFix: `text-transform: ${f.textTransform};`,
    });
  }

  return checks;
}

// --------------------------------------------------------------------- color

function colorChecks({ dom, figma }: MatchPair, tol: Tolerances): Check[] {
  const checks: Check[] = [];

  // Mixed text colours (a link inside a paragraph) are compared as sets, for the
  // same reason as weights: the block reports only its base colour.
  const domRuns = dom.textRuns;
  const figmaRuns = figma.textRuns;
  const domColors = domRuns ? distinctColors(domRuns) : [];
  const figmaColors = figmaRuns ? distinctColors(figmaRuns) : [];

  if (domColors.length > 1 || figmaColors.length > 1) {
    checks.push(...colorSet(`${dom.id}:color`, domColors, figmaColors, tol.color.text));
  }

  const pairs: Array<[string, string, string, string | null, string | null, { close: number; fix: number }]> = [
    // Skipped below when the block has mixed colours — the set check covers it.
    ["color", "Text colour", "color", dom.color, figma.color, tol.color.text],
    ["background-color", "Background", "background-color", dom.backgroundColor, figma.backgroundColor, tol.color.surface],
    ["border-color", "Border colour", "border-color", dom.borderColor, figma.borderColor, tol.color.border],
  ];

  for (const [key, label, property, found, expected, band] of pairs) {
    if (!found || !expected) continue;
    if (key === "color" && (domColors.length > 1 || figmaColors.length > 1)) continue;
    const distance = deltaE(parseCssColor(found), parseCssColor(expected));
    if (distance === null) continue;

    const grade = gradeFor(distance, band);
    checks.push({
      id: `${dom.id}:${key}`,
      category: "color",
      property,
      label,
      found,
      expected,
      delta: round(distance, 2),
      deltaUnit: "ΔE",
      closeBand: band.close,
      fixBand: band.fix,
      grade,
      cssFix: grade === "pass" ? null : `${property}: ${expected};`,
    });
  }

  return checks;
}

// ------------------------------------------------------------------ spacing

function spacingChecks({ dom, figma }: MatchPair, tol: Tolerances): Check[] {
  const checks: Check[] = [];
  const sides = ["Top", "Right", "Bottom", "Left"] as const;

  for (const side of sides) {
    const key = `padding${side}` as const;
    checks.push(
      ...numeric({
        id: `${dom.id}:padding-${side.toLowerCase()}`,
        category: "spacing",
        property: `padding-${side.toLowerCase()}`,
        label: `Padding ${side.toLowerCase()}`,
        found: dom.spacing[key],
        expected: figma.spacing[key],
        band: tol.spacing.paddingPx,
        unit: "px",
      }),
    );
  }

  // Only compare gap when both sides actually use a flow layout — Figma reports
  // itemSpacing on non-auto-layout frames as a meaningless 0.
  if (dom.layoutMode !== "none" && figma.layoutMode !== "none") {
    checks.push(
      ...numeric({
        id: `${dom.id}:gap`,
        category: "spacing",
        property: "gap",
        label: "Gap",
        found: dom.spacing.gap,
        expected: figma.spacing.gap,
        band: tol.spacing.gapPx,
        unit: "px",
      }),
    );
  }

  if (dom.borderRadius && figma.borderRadius) {
    const uniform = figma.borderRadius.every((r) => r === figma.borderRadius![0]);
    const corners = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;

    if (uniform && dom.borderRadius.every((r) => r === dom.borderRadius![0])) {
      checks.push(
        ...numeric({
          id: `${dom.id}:border-radius`,
          category: "spacing",
          property: "border-radius",
          label: "Corner radius",
          found: dom.borderRadius[0],
          expected: figma.borderRadius[0],
          band: tol.spacing.radiusPx,
          unit: "px",
        }),
      );
    } else {
      corners.forEach((corner, i) => {
        checks.push(
          ...numeric({
            id: `${dom.id}:radius-${corner}`,
            category: "spacing",
            property: `border-${corner}-radius`,
            label: `Radius ${corner.replace("-", " ")}`,
            found: dom.borderRadius![i],
            expected: figma.borderRadius![i],
            band: tol.spacing.radiusPx,
            unit: "px",
          }),
        );
      });
    }
  }

  return checks;
}

// ------------------------------------------------------------------- layout

function layoutChecks({ dom, figma }: MatchPair, tol: Tolerances): Check[] {
  const checks: Check[] = [
    ...numeric({
      id: `${dom.id}:width`,
      category: "layout",
      property: "width",
      label: "Width",
      found: dom.rect.width,
      expected: figma.rect.width,
      band: tol.layout.sizePx,
      unit: "px",
    }),
  ];

  // Height is skipped for anything whose height is decided by its own text.
  //
  // The role test alone was too narrow: an <a> is role "interactive", so a
  // single-line footer link escaped it, and its height is nothing but its line
  // height. That produced two findings for one root cause — "line-height 19.6
  // vs 14" and "height 19.6 vs 14" — where fixing the first fixes the second.
  //
  // Live copy also wraps to a different number of lines than a mockup, which is
  // legitimate rather than a defect, so text-driven height is not comparable in
  // either direction.
  const heightIsTextDriven = dom.role === "text" || (dom.text != null && dom.text.length > 0);

  if (!heightIsTextDriven) {
    checks.push(
      ...numeric({
        id: `${dom.id}:height`,
        category: "layout",
        property: "height",
        label: "Height",
        found: dom.rect.height,
        expected: figma.rect.height,
        band: tol.layout.sizePx,
        unit: "px",
      }),
    );
  }

  // Horizontal position is meaningful; vertical is dominated by content drift.
  const dx = dom.rect.x - figma.rect.x;
  if (Math.abs(dx) > tol.layout.positionPx.close) {
    checks.push({
      id: `${dom.id}:offset-x`,
      category: "layout",
      property: "left",
      label: "Horizontal position",
      found: `${round(dom.rect.x, 1)}px`,
      expected: `${round(figma.rect.x, 1)}px`,
      delta: round(dx, 1),
      deltaUnit: "px",
      closeBand: tol.layout.positionPx.close,
      fixBand: tol.layout.positionPx.fix,
      grade: gradeFor(Math.abs(dx), tol.layout.positionPx),
      cssFix: null, // No honest one-liner exists; this is a layout conversation.
    });
  }

  if (dom.layoutMode !== figma.layoutMode && figma.layoutMode !== "none") {
    checks.push({
      id: `${dom.id}:flex-direction`,
      category: "layout",
      property: "flex-direction",
      label: "Stack direction",
      found: dom.layoutMode === "none" ? "not a flex container" : dom.layoutMode,
      expected: figma.layoutMode,
      delta: null,
      deltaUnit: null,
      closeBand: null,
      fixBand: null,
      grade: "fix",
      cssFix: `display: flex;\nflex-direction: ${figma.layoutMode};`,
    });
  }

  return checks;
}

// ------------------------------------------------------------------ helpers

/**
 * Set-membership comparison for a property that legitimately holds several
 * values in one block.
 *
 * Semantics differ deliberately from the scalar check. Equality is the wrong
 * question here — the useful one is "is every value the build renders among the
 * values the design specifies?". Each found value is graded against its
 * *nearest* expected value, and the block takes the worst of those grades. An
 * expected value the build never renders is reported as "close" rather than
 * "fix": missing emphasis is worth surfacing, but it is a different and usually
 * milder problem than rendering a weight nobody specified.
 */
function runSet(args: {
  id: string;
  property: string;
  label: string;
  found: number[];
  expected: number[];
  band: { close: number; fix: number };
  suffix: string;
}): Check[] {
  const { found, expected, band, suffix } = args;
  if (!found.length || !expected.length) return [];

  let worst: Grade = "pass";
  let largestDelta = 0;

  for (const value of found) {
    const nearest = closestTo(value, expected);
    const delta = value - nearest;
    const grade = gradeFor(Math.abs(delta), band);
    if (gradeRank(grade) > gradeRank(worst)) worst = grade;
    if (Math.abs(delta) > Math.abs(largestDelta)) largestDelta = delta;
  }

  // A specified value the build never produces — e.g. the design bolds a word
  // and the build doesn't.
  const unrendered = expected.filter(
    (value) => Math.abs(value - closestTo(value, found)) > band.close,
  );
  if (unrendered.length && worst === "pass") worst = "close";

  const format = (values: number[]) => values.map((v) => `${v}${suffix}`).join(", ");

  return [
    {
      id: args.id,
      category: "typography",
      property: args.property,
      label: args.label,
      found: format(found),
      expected: format(expected),
      delta: worst === "pass" ? 0 : round(largestDelta, 1),
      deltaUnit: suffix === "px" ? "px" : "wt",
      closeBand: band.close,
      fixBand: band.fix,
      grade: worst,
      // No single-declaration fix exists for a mixed block: the correction lands
      // on the inline element, which this selector doesn't address.
      cssFix: null,
    },
  ];
}

/** Colour equivalent of runSet, graded in ΔE. */
function colorSet(
  id: string,
  found: string[],
  expected: string[],
  band: { close: number; fix: number },
): Check[] {
  if (!found.length || !expected.length) return [];

  let worst: Grade = "pass";
  let largestDistance = 0;

  for (const hex of found) {
    const distances = expected
      .map((candidate) => deltaE(parseCssColor(hex), parseCssColor(candidate)))
      .filter((d): d is number => d !== null);
    if (!distances.length) continue;

    const nearest = Math.min(...distances);
    const grade = gradeFor(nearest, band);
    if (gradeRank(grade) > gradeRank(worst)) worst = grade;
    if (nearest > largestDistance) largestDistance = nearest;
  }

  return [
    {
      id,
      category: "color",
      property: "color",
      label: "Text colours",
      found: found.join(", "),
      expected: expected.join(", "),
      delta: round(largestDistance, 2),
      deltaUnit: "ΔE",
      closeBand: band.close,
      fixBand: band.fix,
      grade: worst,
      cssFix: null,
    },
  ];
}

function distinct(runs: TextRun[], key: "fontWeight" | "fontSize"): number[] {
  const values = runs
    .map((run) => run[key])
    .filter((value): value is number => value !== null);
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

function distinctColors(runs: TextRun[]): string[] {
  const values = runs.map((run) => run.color).filter((value): value is string => value !== null);
  return Array.from(new Set(values));
}

function closestTo(value: number, candidates: number[]): number {
  return candidates.reduce(
    (best, candidate) => (Math.abs(candidate - value) < Math.abs(best - value) ? candidate : best),
    candidates[0],
  );
}

interface NumericArgs {
  id: string;
  category: Category;
  property: string;
  label: string;
  found: number | null;
  expected: number | null;
  band: { close: number; fix: number };
  unit: "px" | "wt";
  suffix?: string;
  precision?: number;
}

/** Returns an array so callers can spread — empty when the check isn't valid. */
function numeric(args: NumericArgs): Check[] {
  const { found, expected } = args;
  if (found === null || expected === null) return [];

  const suffix = args.suffix ?? (args.unit === "px" ? "px" : "");
  const precision = args.precision ?? 1;
  const delta = found - expected;
  const grade = gradeFor(Math.abs(delta), args.band);

  return [
    {
      id: args.id,
      category: args.category,
      property: args.property,
      label: args.label,
      found: `${round(found, precision)}${suffix}`,
      expected: `${round(expected, precision)}${suffix}`,
      delta: round(delta, precision),
      deltaUnit: args.unit,
      closeBand: args.band.close,
      fixBand: args.band.fix,
      grade,
      cssFix: grade === "pass" ? null : `${args.property}: ${round(expected, precision)}${suffix};`,
    },
  ];
}

function gradeFor(magnitude: number, band: { close: number; fix: number }): Grade {
  if (magnitude <= band.close) return "pass";
  if (magnitude <= band.fix) return "close";
  return "fix";
}

/** A "close" costs a third of a "fix". Both hurt; only one blocks a handoff. */
function elementScore(checks: Check[]): number {
  if (!checks.length) return 100;
  const penalty = checks.reduce(
    (sum, c) => sum + (c.grade === "fix" ? 1 : c.grade === "close" ? 0.34 : 0),
    0,
  );
  return Math.max(0, Math.round(100 * (1 - penalty / checks.length)));
}

function scoreByCategory(elements: Issue[], tol: Tolerances): CategoryScore[] {
  const categories: Category[] = ["typography", "color", "spacing", "layout"];

  return categories.map((category) => {
    let pass = 0;
    let close = 0;
    let fix = 0;

    // Now that fully-passing elements are retained, this loop sees every check
    // that was actually run. The old version had to add `passingCount` back in
    // afterwards as a proxy, which counted whole elements as single passes and
    // skewed categories with many checks per element.
    for (const element of elements) {
      if (element.matchConfidence < tol.scoreConfidenceFloor) continue;
      for (const check of element.checks) {
        if (check.category !== category) continue;
        if (check.grade === "pass") pass++;
        else if (check.grade === "close") close++;
        else fix++;
      }
    }

    const total = pass + close + fix;
    // A category nothing exercised scores null, not 100. Scoring it 100 lets it
    // contribute full weight to the overall number, so the pages with the worst
    // coverage read as the cleanest — precisely backwards.
    const score = total === 0 ? null : Math.round((100 * (pass + close * tol.closeCredit)) / total);

    return { category, score, pass, close, fix };
  });
}

/**
 * Pivots issues into per-category lists.
 *
 * "What's wrong with this button" and "is our spacing scale honoured anywhere"
 * are different questions needing different indexes. Computing the second one
 * here means every consumer — the UI, the exporters, a future CI reporter —
 * shares one implementation instead of each rebuilding the same grouping.
 */
function pivotByCategory(elements: Issue[], categories: CategoryScore[]): CategoryGroup[] {
  const scoreOf = new Map(categories.map((c) => [c.category, c.score]));

  return (["typography", "color", "spacing", "layout"] as Category[]).map((category) => ({
    category,
    score: scoreOf.get(category) ?? null,
    // Passing checks are included. The spec-sheet view needs "font-size: 16px
    // matches 16px" as much as it needs the mismatches — a category that reports
    // nothing is ambiguous between "all correct" and "never measured".
    entries: elements.flatMap((element) =>
      element.checks
        .filter((check) => check.category === category)
        .map((check) => ({
          issueId: element.id,
          selector: element.selector,
          elementName: element.elementName,
          figmaLayerName: element.figmaLayerName,
          check,
        })),
    ),
  }));
}

function overallScore(categories: CategoryScore[], tol: Tolerances): number {
  const measured = categories.filter((c) => c.score !== null);
  if (!measured.length) return 100;

  const weighted = measured.reduce(
    (sum, c) => sum + (c.score as number) * tol.categoryWeights[c.category],
    0,
  );
  const totalWeight = measured.reduce((sum, c) => sum + tol.categoryWeights[c.category], 0);
  return Math.round(weighted / totalWeight);
}

function toUnmatched(entry: DiagnosedNode, source: "dom" | "figma"): UnmatchedNode {
  const { node } = entry;
  return {
    id: node.id,
    name: node.name,
    source,
    rect: node.rect,
    role: node.role,
    // A truncated text preview is usually the fastest way for a designer to
    // recognise which layer this is — layer names in a real file are often
    // "Frame 427" while the copy inside it is unmistakable.
    text: node.text ? node.text.slice(0, 80) : null,
    reason: entry.reason,
    nearest: entry.nearest,
  };
}

function gradeRank(g: Grade): number {
  return g === "fix" ? 2 : g === "close" ? 1 : 0;
}

function round(n: number, precision = 2): number {
  const f = 10 ** precision;
  return Math.round(n * f) / f;
}
