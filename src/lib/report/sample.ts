import type { Category, CategoryGroup, Check, DqaReport, Issue } from "../types";

/**
 * A synthetic report, used by the "Load sample report" link in the empty state.
 *
 * This exists so the UI is testable on the first run — before you've got a
 * Figma token, and before you've found a page and a frame that actually
 * correspond to each other. It exercises every path in the report view: all
 * three grades, all four categories, a low-confidence match, a check with no
 * generated fix, and both screenshot panes.
 *
 * The screenshots are inline SVG rather than PNG so the fixture stays readable
 * in source and adds ~2KB instead of ~2MB.
 */

function mockPage({ drift, label, tint }: { drift: number; label: string; tint: string }): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900">
    <rect width="1440" height="900" fill="#FFFFFF"/>
    <rect x="0" y="0" width="1440" height="72" fill="#F4F5F7"/>
    <rect x="64" y="28" width="112" height="16" rx="4" fill="#1A1A1A"/>
    <rect x="1180" y="22" width="${140 + drift}" height="${28 + drift}" rx="${8 - drift / 4}" fill="${tint}"/>
    <rect x="64" y="${160 + drift}" width="620" height="44" rx="4" fill="#1A1A1A"/>
    <rect x="64" y="${220 + drift}" width="520" height="44" rx="4" fill="#1A1A1A"/>
    <rect x="64" y="${300 + drift}" width="560" height="14" rx="3" fill="#6B7280"/>
    <rect x="64" y="${326 + drift}" width="480" height="14" rx="3" fill="#6B7280"/>
    <rect x="64" y="${390 + drift}" width="${168 + drift * 2}" height="${48 + drift}" rx="${10 - drift / 3}" fill="${tint}"/>
    <rect x="780" y="${150 + drift}" width="596" height="360" rx="12" fill="#E5E7EB"/>
    <rect x="64" y="${600 + drift}" width="400" height="24" rx="4" fill="#1A1A1A"/>
    <g fill="#F9FAFB" stroke="#E5E7EB">
      <rect x="64" y="${660 + drift}" width="400" height="180" rx="12"/>
      <rect x="${500 + drift}" y="${660 + drift}" width="400" height="180" rx="12"/>
      <rect x="${936 + drift * 2}" y="${660 + drift}" width="400" height="180" rx="12"/>
    </g>
    <text x="64" y="878" font-family="monospace" font-size="13" fill="#9CA3AF">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function check(partial: Partial<Check> & Pick<Check, "id" | "category" | "property" | "label" | "found" | "expected" | "grade">): Check {
  return {
    delta: null,
    deltaUnit: null,
    closeBand: null,
    fixBand: null,
    cssFix: null,
    ...partial,
  };
}

const issues: Issue[] = [
  {
    id: "sample-1",
    selector: ".hero h1",
    elementName: 'h1 · "Ship design, not approximations"',
    figmaLayerName: "Hero / Headline",
    figmaNodeId: "12:340",
    matchConfidence: 0.96,
    rect: { x: 64, y: 160, width: 620, height: 104 },
    section: "main · hero",
    grade: "fix",
    suppressedCount: 0,
    score: 42,
    checks: [
      check({
        id: "s1-fs", category: "typography", property: "font-size", label: "Font size",
        found: "52px", expected: "56px", delta: -4, deltaUnit: "px",
        closeBand: 1, fixBand: 2, grade: "fix", cssFix: "font-size: 56px;",
      }),
      check({
        id: "s1-lh", category: "typography", property: "line-height", label: "Line height",
        found: "60px", expected: "62px", delta: -2, deltaUnit: "px",
        closeBand: 2, fixBand: 4, grade: "pass",
      }),
      check({
        id: "s1-ls", category: "typography", property: "letter-spacing", label: "Letter spacing",
        found: "0px", expected: "-1.12px", delta: 1.12, deltaUnit: "px",
        closeBand: 0.3, fixBand: 0.75, grade: "fix", cssFix: "letter-spacing: -1.12px;",
      }),
      check({
        id: "s1-color", category: "color", property: "color", label: "Text colour",
        found: "#1F2937", expected: "#111827", delta: 4.9, deltaUnit: "ΔE",
        closeBand: 2, fixBand: 5, grade: "close", cssFix: "color: #111827;",
      }),
    ],
  },
  {
    id: "sample-2",
    selector: ".hero .cta-primary",
    elementName: "button.cta-primary",
    figmaLayerName: "Button / Primary / Default",
    figmaNodeId: "12:388",
    matchConfidence: 0.91,
    rect: { x: 64, y: 390, width: 176, height: 52 },
    section: "main · hero",
    grade: "fix",
    suppressedCount: 0,
    score: 38,
    checks: [
      check({
        id: "s2-pt", category: "spacing", property: "padding-top", label: "Padding top",
        found: "12px", expected: "16px", delta: -4, deltaUnit: "px",
        closeBand: 2, fixBand: 4, grade: "close", cssFix: "padding-top: 16px;",
      }),
      check({
        id: "s2-pl", category: "spacing", property: "padding-left", label: "Padding left",
        found: "20px", expected: "28px", delta: -8, deltaUnit: "px",
        closeBand: 2, fixBand: 4, grade: "fix", cssFix: "padding-left: 28px;",
      }),
      check({
        id: "s2-radius", category: "spacing", property: "border-radius", label: "Corner radius",
        found: "6px", expected: "10px", delta: -4, deltaUnit: "px",
        closeBand: 1, fixBand: 3, grade: "fix", cssFix: "border-radius: 10px;",
      }),
      check({
        id: "s2-bg", category: "color", property: "background-color", label: "Background",
        found: "#6D5FE8", expected: "#7C6BFF", delta: 6.4, deltaUnit: "ΔE",
        closeBand: 2.5, fixBand: 6, grade: "fix", cssFix: "background-color: #7C6BFF;",
      }),
      check({
        id: "s2-w", category: "layout", property: "width", label: "Width",
        found: "176px", expected: "180px", delta: -4, deltaUnit: "px",
        closeBand: 4, fixBand: 12, grade: "pass",
      }),
    ],
  },
  {
    id: "sample-3",
    selector: "nav.site-header",
    elementName: "nav.site-header",
    figmaLayerName: "Navigation / Desktop",
    figmaNodeId: "12:12",
    matchConfidence: 0.88,
    rect: { x: 0, y: 0, width: 1440, height: 72 },
    section: "header",
    grade: "close",
    suppressedCount: 0,
    score: 71,
    checks: [
      check({
        id: "s3-gap", category: "spacing", property: "gap", label: "Gap",
        found: "24px", expected: "26px", delta: -2, deltaUnit: "px",
        closeBand: 2, fixBand: 4, grade: "pass",
      }),
      check({
        id: "s3-h", category: "layout", property: "height", label: "Height",
        found: "72px", expected: "80px", delta: -8, deltaUnit: "px",
        closeBand: 4, fixBand: 12, grade: "close", cssFix: "height: 80px;",
      }),
      check({
        id: "s3-bg", category: "color", property: "background-color", label: "Background",
        found: "#F4F5F7", expected: "#F5F5F7", delta: 0.6, deltaUnit: "ΔE",
        closeBand: 2.5, fixBand: 6, grade: "pass",
      }),
    ],
  },
  {
    id: "sample-4",
    selector: ".features .card:nth-of-type(3)",
    elementName: "div.card",
    figmaLayerName: "Card / Feature",
    figmaNodeId: "18:204",
    matchConfidence: 0.61, // deliberately low — exercises the confidence warning
    rect: { x: 936, y: 660, width: 400, height: 180 },
    section: "section · features",
    grade: "fix",
    suppressedCount: 0,
    score: 55,
    checks: [
      check({
        id: "s4-x", category: "layout", property: "left", label: "Horizontal position",
        found: "936px", expected: "908px", delta: 28, deltaUnit: "px",
        closeBand: 8, fixBand: 24, grade: "fix", // no cssFix — this is a layout conversation
      }),
      check({
        id: "s4-ff", category: "typography", property: "font-family", label: "Font family",
        found: "Helvetica", expected: "Inter", grade: "fix",
        cssFix: 'font-family: "Inter", sans-serif;',
      }),
      check({
        id: "s4-border", category: "color", property: "border-color", label: "Border colour",
        found: "#E5E7EB", expected: "#E4E4E7", delta: 1.9, deltaUnit: "ΔE",
        closeBand: 4, fixBand: 10, grade: "pass",
      }),
    ],
  },
];

/** Derived rather than hand-written, so the fixture can't drift from the pivot. */
function pivot(categoryScores: Array<{ category: Category; score: number }>): CategoryGroup[] {
  return categoryScores.map(({ category, score }) => ({
    category,
    score,
    entries: allElements.flatMap((issue) =>
      issue.checks
        .filter((c) => c.category === category)
        .map((c) => ({
          issueId: issue.id,
          selector: issue.selector,
          elementName: issue.elementName,
          figmaLayerName: issue.figmaLayerName,
          check: c,
        })),
    ),
  }));
}

const CATEGORY_SCORES = [
  { category: "typography" as Category, score: 78, pass: 21, close: 2, fix: 3 },
  { category: "color" as Category, score: 81, pass: 26, close: 3, fix: 2 },
  { category: "spacing" as Category, score: 63, pass: 14, close: 4, fix: 5 },
  { category: "layout" as Category, score: 79, pass: 18, close: 3, fix: 2 },
];

/** Fully-passing elements — the sample must exercise the spec-sheet view too. */
const passingElements: Issue[] = [
  {
    id: "sample-pass-1",
    selector: ".hero p.lede",
    elementName: 'p.lede · "Catch drift before it ships"',
    figmaLayerName: "Hero / Lede",
    figmaNodeId: "12:352",
    matchConfidence: 0.98,
    rect: { x: 64, y: 300, width: 560, height: 54 },
    section: "main · hero",
    grade: "pass",
    suppressedCount: 0,
    score: 100,
    checks: [
      check({ id: "p1-ff", category: "typography", property: "font-family", label: "Font family", found: "Inter", expected: "Inter", grade: "pass" }),
      check({ id: "p1-fs", category: "typography", property: "font-size", label: "Font size", found: "18px", expected: "18px", delta: 0, deltaUnit: "px", closeBand: 1, fixBand: 2, grade: "pass" }),
      check({ id: "p1-fw", category: "typography", property: "font-weight", label: "Font weight", found: "400", expected: "400", delta: 0, deltaUnit: "wt", closeBand: 50, fixBand: 100, grade: "pass" }),
      check({ id: "p1-lh", category: "typography", property: "line-height", label: "Line height", found: "27px", expected: "27px", delta: 0, deltaUnit: "px", closeBand: 2, fixBand: 4, grade: "pass" }),
      check({ id: "p1-c", category: "color", property: "color", label: "Text colour", found: "#6B7280", expected: "#6B7280", delta: 0, deltaUnit: "ΔE", closeBand: 2, fixBand: 5, grade: "pass" }),
      check({ id: "p1-w", category: "layout", property: "width", label: "Width", found: "560px", expected: "560px", delta: 0, deltaUnit: "px", closeBand: 4, fixBand: 12, grade: "pass" }),
    ],
  },
  {
    id: "sample-pass-2",
    selector: ".features",
    elementName: "section.features",
    figmaLayerName: "Features / Grid",
    figmaNodeId: "18:100",
    matchConfidence: 0.94,
    rect: { x: 64, y: 660, width: 1312, height: 180 },
    section: "section · features",
    grade: "pass",
    suppressedCount: 0,
    score: 100,
    checks: [
      check({ id: "p2-gap", category: "spacing", property: "gap", label: "Gap", found: "36px", expected: "36px", delta: 0, deltaUnit: "px", closeBand: 2, fixBand: 4, grade: "pass" }),
      check({ id: "p2-pt", category: "spacing", property: "padding-top", label: "Padding top", found: "64px", expected: "64px", delta: 0, deltaUnit: "px", closeBand: 2, fixBand: 4, grade: "pass" }),
      check({ id: "p2-bg", category: "color", property: "background-color", label: "Background", found: "#FFFFFF", expected: "#FFFFFF", delta: 0, deltaUnit: "ΔE", closeBand: 2.5, fixBand: 6, grade: "pass" }),
      check({ id: "p2-h", category: "layout", property: "height", label: "Height", found: "180px", expected: "180px", delta: 0, deltaUnit: "px", closeBand: 4, fixBand: 12, grade: "pass" }),
    ],
  },
];

const allElements: Issue[] = [...issues, ...passingElements];

export const SAMPLE_REPORT: DqaReport = {
  meta: {
    devUrl: "https://staging.example.com/pricing",
    figmaUrl: "https://www.figma.com/design/SAMPLE/Pricing?node-id=12-4",
    fileKey: "SAMPLE",
    nodeId: "12:4",
    breakpoint: "desktop",
    viewportWidth: 1440,
    figmaFrameWidth: 1440,
    scale: 1,
    scannedAt: new Date().toISOString(),
    durationMs: 8420,
  },
  score: 74,
  categories: CATEGORY_SCORES,
  byCategory: pivot(CATEGORY_SCORES),
  elements: allElements,
  coverage: { matched: 6, totalFigmaNodes: 8, percent: 75, confidentMatches: 6 },
  suppressedCount: 0,
  staleSuppressionCount: 0,
  passingCount: passingElements.length,
  unmatched: [
    { id: "u1", name: "Badge / New", source: "figma", rect: { x: 640, y: 172, width: 48, height: 20 }, role: "text", text: "Compare plans", reason: "below-threshold", nearest: { name: "section.pricing h3", confidence: 0.41 } },
    { id: "u2", name: "div.cookie-banner", source: "dom", rect: { x: 0, y: 812, width: 1440, height: 88 }, role: "container", text: null, reason: "no-candidate", nearest: null },
  ],
  screenshots: {
    dev: mockPage({ drift: 6, label: "staging.example.com/pricing — 1440px", tint: "#6D5FE8" }),
    figma: mockPage({ drift: 0, label: "Figma · Pricing / Desktop", tint: "#7C6BFF" }),
    devHeight: 900,
    figmaHeight: 900,
  },
};
